import { expect, it } from "vitest";
import { indexGraph } from "./graph";
const graph = indexGraph({
  nodes: ["root", "left", "right", "leaf"].map((id) => ({
    id,
    title: id,
    node_kind: "solution",
    status: "active",
  })),
  edges: [
    ["root", "left"],
    ["root", "right"],
    ["left", "leaf"],
    ["right", "leaf"],
  ].map(([from, to], i) => ({ id: String(i), source_node_id: from!, target_node_id: to! })),
});
it("prevents cycles, duplicate edges and self-links", () => {
  expect(graph.canConnect("leaf", "root")).toBe(false);
  expect(graph.canConnect("root", "left")).toBe(false);
  expect(graph.canConnect("left", "left")).toBe(false);
  expect(graph.canConnect("left", "right")).toBe(true);
});
it("preserves shared descendants reached via another branch", () => {
  expect(graph.levels(new Set(["left"])).map((e) => e.node.id)).toEqual(["root", "left", "right", "leaf"]);
  expect(graph.levels(new Set(["left", "right"])).map((e) => e.node.id)).toEqual(["root", "left", "right"]);
  expect(graph.lineage("left")).toEqual(new Set(["root", "left", "leaf"]));
});
it("restricts outcome filters to descendants, retaining shared opportunities", () => {
  expect(graph.descendants("left")).toEqual(new Set(["left", "leaf"]));
  expect(graph.descendants("right")).toEqual(new Set(["right", "leaf"]));
});
it("only offers valid parent-child relationships on the canvas", () => {
  const index = indexGraph({
    nodes: ["desired_outcome", "opportunity", "sub_opportunity", "solution", "assumption_test"].map(
      (kind) => ({ node_kind: kind, id: kind, title: kind, status: "active" }),
    ),
    edges: [],
  });
  expect(index.canParent("desired_outcome", "opportunity")).toBe(true);
  expect(index.canParent("desired_outcome", "solution")).toBe(false);
  expect(index.canParent("solution", "assumption_test")).toBe(true);
  expect(index.canParent("assumption_test", "solution")).toBe(false);
});
