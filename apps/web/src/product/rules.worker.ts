import { replay, type Rule } from "@prodspan/query-lang";

type Groups = Parameters<typeof replay>[1][];
let groups: Groups = [];

self.onmessage = ({ data }: MessageEvent<{ groups: Groups } | { rule: Rule }>) => {
  if ("groups" in data) {
    groups = data.groups;
    return;
  }
  const count = groups.reduce((n, series) => n + replay(data.rule, series).summary.would_have_fired_count, 0);
  self.postMessage(count);
};
