import { events, type Frame } from "./parse-frames";
export { events, type Frame };

async function* parsed(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  if (typeof Worker === "undefined") return yield* events(body);
  const worker = new Worker(new URL("./stream-parser.worker.ts", import.meta.url));
  try {
    const output = new ReadableStream<Frame>({
      start(controller) {
        worker.onmessage = ({ data }) => {
          if (data.end) controller.close();
          else if (data.error)
            controller.error(data.transport ? new TypeError(data.error) : new Error(data.error));
          else controller.enqueue(data.frame);
        };
        worker.onerror = () => controller.error(new Error("Could not parse the response."));
      },
    });
    try {
      worker.postMessage(body, [body]);
    } catch {
      return yield* events(body);
    }
    const reader = output.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  } finally {
    worker.terminate();
  }
}

/** Reconnect only for interrupted transports. Replay IDs prevent duplicate deltas or proposals. */
export async function* analysisStream(
  open: (last?: number) => Promise<Response>,
  signal: AbortSignal,
  reconnect: () => void,
): AsyncGenerator<Frame> {
  let cursor: number | undefined;
  let unkeyed = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    if (attempt) {
      reconnect();
      await new Promise((resolve) => setTimeout(resolve, attempt * 300));
      signal.throwIfAborted();
    }
    try {
      const response = await open(cursor);
      if (!response.ok || !response.body) {
        if (response.status === 410) throw new Error("The saved response expired. Ask the question again.");
        const detail = await response.json().catch(() => null);
        const message = detail?.message ?? detail?.error?.message ?? detail?.detail;
        throw new Error(typeof message === "string" ? message : "Analysis failed (" + response.status + ").");
      }
      for await (const frame of parsed(response.body, signal)) {
        signal.throwIfAborted();
        if (frame.id === undefined) unkeyed = true;
        else {
          if (cursor !== undefined && frame.id <= cursor) continue;
          cursor = frame.id;
        }
        yield frame;
        if (frame.event === "done" || frame.event === "error") return;
      }
    } catch (error) {
      if (signal.aborted || !(error instanceof TypeError)) throw error;
    }
    if (unkeyed) break;
  }
  throw new Error("Connection interrupted. Run the question again.");
}
