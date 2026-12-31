/** Decode complete SSE records without assuming frame, newline or UTF-8 chunk boundaries. */
export type Frame = { id?: number; event: string; data: Record<string, unknown> };
export async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const next = await reader.read();
      buffer += decoder.decode(next.value, { stream: !next.done });
      if (next.done) buffer += "\n\n";
      const records = buffer.split(/\r?\n\r?\n/);
      buffer = records.pop() ?? "";
      if (buffer.length > 1048576) throw new Error("Copilot response frame too large.");
      for (const record of records) {
        let event = "message";
        let id: number | undefined;
        const parts: string[] = [];
        for (const line of record.split(/\r?\n/)) {
          if (/^id:\s*\d+$/.test(line)) id = Number(line.slice(3));
          else if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) parts.push(line.slice(5).trimStart());
        }
        const text = parts.join("\n");
        if (!text || text === "[DONE]") continue;
        const data: unknown = JSON.parse(text);
        if (!data || typeof data !== "object" || Array.isArray(data))
          throw new Error("Unexpected stream response.");
        yield { id, event, data: data as Record<string, unknown> };
      }
      if (next.done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
