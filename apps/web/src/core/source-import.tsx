"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Speech,
  ShieldCheck,
} from "lucide-react";
import { Button, FileDropzone, SegmentedControl } from "@prodspan/ui";
import { api, ApiError, requestHeaders, useApp } from "../shared";
import type { Surface } from "./models";

// These marks describe the formats, never the contents of a user's file.
function FileFan({ format, name }: { format?: string; name?: string }) {
  return (
    <span aria-hidden="true" className="file-fan" data-file={format}>
      <span className="sheet" data-format="markdown">
        <svg viewBox="0 0 48 38" fill="none" stroke="currentColor" strokeLinecap="round">
          <path strokeWidth="3" d="M3 3H28" />
          <path strokeWidth="2" opacity=".56" d="M3 11H43M3 17H34M3 23H41M3 29H22" />
        </svg>
        {format === "markdown" && name?.toLowerCase().endsWith(".txt") ? "TXT" : "MD"}
      </span>
      <span className="sheet" data-format="transcript">
        <svg viewBox="0 0 48 38" fill="none" stroke="currentColor" strokeLinecap="round">
          <path
            strokeWidth="2"
            d="M3 14V18M7 9V23M11 12V20M15 4V28M19 7V25M23 12V20M27 10V22M31 6V26M35 3V29M39 11V21M43 14V18"
          />
        </svg>
        {format === "transcript" && name ? name.split(".").at(-1)?.toUpperCase() : "VTT"}
      </span>
      <span className="sheet" data-format="csv">
        <svg viewBox="0 0 48 38" fill="none" stroke="currentColor">
          <rect x="2" y="2" width="44" height="32" rx="2" fill="currentColor" opacity=".11" />
          <path strokeWidth="6" d="M2 5H46" />
          <path strokeWidth="1.3" opacity=".6" d="M2 2H46V34H2ZM2 17H46M2 26H46M16 7V34M31 7V34" />
        </svg>
        CSV
      </span>
    </span>
  );
}

