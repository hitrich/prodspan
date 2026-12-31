import protobuf from "protobufjs";
import { promisify } from "node:util";
import { gunzip, zstdDecompress } from "node:zlib";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { error } from "./queue.js";

// Wire projection of the OpenTelemetry export requests. Unknown fields are
// skipped by protobufjs. Never compile schemas from request data.
// https://github.com/open-telemetry/opentelemetry-proto/tree/main/opentelemetry/proto
const common = `syntax = "proto3";
message Value { string stringValue=1; bool boolValue=2; int64 intValue=3; double doubleValue=4; }
message Pair { string key=1; Value value=2; }
message Resource { repeated Pair attributes=1; }
message Status { string message=2; int32 code=3; }
message Point { repeated Pair attributes=7; fixed64 timeUnixNano=3; double asDouble=4; sfixed64 asInt=6; }
message HistogramPoint { repeated Pair attributes=9; fixed64 timeUnixNano=3; fixed64 count=4; double sum=5; }
message Numbers { repeated Point dataPoints=1; }
message Histograms { repeated HistogramPoint dataPoints=1; }
message Span {
 bytes traceId=1; bytes spanId=2; string name=5; fixed64 startTimeUnixNano=7; fixed64 endTimeUnixNano=8;
 repeated Pair attributes=9; Status status=15;
}
message Log {
 fixed64 timeUnixNano=1; int32 severityNumber=2; string severityText=3; Value body=5; repeated Pair attributes=6;
 bytes traceId=9; bytes spanId=10; fixed64 observedTimeUnixNano=11; string eventName=12;
}
message Metric { string name=1; string unit=3; Numbers gauge=5; Numbers sum=7; Histograms histogram=9; }
message Partial { int64 rejected=1; string errorMessage=2; }
message Response { Partial partialSuccess=1; }
`;
function projection(group: string, items: string, record: string) {
  return protobuf
    .parse(
      common +
        `
    message Scope { repeated ${record} ${items}=2; }
    message Group { Resource resource=1; repeated Scope scope${group}=2; }
    message Request { repeated Group resource${group}=1; }
  `,
    )
    .root.lookupType("Request");
}
const codecs = {
  traces: projection("Spans", "spans", "Span"),
  logs: projection("Logs", "logRecords", "Log"),
  metrics: projection("Metrics", "metrics", "Metric"),
};
const responseCodec = protobuf.parse(common).root.lookupType("Response");
export function decodeExport(kind: string, bytes: Buffer) {
  if (!Object.hasOwn(codecs, kind)) throw error(400, "Specify the OTLP signal type in the endpoint path");
  const type = codecs[kind as keyof typeof codecs];
  try {
    const decoded = type.decode(bytes);
    return type.toObject(decoded, { longs: String });
  } catch {
    throw error(400, "Invalid OTLP request");
  }
}
export function exportResponse(kind: string, protobuf: boolean, rejected: number) {
  const key =
    kind === "traces" ? "rejectedSpans" : kind === "logs" ? "rejectedLogRecords" : "rejectedDataPoints";
  const errorMessage = "One or more telemetry records did not pass validation.";
  if (protobuf)
    return responseCodec.encode(rejected ? { partialSuccess: { rejected, errorMessage } } : {}).finish();
  return rejected ? { partialSuccess: { [key]: String(rejected), errorMessage } } : {};
}
export function binaryParsers(app: FastifyInstance) {
  for (const type of [
    "text/csv",
    "text/markdown",
    "application/x-ndjson",
    "application/x-protobuf",
    "application/protobuf",
  ]) {
    if (app.hasContentTypeParser(type)) continue;
    app.addContentTypeParser(type, { parseAs: "buffer" }, async (req: FastifyRequest, body: Buffer) => {
      req.rawBody = body;
      const encoding = req.headers["content-encoding"] ?? "identity";
      const limit = { maxOutputLength: 16 * 1024 * 1024 };
      if (!["gzip", "zstd", "identity"].includes(encoding)) throw error(415, "Unsupported compression");
      try {
        const bytes =
          encoding === "gzip"
            ? await promisify(gunzip)(body, limit)
            : encoding === "zstd"
              ? await promisify(zstdDecompress)(body, limit)
              : body;
        return type.endsWith("protobuf") ? bytes : bytes.toString();
      } catch {
        throw error(400, "Invalid compressed payload");
      }
    });
  }
  if (!app.hasContentTypeParser("multipart/form-data"))
    app.addContentTypeParser(
      "multipart/form-data",
      { parseAs: "buffer" },
      async (req: FastifyRequest, body: Buffer) => {
        const form = await new Request("http://localhost/import", {
          method: "POST",
          headers: { "content-type": req.headers["content-type"] ?? "" },
          body: new Uint8Array(body),
        }).formData();
        const file = form.get("file");
        if (!(file instanceof File) || !/\.(csv|md|markdown|txt|vtt|srt)$/i.test(file.name))
          throw error(400, "Upload CSV, Markdown or a transcript");
        const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (content.includes("\0")) throw error(400, "Invalid text document");
        const rawMapping = form.get("mapping");
        let mapping: unknown;
        if (typeof rawMapping === "string" && rawMapping.length)
          try {
            mapping = JSON.parse(rawMapping);
          } catch {
            throw error(400, "Invalid column mapping");
          }
        req.rawBody = body;
        return {
          content,
          mapping,
          signal_type: form.get("signal_type") || undefined,
          account_name: form.get("account_name") || undefined,
          format: /\.csv$/i.test(file.name)
            ? "csv"
            : /\.(md|markdown)$/i.test(file.name)
              ? "markdown"
              : "transcript",
          surface_id: form.get("surface_id") || undefined,
          surface_slug: form.get("surface_slug") || undefined,
          account_arr: form.get("account_arr") || undefined,
          account_id: form.get("account_id") || undefined,
        };
      },
    );
}
