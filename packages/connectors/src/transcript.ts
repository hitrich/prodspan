import { randomUUID } from "node:crypto";
import type { SignalInput } from "@prodspan/sdk";
import { sha } from "./scrubber.js";
export function transcript(content: string, surface?: string) {
  const chunks: SignalInput[] = [];
  const key = sha(content);
  let current: string[] = [],
    stamp = "",
    first = "",
    last = 0,
    role = "customer";
  function commit() {
    const text = current.join(" ").trim();
    if (text)
      chunks.push({
        schema_version: "ops/v1",
        signal_id: randomUUID(),
        timestamp: new Date().toISOString(),
        signal_category: "qualitative",
        facet_type: "feedback",
        signal_type: "user_interview",
        surface_slug: surface,
        source: "file_drop_transcript",
        title: text.slice(0, 160),
        body: text.slice(0, 32768),
        idempotency_key: sha(key + ":" + chunks.length),
        attributes: { "transcript.timecode": first, "transcript.speaker_role": role },
      });
    current = [];
  }
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim() || /^WEBVTT|^\d+$/.test(line)) continue;
    const time = /^(\d\d):(\d\d):(\d\d)[,.]\d+\s+-->/.exec(line);
    if (time) {
      stamp = line.slice(0, 8);
      const seconds = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
      if (seconds - last > 45) commit();
      last = seconds;
      continue;
    }
    const speaker = /^([\p{L}\s.'-]{1,60}):\s*(.+)$/u.exec(line);
    if (speaker) {
      const next = /interviewer|moderator|facilitator/i.test(speaker[1]!) ? "interviewer" : "customer";
      if (next !== role) commit();
      role = next;
    }
    if (!current.length) first = stamp;
    current.push((speaker?.[2] ?? line).trim());
    if (current.join(" ").length >= 800) commit();
    if (chunks.length > 25000) break;
  }
  commit();
  return chunks;
}
