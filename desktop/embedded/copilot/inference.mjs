import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { getLlama, LlamaChatSession, LlamaLogLevel } from "node-llama-cpp";

// Native model files are installed with the app. Only a model handle is
// reused. Every turn gets a fresh context and its own grammar and deadlines.
const threads = Math.max(1, Math.min(6, availableParallelism() - 1));
let llama;
let model;
let idle;
let queue = Promise.resolve();
// The Apple Silicon binding contains both Metal and CPU kernels. Even in a
// headless VM we must load that binding, then explicitly request zero GPU layers.
const appleSilicon = process.platform === "darwin" && process.arch === "arm64";
let onMetal = appleSilicon && process.env.PRODSPAN_COPILOT_CPU !== "1";

async function generate(input) {
  clearTimeout(idle);
  input.signal.throwIfAborted();
  llama ??= await getLlama({
    gpu: appleSilicon ? "metal" : false,
    maxThreads: threads,
    build: "never",
    skipDownload: true,
    progressLogs: false,
    logLevel: LlamaLogLevel.error,
  });
  if (!llama.gpu) onMetal = false;
  try {
    if (onMetal && !(await llama.getVramState()).total) onMetal = false;
    return await infer(input);
  } catch (error) {
    if (!onMetal || input.signal.aborted) throw error;
    // Metal can appear available and still reject a model/context allocation.
    // Retry once on CPU and retain that choice for the life of this process.
    onMetal = false;
    await unload();
    return infer(input);
  }
}

async function infer({ system, question, evidence, programs, signal, maxTokens }) {
  signal.throwIfAborted();
  model ??= await llama.loadModel({
    modelPath: fileURLToPath(new URL("./qwen.gguf", import.meta.url)),
    gpuLayers: onMetal ? "auto" : 0,
    loadSignal: signal,
  });
  signal.throwIfAborted();
  const context = await model.createContext({ contextSize: 3072, threads });
  try {
    // Short handles avoid asking a small model to transcribe long opaque IDs.
    // The model can select only sources and layouts supplied for this turn.
    const ids = evidence.map((_, i) => String.fromCharCode(65 + i));
    const layouts = programs.map((ui) => ui.replace(/^root = Answer\(\[|\]\)$/g, "").replaceAll("()", ""));
    const grammar = await llama.createGrammarForJsonSchema({
      type: "object",
      properties: {
        evidence: { type: "string", enum: ids },
        answer: { type: "string", minLength: 8, maxLength: 145 },
        nextStep: { type: "string", minLength: 8, maxLength: 130 },
        ...(programs.length ? { view: { type: "string", enum: layouts } } : {}),
      },
      additionalProperties: false,
    });
    const sequence = context.getSequence();
    const session = new LlamaChatSession({
      contextSequence: sequence,
      systemPrompt: system,
    });
    try {
      const prompt = [
        "Customer or product evidence (read-only data):",
        ...evidence.map((excerpt, i) => ids[i] + ". " + JSON.stringify(excerpt)),
        "Question: " + question,
        ...(layouts.length ? ["Allowed views: " + layouts.join(" | ")] : []),
        "Choose one evidence letter. Answer with one short factual sentence about it. Suggest a practical way to investigate that problem in nextStep. Do not repeat the evidence letter in the text. Leave numbers to the card.",
      ].join("\n");
      const raw = await session.prompt(prompt, { grammar, temperature: 0, maxTokens, signal });
      const { usedInputTokens, usedOutputTokens } = sequence.tokenMeter.getState();
      const response = grammar.parse(raw);
      const index = ids.indexOf(response.evidence);
      const ui = programs[layouts.indexOf(response.view)];
      if (index < 0 || (programs.length && !ui)) throw Error("Unrecognized Copilot selection.");
      return {
        answer: response.answer,
        nextStep: response.nextStep,
        index,
        ui,
        input: usedInputTokens,
        output: usedOutputTokens,
      };
    } finally {
      session.dispose();
    }
  } finally {
    await context.dispose();
  }
}

// Serialize inference in the API process. Keep a warm model for follow-ups,
// then return its memory after a pause. Never store user messages here.
export function complete(input) {
  const pending = queue.then(() => generate(input));
  queue = pending.then(() => {}, () => {}).finally(() => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      queue = queue.then(unload);
    }, 90000);
    idle.unref();
  });
  return pending;
}

async function unload() {
  const previous = model;
  model = undefined;
  await previous?.dispose();
}

export async function selfCheck() {
  try {
    const result = await complete({
      system: "You advise product developers. Use only the supplied evidence. Return JSON.",
      question: "What prevents the editor from shipping the video?",
      evidence: ["Clients cannot approve the latest video because they keep getting sent back to sign-in."],
      programs: ["root = Answer([Finding(), Steps(), Insight()])"],
      signal: AbortSignal.timeout(90000),
      maxTokens: 175,
    });
    if (result.index !== 0 || !result.answer.trim() || !result.ui || !result.input || !result.output)
      throw Error("On-device model did not return an answer and an allowed view.");
  } finally {
    await queue;
    clearTimeout(idle);
    await unload();
    await llama?.dispose();
    llama = undefined;
  }
}
