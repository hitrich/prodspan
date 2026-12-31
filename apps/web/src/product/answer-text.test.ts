import { expect, test } from "vitest";
import { answerText } from "./answer-text";

test("readable copy preserves measurements and names while hiding internal references", () => {
  expect(answerText("The export stalls at 92% [[ev_mkt_123abc]] [[ev_calc_1]].\n Try v1.4.0.")).toBe(
    "The export stalls at 92%. Try v1.4.0.",
  );
  expect(answerText("EV_CALC_04a · ev_mkt_558eb7", "Source")).toBe("Source");
  expect(answerText("01950001-0000-7000-8000-000000000101")).toBe("");
  expect(answerText({ id: "unsafe" })).toBe("");
  expect(answerText(0)).toBe("0");
});
