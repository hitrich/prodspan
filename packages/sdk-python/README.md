# ProdSpan for Python

Install from this checkout using `python -m pip install ./packages/sdk-python`.
Use an ingestion key in a server process and keep it outside source control.

```python
import os
from prodspan import ProdSpanClient

with ProdSpanClient(
    ingest_key=os.environ["PRODSPAN_INGEST_KEY"],
    endpoint=os.environ["PRODSPAN_URL"] + "/v1/ingest/signals",
    default_surface="assistant",
) as client:
    with client.trace_ai_call(model="example-model", eval_name="citation check") as run:
        run.record_usage(input_tokens=320, output_tokens=75, cost_usd=0.012)
        run.record_eval(passed=True, score=0.95)
    receipts = client.flush()
```

The client buffers signals in memory and flushes at the batch threshold and
when leaving the context. You can call `await client.aflush()` from an async
task. Each receipt includes accepted, rejected and duplicate counts. Review
the errors array for a partially accepted batch. Exceptions inside the tracing
context record a failed evaluation and propagate to your application. Supply
only aggregate usage and outcome details. Avoid recording prompts or customer
data in the optional failure reason.

Use `python -m unittest` in this directory to run the local transport fixture.


Set `flush_interval=3` to send small batches in a daemon timer after three
seconds. Use `on_error` for background failure logging. Transport failures
leave the batch queued. Use `async with` and `await client.acapture(...)` to
keep threshold-triggered network requests off an asyncio event loop. Closing
the client drains outstanding signals and cancels its pending timer.
