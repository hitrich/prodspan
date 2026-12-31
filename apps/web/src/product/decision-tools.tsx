"use client";
import { useState } from "react";
import {
  probeSchema,
  rankDiscoveryTestsByVoi,
  type Probe,
  type computeHookChannelBanditAllocation,
} from "@prodspan/idea-gtm/decisions";
import { money } from "../shared";
import { Detail, Field, Submit, useTask } from "./ui";
import "./decision-tools.css";
const labels = {
  prior: "Chance of success (%)",
  upsideUsd: "Annual revenue gained ($)",
  downsideUsd: "Loss if it fails ($)",
  tpr: "Test catches a winner (%)",
  tnr: "Test catches a failure (%)",
  testCostUsd: "Test spend ($)",
  testDays: "Test days",
  dailyBurnUsd: "Daily cost of waiting ($)",
};
export function Discovery({
  saved,
  upside = 10000,
  days = 3,
  save,
}: {
  saved?: Probe | null;
  upside?: number;
  days?: number;
  save?: (p: Probe) => Promise<void>;
}) {
  const task = useTask();
  const validSaved = probeSchema.safeParse(saved).success ? saved : undefined;
  const [tests, setTests] = useState(() => [
    validSaved ?? {
      prior: 0.5,
      upsideUsd: Math.max(0, Number(upside)),
      downsideUsd: 5000,
      tpr: 0.8,
      tnr: 0.8,
      testCostUsd: 100,
      testDays: days,
      dailyBurnUsd: 200,
    },
  ]);
  const [index, select] = useState(0);
  const x = tests[index]!;
  const ranked = tests.every((v) => probeSchema.safeParse(v).success) ? rankDiscoveryTestsByVoi(tests) : [];
  const result = ranked.find((r) => r.index === index);
  const cost = x.testCostUsd + x.testDays * x.dailyBurnUsd;
  const scale = Math.max(1, cost, result?.voiUsd ?? 0);
  const maxNet = Math.max(1, ...ranked.map((r) => Math.abs(r.netVoiUsd)));
  const label = validSaved ? " · " + money(rankDiscoveryTestsByVoi([validSaved])[0]!.netVoiUsd) + " net" : "";
  return (
    <Detail heading={"Value of a discovery test" + label}>
      <form
        className="ps-stack tight"
        onSubmit={(event) => {
          event.preventDefault();
          if (save && result) void task.run(() => save(x), "Test assumptions saved");
        }}
      >
        <small>
          {validSaved
            ? "Adjust the saved estimates to compare options."
            : "These are example costs and odds. Replace them with your estimates."}{" "}
          Compare up to three tests before deciding whether to spend time on one.
        </small>
        <div className="ps-line discovery-options">
          {tests.map((_, i) => (
            <button
              type="button"
              className="btn"
              key={i}
              aria-pressed={index === i}
              onClick={() => select(i)}
            >
              Test {i + 1}
            </button>
          ))}
          {tests.length < 3 && (
            <button
              type="button"
              className="btn ghost"
              disabled={!result}
              onClick={() => {
                setTests([...tests, x]);
                select(tests.length);
              }}
            >
              Compare
            </button>
          )}
          {tests.length > 1 && (
            <button
              type="button"
              className="ps-link"
              onClick={() => {
                setTests(tests.filter((_, i) => i !== index));
                select(Math.max(0, index - 1));
              }}
            >
              Remove test {index + 1}
            </button>
          )}
        </div>
        {result && (
          <div className="discovery-outcome" role="status" data-skip={!!result.flag}>
            <div className="ps-split">
              <strong>{result.flag ? "Skip this test" : "Worth testing"}</strong>
              <strong>{money(result.netVoiUsd)} net</strong>
            </div>
            <span>
              {result.decisionFlipProbability === 0
                ? "Neither result would change your decision."
                : "There’s a " +
                  +(100 * result.decisionFlipProbability).toFixed(1) +
                  "% chance the result changes your decision."}
            </span>
            <dl className="discovery-bars">
              <div>
                <dt>Value of learning</dt>
                <dd>
                  <i aria-hidden>
                    <b style={{ transform: "scaleX(" + result.voiUsd / scale + ")" }} />
                  </i>
                  {money(result.voiUsd)}
                </dd>
              </div>
              <div>
                <dt>Spend and delay</dt>
                <dd>
                  <i aria-hidden>
                    <b style={{ transform: "scaleX(" + cost / scale + ")" }} />
                  </i>
                  {money(cost)}
                </dd>
              </div>
            </dl>
          </div>
        )}
        {tests.length > 1 && result && (
          <div className="discovery-rank">
            <small>By net value</small>
            {ranked.map((r) => (
              <button
                key={r.index}
                type="button"
                aria-pressed={index === r.index}
                onClick={() => select(r.index)}
              >
                Test {r.index + 1}
                <i aria-hidden data-loss={r.netVoiUsd < 0}>
                  <b style={{ transform: "scaleX(" + Math.abs(r.netVoiUsd) / maxNet + ")" }} />
                </i>
                {money(r.netVoiUsd)}
              </button>
            ))}
          </div>
        )}
        <div className="discovery-inputs">
          {(Object.keys(labels) as (keyof Probe)[]).map((k) => {
            const odds = k === "prior" || k === "tpr" || k === "tnr";
            return (
              <Field key={k} label={labels[k]}>
                <input
                  type="number"
                  required
                  min={0}
                  max={odds ? 100 : k === "testDays" ? 365 : 1e10}
                  step={k === "testDays" ? 1 : "any"}
                  value={Number.isFinite(x[k]) ? (odds ? +(x[k] * 100).toFixed(6) : x[k]) : ""}
                  onChange={(e) => {
                    const v = e.target.valueAsNumber;
                    setTests(tests.map((t, i) => (i === index ? { ...t, [k]: odds ? v / 100 : v } : t)));
                  }}
                />
              </Field>
            );
          })}
        </div>
        {!result && (
          <small role="alert">
            Check the numbers on test {tests.findIndex((v) => !probeSchema.safeParse(v).success) + 1}. Use
            percentages from 0 to 100 and whole days up to a year.
          </small>
        )}
        {task.error && <small role="alert">{task.error}</small>}
        {save && (
          <Submit busy={task.busy} disabled={!result}>
            Save test {index + 1} on bet
          </Submit>
        )}
      </form>
    </Detail>
  );
}

export function Split({ arm }: { arm?: ReturnType<typeof computeHookChannelBanditAllocation>[number] }) {
  if (!arm) return null;
  const [lo, hi] = arm.ci90.map((v) => Math.round(100 * v)) as [number, number];
  return (
    <span
      style={{ display: "inline-grid", gap: 3, minWidth: 78 }}
      title={"Suggested share next week. Estimated success rate " + lo + "–" + hi + "% (90% range)."}
    >
      <small>Next week · {arm.allocationPct}%</small>
      <span
        aria-label={"Estimated success rate " + lo + "–" + hi + "% (90% range)"}
        role="img"
        style={{ height: 4, background: "color-mix(in srgb,currentColor 12%,transparent)" }}
      >
        <span
          style={{
            display: "block",
            height: "100%",
            background: "currentColor",
            marginLeft: lo + "%",
            width: Math.max(1, hi - lo) + "%",
          }}
        />
      </span>
    </span>
  );
}
