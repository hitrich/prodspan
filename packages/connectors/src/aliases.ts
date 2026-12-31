export type Competitor = { slug: string; name: string; aliases: string[] };
type Match = { length: number; slug: string; term: string };
type Node = { edges: Map<string, number>; fail: number; matches: Match[] };
const node = (): Node => ({ edges: new Map(), fail: 0, matches: [] });
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const word = (char: string | undefined) => !!char && /[\p{L}\p{N}_]/u.test(char);

/** Aho–Corasick over normalized names, aliases and slugs. Build once per batch. */
export function aliasMatcher(records: Competitor[]) {
  const nodes: Node[] = [node()];
  for (const c of records) {
    for (const term of new Set([c.name, c.slug, ...c.aliases].map(normalize))) {
      if (!term) continue;
      let at = 0;
      const characters = Array.from(term);
      for (const char of characters) {
        const next = nodes[at]!.edges.get(char);
        if (next !== undefined) at = next;
        else {
          nodes[at]!.edges.set(char, nodes.length);
          at = nodes.length;
          nodes.push(node());
        }
      }
      nodes[at]!.matches.push({ slug: c.slug, term, length: characters.length });
    }
  }
  const queue = [...nodes[0]!.edges.values()];
  for (let i = 0; i < queue.length; i++) {
    const current = nodes[queue[i]!]!;
    for (const [char, index] of current.edges) {
      let suffix = current.fail;
      while (suffix && !nodes[suffix]!.edges.has(char)) suffix = nodes[suffix]!.fail;
      const next = nodes[index]!;
      next.fail = nodes[suffix]!.edges.get(char) ?? 0;
      next.matches.push(...nodes[next.fail]!.matches);
      queue.push(index);
    }
  }
  return (value: string) => {
    const matches = new Set<string>();
    if (nodes.length === 1) return matches;
    const chars = Array.from(normalize(value));
    let at = 0;
    for (const [i, char] of chars.entries()) {
      while (at && !nodes[at]!.edges.has(char)) at = nodes[at]!.fail;
      at = nodes[at]!.edges.get(char) ?? 0;
      for (const item of nodes[at]!.matches) {
        if (word(chars[i - item.length]) || word(chars[i + 1])) continue;
        if (
          item.term === "linear" &&
          /^ (?:regression|algebra|function|equation|interpolation)\b/.test(
            chars.slice(i + 1, i + 24).join(""),
          )
        )
          continue;
        const previous = chars.slice(Math.max(0, i - item.length - 24), i - item.length + 1).join("");
        if (/\b(?:not using|unrelated to|did not switch to) $/.test(previous)) continue;
        matches.add(item.slug);
      }
    }
    return matches;
  };
}
