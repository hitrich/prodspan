// Citations stay in the original record. Only the reading copy is cleaned.
export function answerText(text: unknown, fallback = ""): string {
  if (typeof text !== "string") return typeof text === "number" ? String(text) : fallback;
  const clean = text
    .replace(
      /\[\[\s*ev_[\w-]+\s*\]\]|\b(?:ev_[\w-]+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{32,64})\b/gi,
      "",
    )
    .replace(/\(\s*\)|\[\s*\]|[ \t]+(?=[.,!?;])/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/([.!?])\n[ \t]+/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return /^[\s·,.\-–—|:]*$/.test(clean) ? fallback : clean;
}
