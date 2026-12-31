"""ProdSpan ingestion client. Tracing records usage and outcomes, not prompt text."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import Lock, Timer, current_thread
from time import monotonic, sleep
from typing import Callable, Iterator
from urllib.parse import urlsplit
from uuid import uuid4

import httpx


@dataclass
class Trace:
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0
    passed: bool | None = None
    score: float | None = None
    reason: str | None = None

    def record_usage(self, input_tokens: int, output_tokens: int, cost_usd: float):
        if min(input_tokens, output_tokens, cost_usd) < 0:
            raise ValueError("Usage and cost must be non-negative")
        self.input_tokens, self.output_tokens, self.cost_usd = input_tokens, output_tokens, cost_usd

    def record_eval(self, passed: bool, score: float, reason: str | None = None):
        if not 0 <= score <= 1:
            raise ValueError("Expected a score in [0, 1]")
        self.passed, self.score, self.reason = passed, score, reason


class ProdSpanClient:
    def __init__(self, ingest_key: str, endpoint: str, default_surface: str | None = None,
                 release_sha: str | None = None, batch_size: int = 20,
                 transport: httpx.BaseTransport | None = None,
                 flush_interval: float | None = None,
                 on_error: Callable[[Exception], None] | None = None):
        if flush_interval is not None and not 0 < flush_interval <= 86400:
            raise ValueError("Expected a positive flush interval in seconds")
        url = urlsplit(endpoint)
        if url.scheme != "https" and not (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")):
            raise ValueError("Use TLS for remote ingestion")
        self._client = httpx.Client(
            headers={"Authorization": "Bearer " + ingest_key},
            transport=transport, timeout=15, follow_redirects=False,
        )
        self.endpoint = endpoint
        self.default_surface = default_surface
        self.release_sha = release_sha
        self.batch_size = min(1000, max(1, batch_size))
        self._queue: list[dict] = []
        self._lock = Lock()
        self._sender = Lock()
        self._closed = False
        self._timer: Timer | None = None
        self._interval = flush_interval
        self._on_error = on_error

    def _send_pending(self):
        with self._lock:
            if self._closed or self._timer is not current_thread():
                return
            self._timer = None
        try:
            self.flush()
        except Exception as exc:
            # Keep failed signals queued for the next explicit or timed flush.
            if self._on_error:
                self._on_error(exc)

    async def acapture(self, **signal) -> str:
        return await asyncio.to_thread(self.capture, **signal)

    def capture(self, **signal) -> str:
        row = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "signal_id": str(uuid4()), "surface_slug": self.default_surface,
            "release_sha": self.release_sha, **signal, "source": "sdk_py", "schema_version": "ops/v1",
        }
        with self._lock:
            if self._closed:
                raise RuntimeError("ProdSpan client closed")
            if len(self._queue) >= max(self.batch_size, 500):
                raise BufferError("ProdSpan queue full")
            self._queue.append(row)
            flush_now = len(self._queue) >= self.batch_size
            if not flush_now and self._interval and self._timer is None:
                self._timer = Timer(self._interval, self._send_pending)
                self._timer.daemon = True
                self._timer.start()
        if flush_now:
            self.flush()
        return row["signal_id"]

    def flush(self) -> list[dict]:
        receipts = []
        with self._sender:
            while True:
                with self._lock:
                    batch = self._queue[:self.batch_size]
                if not batch:
                    break
                headers = {"Idempotency-Key": str(uuid4())}
                for attempt in range(4):
                    try:
                        response = self._client.post(self.endpoint, json={"signals": batch}, headers=headers)
                        if response.is_success:
                            receipt = response.json()
                            with self._lock:
                                del self._queue[:len(batch)]
                            receipts.append(receipt)
                            break
                        if response.status_code < 500 and response.status_code != 429 or attempt == 3:
                            response.raise_for_status()
                    except httpx.TransportError:
                        if attempt == 3:
                            raise
                    sleep(.25 * 2**attempt)
        return receipts

    async def aflush(self) -> list[dict]:
        return await asyncio.to_thread(self.flush)

    @contextmanager
    def trace_ai_call(self, model: str, prompt_version: str | None = None,
                      account_id: str | None = None, eval_name: str | None = None) -> Iterator[Trace]:
        run = Trace()
        start = monotonic()
        failed = False
        try:
            yield run
        except BaseException:
            failed = True
            run.passed = False
            raise
        finally:
            try:
                self.capture(
                    signal_category="ai_eval", title=eval_name or "AI evaluation",
                    facet_type="eval_fail" if run.passed is False else "adoption",
                    signal_type="ai_eval_regression" if run.passed is False else "feature_adoption",
                    body=run.reason, actor={"account_id": account_id},
                    ai_telemetry={
                        "model": model, "prompt_version": prompt_version, "eval_name": eval_name,
                        "eval_passed": run.passed, "eval_score": run.score,
                        "input_tokens": run.input_tokens, "output_tokens": run.output_tokens,
                        "cost_usd": run.cost_usd, "latency_ms": (monotonic() - start) * 1000,
                    },
                )
            except Exception:
                if not failed:
                    raise

    def __enter__(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await asyncio.to_thread(self.__exit__, *exc)

    def close(self):
        self.__exit__(None)

    def __exit__(self, exc_type, *_):
        with self._lock:
            if self._closed:
                return
            self._closed = True
            if self._timer:
                self._timer.cancel()
                self._timer = None
        try:
            self.flush()
        except Exception:
            if exc_type is None:
                raise
        finally:
            self._client.close()