export type Destination = Pick<Surface, "id" | "name" | "slug">;
export type SurfaceList = {
  options: Destination[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export function SurfacePicker({
  list,
  selected,
  disabled,
  onSelect,
}: {
  list: SurfaceList;
  selected?: string;
  disabled?: boolean;
  onSelect?: (slug: string) => void;
}) {
  const missing = selected && !list.options.some(({ slug }) => slug === selected);
  return (
    <div className="ps-surface-picker">
      <label>
        Product surface
        <select
          name="surface"
          className="field"
          disabled={disabled}
          value={onSelect ? selected : undefined}
          defaultValue={onSelect ? undefined : selected}
          onChange={onSelect ? (e) => onSelect(e.target.value) : undefined}
          aria-invalid={!!missing && !list.loading}
        >
          <option value="">Detect from source</option>
          {missing && (
            <option value={selected} disabled>
              {list.loading ? "Loading surface…" : "Surface unavailable"}
            </option>
          )}
          {list.options.map((s) => (
            <option key={s.id} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {list.error ? (
        <p role="alert" className="loss">
          Couldn’t load surfaces.{" "}
          <button type="button" className="text-link" onClick={list.reload}>
            Try again
          </button>
        </p>
      ) : missing && !list.loading ? (
        <p role="alert" className="loss">
          This surface is unavailable. Choose another surface or use automatic detection.
        </p>
      ) : !list.loading && !list.options.length ? (
        <small>You can start without a surface and group future signals by product area.</small>
      ) : null}
    </div>
  );
}

type Receipt = {
  accepted: number;
  deduplicated: number;
  rejected: number;
  errors: { index: number; message: string }[];
};
type ImportResult = Receipt & { surface: string; file: boolean };

const samples: Record<string, string> = {
  csv: [
    "title,body",
    "[Sample] Sign-in link,My first link expired.",
    "[Sample] Lost filters,Can I save my filters?",
  ].join("\n"),
  markdown: [
    "# [Sample] Sign-in link",
    "My first link expired.",
    "# [Sample] Lost filters",
    "Can I save my filters?",
  ].join("\n"),
  transcript: [
    "Interviewer: [Sample] How did sign-in go?",
    "Customer: My first link expired.",
    "I lost my filters too. Can I save them?",
  ].join("\n"),
};
const hints: Record<string, string> = {
  markdown: "Start each item with a heading or separate items with a line of three hyphens.",
  csv: "Use title and body as column headers. Each row below them becomes a report.",
  transcript: "Start each turn with the speaker’s name and a colon. SRT and VTT timestamps also work.",
};

function fileProblem(file?: File) {
  if (!file) return "";
  if (!/\.(csv|md|markdown|txt|srt|vtt)$/i.test(file.name))
    return "Choose a CSV, Markdown, TXT, SRT or VTT file.";
  if (!file.size) return "This file is empty.";
  if (file.size > 25 * 1024 * 1024) return "Choose a file up to 25 MB.";
  return "";
}

// Inspect a small excerpt only after the user requests it. This is the raw
// input, never a prediction of the records the import service will accept.
const excerptLimit = 8192;
function FileExcerpt({ file, format }: { file: File; format: string }) {
  const [excerpt, setExcerpt] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    file
      .slice(0, excerptLimit)
      .arrayBuffer()
      .then(
        (data) => {
          if (current) setExcerpt(new TextDecoder().decode(data, { stream: file.size > excerptLimit }));
        },
        () => {
          if (current) setFailed(true);
        },
      );
    return () => {
      current = false;
    };
  }, [file]);
  if (failed) return <p role="alert">Couldn’t read this file. Choose it again to preview.</p>;
  if (excerpt === undefined) return <small role="status">Reading preview…</small>;
  if (!excerpt.trim() || excerpt.includes("\u0000"))
    return <small role="status">No readable text at the start of this file.</small>;
  const Icon = format === "csv" ? FileSpreadsheet : format === "transcript" ? Speech : FileText;
  return (
    <section className="ps-excerpt" aria-label="File preview">
      <header>
        <Icon aria-hidden="true" size={16} />
        <b>{file.size > excerptLimit ? "First 8 KB" : "File contents"}</b>
        <small>On this device</small>
      </header>
      <pre tabIndex={0} aria-label="Original text" dir="auto">
        {excerpt}
      </pre>
    </section>
  );
}

async function importSignals(file: File | undefined, format: string, content: string, surface: string) {
  const path = "/v1/ingest/import";
  if (!file) return api<Receipt>(path, { format, content, surface_slug: surface || undefined });
  const body = new FormData();
  body.set("format", format);
  if (surface) body.set("surface_slug", surface);
  body.set("file", file);
  const response = await fetch(path, {
    method: "POST",
    signal: AbortSignal.timeout(120000),
    headers: requestHeaders(),
    body,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(data?.detail || "Import failed (" + response.status + ")", response.status, data);
  return data as Receipt;
}

function Result({ receipt }: { receipt: ImportResult }) {
  const { go } = useApp();
  const { accepted, rejected, deduplicated, errors, surface, file } = receipt;
  const [errorPage, setErrorPage] = useState(0);
  const first = errorPage * 5;
  const count = (n: number, item: string) => n.toLocaleString() + " " + item + (n === 1 ? "" : "s");
  const rowError = (x: Receipt["errors"][number]) => (
    <p key={x.index} className="loss">
      Record {x.index + 1} · {x.message}
    </p>
  );
  return (
    <div role={rejected ? "alert" : "status"} className="ps-import-receipt">
      {rejected ? <CircleAlert className="loss" /> : <CheckCircle2 className="win" />}
      <div>
        <b>
          {accepted > 0
            ? count(accepted, "signal") + " queued"
            : rejected > 0
              ? "Review your import"
              : "Already imported"}
        </b>
        {[accepted, deduplicated, rejected].filter(Boolean).length > 1 && (
          <div className="ps-import-breakdown" aria-hidden="true">
            {accepted > 0 && <span className="win" style={{ flex: accepted }} />}
            {deduplicated > 0 && <span style={{ flex: deduplicated }} />}
            {rejected > 0 && <span className="loss" style={{ flex: rejected }} />}
          </div>
        )}
        {deduplicated > 0 && <p>{count(deduplicated, "duplicate")} skipped.</p>}
        {rejected > 0 ? (
          <>
            <p>
              {count(rejected, "record")} rejected.{" "}
              {file ? "Correct the file and choose it again." : "Edit the draft and retry."}
            </p>
            {errors.slice(first, first + 5).map(rowError)}
            {errors.length > 5 && (
              <div className="between wrap ps-error-pages" role="group" aria-label="Import errors">
                <button
                  type="button"
                  className="btn"
                  disabled={!first}
                  onClick={() => setErrorPage(errorPage - 1)}
                >
                  Previous
                </button>
                <small>
                  {first + 1}–{Math.min(first + 5, errors.length)} of {errors.length.toLocaleString()}
                </small>
                <button
                  type="button"
                  className="btn"
                  disabled={first + 5 >= errors.length}
                  onClick={() => setErrorPage(errorPage + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        ) : accepted > 0 ? (
          <p>New signals will appear as processing finishes.</p>
        ) : null}
        {accepted + deduplicated > 0 && (
          <button
            className="text-link"
            type="button"
            onClick={() =>
              go("/signals", {
                mode: "raw_signals",
                from: "now-24h",
                to: "now",
                live: 1,
                pin: null,
                compare: null,
                q: surface ? "surface:" + surface : null,
              })
            }
          >
            View latest signals
            <ArrowRight />
          </button>
        )}
      </div>
    </div>
  );
}

export function ImportSignals({ list, created }: { list: SurfaceList; created?: Destination }) {
  const { session, params, setParams, toast } = useApp();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState(false);
  const [uploadFormat, setUploadFormat] = useState("markdown");
  const [format, setFormat] = useState("markdown");
  const [content, setContent] = useState("");
  const [example, setExample] = useState(false);
  const pristine = example && content === samples[format];
  const [surface, setSurface] = useState("");
  const [receipt, setReceipt] = useState<ImportResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const paste = useRef<HTMLDetailsElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const setup = params.get("setup");
  const requested = params.get("surface");
  const fileError = fileProblem(file);
  const textFile = file && !fileError && /\.txt$/i.test(file.name);
  const ready =
    !busy &&
    !fileError &&
    (file || content.trim()) &&
    (!surface || list.options.some((s) => s.slug === surface));
  const workspace = session.workspaces.find((w) => w.workspace_id === session.workspace_id);

  function reset() {
    setReceipt(undefined);
    setError("");
  }
  function editExample(kind = "csv") {
    if (!paste.current || !editor.current || file || content || busy) return;
    reset();
    setFormat(kind);
    setContent(samples[kind]!);
    setExample(true);
    paste.current.open = true;
    editor.current.focus();
  }

  useEffect(() => {
    if (!created) return;
    setSurface(created.slug);
    reset();
    if (paste.current?.open) editor.current?.focus();
    else picker.current?.focus();
  }, [created]);
  useEffect(() => {
    if (setup !== "sample" && setup !== "import") return;
    if (new URLSearchParams(location.search).get("setup") !== setup) return;
    // Consume the entry point, keeping any display, time and workspace preferences.
    setParams({ setup: null, surface: null });
    if (busy) return;
    if (requested) {
      setSurface(requested);
      reset();
    }
    if (setup === "sample" && !file && !content) editExample();
    else {
      if (setup === "sample") toast("Finish your current import before trying the sample.");
      if (!file && content && paste.current) {
        paste.current.open = true;
        editor.current?.focus();
      } else picker.current?.focus();
    }
  }, [setup, requested, setParams, busy, file, content, toast]);
  useEffect(() => {
    if (receipt || error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [receipt, error]);

  function showDraft() {
    if (paste.current) paste.current.open = true;
    editor.current?.focus();
  }

  function removeFile() {
    setFile(undefined);
    setPreview(false);
    reset();
    requestAnimationFrame(() => {
      if (content) showDraft();
      else picker.current?.focus();
    });
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    reset();
    if (!file && format === "csv" && !/[\n\r]/.test(content.trim())) {
      setError("Include a header row and at least one data row.");
      showDraft();
      return;
    }
    setBusy(true);
    try {
      const result = await importSignals(file, file ? uploadFormat : format, content, surface);
      if (!result || !Number.isFinite(result.accepted))
        throw new Error("Couldn’t verify the import. Try again.");
      setReceipt({ ...result, surface, file: !!file });
      // The server may accept some rows and reject others in the same request.
      if (result.rejected) {
        if (!file && paste.current) paste.current.open = true;
        return;
      }
      setFile(undefined);
      setPreview(false);
      if (!file) {
        setContent("");
        setExample(false);
        if (paste.current) paste.current.open = false;
      }
    } catch (e) {
      if (!file && paste.current) paste.current.open = true;
      if (
        e instanceof ApiError &&
        Array.isArray((e.body as Receipt)?.errors) &&
        (e.body as Receipt).rejected
      ) {
        setReceipt({ ...(e.body as Receipt), surface, file: !!file });
      } else if (e instanceof ApiError && e.status === 400 && e.message === "Unable to parse file") {
        setError("Check the file format and make sure each CSV row has the same number of columns.");
      } else {
        setError(
          e instanceof ApiError ? e.message : "Couldn’t confirm the import. Check your connection and retry.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack ps-import" aria-busy={busy} onSubmit={send} data-draft={format}>
      <FileDropzone
        ref={picker}
        disabled={busy}
        label={
          <>
            <FileFan name={file?.name} format={file && !fileError ? uploadFormat : undefined} />
            {file?.name ?? "Drop a CSV, Markdown file or transcript"}
          </>
        }
        description={
          file
            ? (file.size < 1024
                ? file.size + (file.size === 1 ? " byte" : " bytes")
                : (file.size / 1024).toLocaleString("en-US", { maximumFractionDigits: 1 }) + " KB") +
              " · " +
              (fileError
                ? "Check file"
                : busy
                  ? "Importing…"
                  : error || receipt?.rejected
                    ? "Review import"
                    : "Ready to import")
            : "Up to 25,000 records and 25 MB per file"
        }
        browseLabel={file ? "Choose another file" : "Browse files"}
        accept=".csv,.md,.markdown,.srt,.vtt,.txt,text/csv,text/markdown"
        onFiles={(files) => {
          reset();
          if (files.length > 1) {
            toast("Choose one file at a time.");
            return;
          }
          const next = files[0];
          if (!next) return;
          setPreview(false);
          setFile(next);
          setUploadFormat(
            /\.(srt|vtt)$/i.test(next.name) ? "transcript" : /\.csv$/i.test(next.name) ? "csv" : "markdown",
          );
          // Allow choosing the same file again after fixing it on disk.
          if (picker.current) picker.current.value = "";
        }}
      />
      {file ? (
        <>
          <div className="between wrap ps-file-options">
            {!fileError && (
              <button
                type="button"
                disabled={busy}
                className="text-link"
                aria-expanded={preview}
                onClick={() => setPreview((open) => !open)}
              >
                {preview ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                {preview ? "Hide preview" : "Preview file"}
              </button>
            )}
            <button type="button" disabled={busy} className="text-link" onClick={removeFile}>
              Remove file
            </button>
          </div>
          {preview && !fileError && <FileExcerpt file={file} format={uploadFormat} />}
          {content && <small>Your pasted draft is saved here until you leave.</small>}
          {textFile && (
            <label className="ps-text-format">
              Text file format
              <select
                className="field"
                disabled={busy}
                value={uploadFormat}
                onChange={(e) => {
                  setUploadFormat(e.target.value);
                  reset();
                }}
                aria-describedby="ps-file-hint"
              >
                <option value="markdown">Text or Markdown</option>
                <option value="transcript">Transcript</option>
                <option value="csv">CSV</option>
              </select>
              <small id="ps-file-hint">{hints[uploadFormat]}</small>
            </label>
          )}
        </>
      ) : (
        <div className="ps-paste">
          {!content && (
            <div className="ps-samples" role="group" aria-label="Try a sample">
              <small>Try a sample</small>
              {(
                [
                  ["markdown", "Markdown", FileText],
                  ["csv", "CSV", FileSpreadsheet],
                  ["transcript", "Transcript", Speech],
                ] as const
              ).map(([kind, label, Icon]) => (
                <button
                  key={kind}
                  type="button"
                  className="ps-try-sample"
                  data-sample={kind}
                  aria-label={"Try sample " + label}
                  onClick={() => editExample(kind)}
                  disabled={busy}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          )}
          <details ref={paste}>
            <summary>
              <ChevronRight size={15} />
              Paste feedback or CSV rows
              {!!content && <small>{content.length.toLocaleString()} characters</small>}
            </summary>
            <fieldset className="stack ps-setup-fields" disabled={busy}>
              <SegmentedControl
                aria-label="Import format"
                size="sm"
                value={format}
                disabled={busy}
                onValueChange={(next) => {
                  reset();
                  // Once edited, a draft belongs to the user, even if they change formats.
                  if (pristine && samples[next]) setContent(samples[next]);
                  setFormat(next);
                }}
                items={[
                  { label: "Markdown", value: "markdown" },
                  { label: "CSV", value: "csv" },
                  { label: "Transcript", value: "transcript" },
                ]}
              />
              <label>
                Import content
                <textarea
                  ref={editor}
                  rows={5}
                  className="field"
                  aria-label="Import content"
                  aria-describedby="ps-format-hint"
                  spellCheck={format !== "csv"}
                  placeholder={
                    format === "csv"
                      ? "title,body\nCheckout,My card was charged twice."
                      : format === "transcript"
                        ? "Customer: I lost my filters."
                        : "# Checkout\nMy card was charged twice."
                  }
                  value={content}
                  onChange={(e) => {
                    reset();
                    if (!e.target.value) setExample(false);
                    setContent(e.target.value);
                  }}
                />
              </label>
              <small id="ps-format-hint">
                {hints[format]}
                {format === "csv" &&
                  /\bsurface_slug\b/i.test(content.split(/\r?\n/, 1)[0] ?? "") &&
                  " The surface_slug column overrides the product surface below."}
              </small>
            </fieldset>
          </details>
          {example && (
            <div className="ps-sample-note">
              <small>
                <b>Editable sample.</b> Importing saves these records to {workspace?.name || "your workspace"}
                .
              </small>
              {pristine && (
                <button
                  type="button"
                  className="text-link"
                  disabled={busy}
                  onClick={() => {
                    reset();
                    setContent("");
                    setExample(false);
                    showDraft();
                  }}
                >
                  Clear sample
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <SurfacePicker
        list={list}
        selected={surface}
        disabled={busy}
        onSelect={(slug) => {
          reset();
          setSurface(slug);
        }}
      />
      {fileError && (
        <p className="loss" role="alert">
          {fileError}
        </p>
      )}
      <div className="between wrap ps-import-submit">
        <p className="muted">
          <ShieldCheck size={16} />
          Personal data and secrets are scrubbed before storage.
        </p>
        <Button size="sm" finish="smoked" type="submit" loading={busy} disabled={!ready}>
          {error || receipt?.rejected ? "Retry import" : "Import signals"}
        </Button>
      </div>
      <div ref={feedback} className="ps-import-feedback">
        {error && (
          <p className="loss" role="alert">
            {error}
          </p>
        )}
        {receipt && <Result receipt={receipt} />}
      </div>
    </form>
  );
}
