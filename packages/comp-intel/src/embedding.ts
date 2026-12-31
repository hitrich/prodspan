export function normalizeTemplate(text: string) {
  return text
    .toLowerCase()
    .replace(/\?\S+|\[email_[a-f0-9]+\]|\b[\da-f-]{7,}\b|\d+/g, "<*>")
    .replace(/\s+/g, " ")
    .trim();
}
export function embedding(text: string) {
  const vector = new Float32Array(1536);
  const words = normalizeTemplate(text).match(/[\p{L}\d_]+/gu) ?? [];
  function add(token: string) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 16777619);
    const index = (h >>> 0) % 1536;
    vector[index] = vector[index]! + (h < 0 ? -1 : 1);
  }
  for (const [i, word] of words.entries()) {
    add(word);
    if (i) add(words[i - 1] + " " + word);
    for (let k = 0; k + 4 <= word.length; k++) add(word.slice(k, k + 4));
  }
  const norm = Math.hypot(...vector) || 1;
  return Array.from(vector, (x) => x / norm);
}
