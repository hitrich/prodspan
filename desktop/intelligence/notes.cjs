// Extractive, on-device text analysis. Only feedback in the current project is indexed.
// Notes arrive newest first. Cap the work even if an import contains long transcripts.
const MAX_NOTES = 600;
const MAX_TEXT = 2400;
const MAX_WORDS = 96;

function tidy(value) {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

function excerpt(value, limit = 180) {
  const text = tidy(value);
  if (text.length <= limit) return text;
  const end = text.lastIndexOf(" ", limit - 1);
  const cut = end > limit / 2 ? end : limit - 1;
  return text.slice(0, cut).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

const ignored = new Set(
  `a about after again all also am an and any are as ask at be been before both but by can cannot cant
   client clients come coming could customer customers did do does dont during each everyone feedback first
   for from get gets getting got had has have help how i if in into is it its just keep keeps know last
   like little look make me many mine more most much my need needs new no note notes of off on one only
   or other our out people please product project really said same say saying says see should so some
   still tell than that the their them then there these they thing things this those through time to too
   tried try up us use user users using very want wanted was way we were what whats when where which who why will
   with without would you your`.split(/\s+/),
);

// Group common paraphrases. Keep other terms and phrases so a new product vocabulary
// works without a dictionary entry. Never use the canonical terms as customer quotes.
const aliases = new Map();
const labels = new Map();
for (const [label, forms] of [
  ["Sign-up", "signup register registering registration account accounts registered"],
  ["Sign-in", "login signin authentication password passwords"],
  ["Mobile", "mobile phone phones android iphone smartphone"],
  ["Approval", "approval approvals approve approves approving approved signoff"],
  ["Versions", "version versions revision revisions versioning"],
  ["Timestamps", "timestamp timestamps timecode timecodes frame frames"],
  ["Comments", "comment comments commenting commented"],
  ["Export", "export exports exporting exported download downloads downloading downloaded"],
  ["Invitations", "invite invites invited invitation invitations inviting"],
  ["Search", "search searching searches find finding"],
  ["Payments", "payment payments pay paying checkout"],
  ["Billing", "billing bill bills invoice invoices invoicing"],
  ["Pricing", "price prices pricing cost costs expensive"],
  ["Notifications", "notification notifications alert alerts"],
  ["Loading speed", "slow slowly loading latency speed sluggish"],
  ["Crashes", "crash crashes crashed crashing freeze freezes frozen hangs"],
  ["Import", "import importing imports upload uploads uploading"],
  ["Sharing", "share sharing shared shares"],
]) {
  const words = forms.split(" ");
  labels.set(words[0], label);
  for (const word of words) aliases.set(word, words[0]);
}

function words(text) {
  const input = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]/gu, "")
    .replace(/\b(sign|log|time)(?:ing|ging|ged|ed)?[ -](in|up|off|codes?|stamps?)\b/gu, "$1$2");
  const result = new Map();
  for (const match of input.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = match[0];
    if (ignored.has(word) || word.length > 48 || /^\d+$/u.test(word)) continue;
    const key = aliases.get(word) || (word.length > 4 && /[^s]s$/u.test(word) ? word.slice(0, -1) : word);
    if (!result.has(key)) result.set(key, word);
    if (result.size === MAX_WORDS) break;
  }
  return result;
}

function indexNotes(feedback, ids) {
  const selected = ids ? new Set(ids) : null;
  const notes = [];
  const seen = new Set();
  let limited = false;
  for (const item of feedback) {
    if (selected && !selected.has(item.id)) continue;
    if (notes.length === MAX_NOTES) {
      limited = true;
      break;
    }
    const text = tidy(item.text.slice(0, MAX_TEXT));
    const customer = tidy(item.customer);
    const normalized = text.toLowerCase();
    const key = customer.toLowerCase() + "\n" + normalized;
    if (!text || seen.has(key)) continue;
    seen.add(key);
    if (item.text.length > MAX_TEXT) limited = true;
    const terms = words(text);
    if (terms.size === MAX_WORDS) limited = true;
    notes.push({ id: item.id, text, customer, source: tidy(item.source), terms });
  }
  return { notes, limited };
}

function support(notes) {
  const named = new Set();
  let anonymous = 0;
  for (const note of notes) {
    if (note.customer) named.add(note.customer.toLowerCase());
    else anonymous++;
  }
  const count = notes.length;
  const people =
    count > 1 && !anonymous && named.size
      ? ` from ${named.size} ${named.size === 1 ? "person" : "people"}`
      : "";
  return {
    // Multiple notes by one customer are useful, but shouldn't drown out separate reports.
    weight: named.size + anonymous + Math.log1p(count) * 0.4,
    label: `${count} ${count === 1 ? "note" : "notes"}${people}`,
  };
}

