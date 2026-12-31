import { expect, it } from "vitest";
import { events, analysisStream } from "./stream";

it("reassembles UTF-8 deltas, comments and multiline data across chunk boundaries", async () => {
  const bytes = new TextEncoder().encode(
    ':heartbeat\r\n\r\nevent: text_delta\r\ndata: {"delta":\r\ndata: "£43"}\r\n\r\nevent: done\ndata: {}',
  );
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const result = [];
  for await (const frame of events(body)) result.push(frame);
  expect(result).toEqual([
    { event: "text_delta", data: { delta: "£43" } },
    { event: "done", data: {} },
  ]);
});
it("fails closed on non-record payloads", async () => {
  const body = new Response("event: done\ndata: null\n\n").body;
  if (!body) throw new Error("Missing test stream");
  await expect(events(body).next()).rejects.toThrow("Unexpected stream response");
});
it("resumes at the last complete frame and ignores duplicate deltas", async () => {
  const cursors: (number | undefined)[] = [];
  const first = 'id: 1\nevent: text_delta\ndata: {"delta":"first"}\n\n';
  const open = async (last?: number) => {
    cursors.push(last);
    return new Response(first + (last ? "id: 2\nevent: done\ndata: {}\n\n" : ""));
  };
  const result = [];
  for await (const entry of analysisStream(open, new AbortController().signal, () => {}))
    result.push(entry.event);
  expect(cursors).toEqual([undefined, 1]);
  expect(result).toEqual(["text_delta", "done"]);
});
it("does not retry an expired analysis or a user cancellation", async () => {
  const abort = new AbortController();
  const open = async () => new Response(null, { status: 410 });
  const retry = () => {
    throw new Error("Unexpected reconnect");
  };
  await expect(analysisStream(open, abort.signal, retry).next()).rejects.toThrow("expired");
  abort.abort();
  await expect(analysisStream(open, abort.signal, retry).next()).rejects.toThrow("abort");
});
