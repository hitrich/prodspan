import json
import unittest

import httpx

from prodspan import ProdSpanClient


class TestClient(unittest.TestCase):
    def test_trace(self):
        rows = []

        def receive(request):
            rows.extend(json.loads(request.content)["signals"])
            return httpx.Response(202, json={"accepted": len(rows)})

        with ProdSpanClient("test", "https://example.test/v1/ingest/signals",
                            transport=httpx.MockTransport(receive)) as client:
            with client.trace_ai_call("test-model", account_id="subscriber-1") as run:
                run.record_usage(100, 10, .001)
                run.record_eval(False, .25, "No citations")
        self.assertEqual(rows[0]["facet_type"], "eval_fail")
        self.assertEqual(rows[0]["ai_telemetry"]["input_tokens"], 100)
        self.assertEqual(rows[0]["actor"]["account_id"], "subscriber-1")

    def test_background_delivery_and_shutdown(self):
        from threading import Event
        delivered = Event()
        def receive(request):
            delivered.set()
            return httpx.Response(202, json={"accepted": 1})

        with ProdSpanClient("test", "https://example.test/v1/ingest/signals",
                            flush_interval=.02, transport=httpx.MockTransport(receive)) as client:
            client.capture(title="Event")
            self.assertTrue(delivered.wait(2))
        with self.assertRaises(RuntimeError):
            client.capture(title="Too late")
