import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
function localHarness() {
  vi.stubEnv("PRODSPAN_EVAL_URL", "http://127.0.0.1:9010/v1");
  vi.stubEnv("PRODSPAN_EVAL_MODEL", "candidate");
  vi.stubEnv("PRODSPAN_EVAL_JUDGE", "reviewer");
  vi.stubEnv("PRODSPAN_MODEL_PRICES", '{"candidate":[1,1,1],"reviewer":[1,1,1]}');
  vi.spyOn(console, "log").mockImplementation(() => {});
  const server = vi.fn(async (url: URL, options: RequestInit) => {
    expect(url.pathname).toEqual("/v1/chat/completions");
    const { model, messages } = JSON.parse(String(options.body));
    const prompt = messages[1].content as string;
    const tag = prompt.match(/\[\[ev_sig_\w+\]\]/)?.[0];
    const reply =
      model === "reviewer"
        ? { pass: !prompt.includes("leave checkout alone") }
        : { answer: "Review this cohort " + tag };
    return Response.json({
      usage: { prompt_tokens: 50, completion_tokens: 10 },
      choices: [{ message: { content: JSON.stringify(reply) } }],
    });
  });
  vi.stubGlobal("fetch", server);
  return server;
}
it("calibrates the judge and checks all eleven rubric cases without remote calls", async () => {
  const mock = localHarness();
  await import("./live-rubric.js");
  expect(mock).toHaveBeenCalledTimes(24);
});
it("rejects the live gate before dispatch if the estimate exceeds the price ceiling", async () => {
  const mock = localHarness();
  vi.stubEnv("PRODSPAN_MODEL_PRICES", '{"candidate":[0,0,0],"reviewer":[1000000,1000000,1000000]}');
  await expect(import("./live-rubric.js")).rejects.toThrow("ceiling");
  expect(mock).not.toHaveBeenCalled();
});
