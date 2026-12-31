import { events } from "./parse-frames";
self.onmessage = async ({ data }: MessageEvent<ReadableStream<Uint8Array>>) => {
  try {
    for await (const frame of events(data)) self.postMessage({ frame });
    self.postMessage({ end: true });
  } catch (e) {
    self.postMessage({ error: (e as Error).message, transport: e instanceof TypeError });
  }
};