function quote(note, keys = []) {
  const sentences = note.text.match(/[^.!?。！？]+[.!?。！？]*/gu) || [note.text];
  const sentence = sentences.find((part) => {
    const terms = words(part);
    return keys.some((key) => terms.has(key));
  });
  return `“${excerpt(sentence || note.text)}”${note.customer ? ` — ${excerpt(note.customer, 60)}` : ""}`;
}

function displayTerm(key, note) {
  return labels.get(key) || note.terms.get(key) || key;
}

function specificity(key) {
  if (["mobile", "approval", "share"].includes(key)) return 0.55;
  return labels.has(key) ? 1.15 : 1;
}

// An inverted index keeps clustering linear in the number of indexed words.
// Greedily remove covered notes so a single report cannot inflate several themes.
function clusters(input, limit = 4) {
  const postings = new Map();
  for (const note of input) {
    for (const key of note.terms.keys()) {
      // Store a single note until the term recurs. Most words in a long
      // transcript occur just once and don't need their own array.
      const hit = postings.get(key);
      if (!hit) postings.set(key, note);
      else if (Array.isArray(hit)) hit.push(note);
      else postings.set(key, [hit, note]);
    }
  }
  let candidates = [...postings].filter(([, hit]) => Array.isArray(hit));
  let remaining = input;
  const groups = [];
  while (remaining.length && groups.length < limit) {
    let best = null;
    for (const [key, notes] of candidates) {
      // Prefer a concrete obstacle over a shared device or action.
      const score = specificity(key) * support(notes).weight;
      if (!best || score > best.score) best = { key, notes, score };
    }
    const notes = best ? best.notes : remaining.slice(0, 1);
    const first = notes[0];
    const shared = [...first.terms.keys()].filter((term) => notes.every((note) => note.terms.has(term)));
    const key =
      best?.key ||
      shared.filter((term) => labels.has(term)).sort((a, b) => specificity(b) - specificity(a))[0];
    const title = themeTitle(key, shared, first, Boolean(best));
    const { label } = support(notes);
    groups.push({ key, shared, notes, title, label, sample: quote(first, key ? [key] : []) });
    if (groups.length === limit) break;
    const taken = new Set(notes);
    remaining = remaining.filter((note) => !taken.has(note));
    candidates = candidates.flatMap(([term, hits]) => {
      const left = hits.filter((note) => !taken.has(note));
      return left.length > 1 ? [[term, left]] : [];
    });
  }
  return groups;
}

function themeTitle(key, shared, note, repeated) {
  if (shared.includes("signup") && shared.includes("approval")) return "Sign-up during approval";
  if (shared.includes("timestamp") && shared.includes("comment")) return "Comments at a specific time";
  if (!repeated) return excerpt(note.text, 86);
  if (labels.has(key)) {
    const device = shared.includes("mobile") && key !== "mobile" ? " on mobile" : "";
    return displayTerm(key, note) + device;
  }
  // Reuse a contiguous shared phrase whenever possible, e.g. “dark mode”.
  const original = note.text.split(/\s+/u);
  const parts = original.map((part) => words(part).keys().next().value);
  const position = parts.indexOf(key);
  if (position >= 0) {
    let start = position;
    let end = position;
    while (start > 0 && shared.includes(parts[start - 1]) && end - start < 2) start--;
    while (end + 1 < parts.length && shared.includes(parts[end + 1]) && end - start < 2) end++;
    const title = original
      .slice(start, end + 1)
      .join(" ")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (title) return excerpt(title[0].toUpperCase() + title.slice(1), 86);
  }
  return displayTerm(key, note);
}

// Inverse document frequency gives unusual terms (names, features) more weight
// than broad matches. A named customer can also be searched without note text.
function matchingNotes(notes, question) {
  const query = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const named = notes.filter((note) => {
    const name = note.customer
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    return name && query.includes(` ${name} `);
  });
  const source = notes.filter((note) => note.source && query.includes(` from ${note.source.toLowerCase()} `));
  const pool = named.length ? named : source.length ? source : notes;
  const terms = words(question);
  if (pool !== notes) {
    for (const key of words(named.length ? named[0].customer : source[0].source).keys()) terms.delete(key);
  }
  const scores = new Map();
  for (const key of terms.keys()) {
    const hits = pool.filter((note) => note.terms.has(key));
    const weight = Math.log(1 + pool.length / (hits.length + 1));
    for (const note of hits) scores.set(note, (scores.get(note) || 0) + weight);
  }
  if (!terms.size && pool !== notes) return { results: pool, keys: [] };
  const results = pool.filter((note) => scores.has(note));
  return { results: results.sort((a, b) => scores.get(b) - scores.get(a)), keys: [...terms.keys()] };
}

module.exports = { clusters, excerpt, indexNotes, matchingNotes, quote, support, tidy };
