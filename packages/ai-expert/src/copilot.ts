import { randomUUID } from "node:crypto";
import { setImmediate as yieldFrame } from "node:timers/promises";
import { chInsert, withWorkspace } from "@prodspan/db";
import {
  answerLayouts,
  answerSourceIds,
  chooseLayout,
  matchingLayout,
  layoutsForQuestion,
  openUIProgram,
  presentationPrompt,
} from "@prodspan/domain/answer-layout";
import type { Principal } from "@prodspan/domain";
import { type AssistantId, assistants } from "@prodspan/domain/helpers";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actionGuidance, introduction, localAnswer, qualitativeSources } from "./assistant.js";
import { digest, forecastBetDuration } from "./calculators/duration-model.js";
import { camel, cardFor, propose } from "./cards.js";
import { cite, contradictsRatings, verifyCitations } from "./grounding/citation-verifier.js";
import { compilePrompt, injected, sanitize } from "./grounding/injection-guard.js";
import type { GrowthSources } from "./growth.js";
import { getHistory, savePlaybook } from "./playbooks.js";
import { RunCheckpoint } from "./runtime/checkpoints.js";
import {
  charterFor,
  IronLawEnforcer,
  OscillationDetector,
  PreCompletionChecklist,
  repairAttribution,
  verifyDraft,
} from "./runtime/harness.js";
import { Budget } from "./runtime/budget.js";
import { builtIn, desktopModelEnabled, onDeviceAnswer } from "./runtime/on-device.js";
import { ExpertHelperSchema, ExpertSSEEventSchema } from "./runtime/events.js";
import type { Capability, Router } from "./runtime/providers.js";
import { type Lens, routeLens, skillFor, skills } from "./runtime/skills.js";
import { actor, fail, id, one, type Row, routeId, rows } from "./runtime/store.js";
import { ExpertStreams } from "./runtime/streams.js";
import { DecisionPlaybookCardPayloadSchema, ExpertLensSchema } from "./schemas.js";
import { type Emit, gather, Screen, type ScreenContext, ToolLedger } from "./tools.js";

const threadScope = " FROM expert_threads WHERE NOT is_briefing AND user_id=$1 AND deleted_at IS NULL";
const threadSql = "SELECT *" + threadScope;
// The latest speaker comes from the immutable reply envelope. A user can
// switch helpers within a thread, even between two with the same lens.
const threadListSql =
  `SELECT *, (SELECT m.structured_cards #>> '{0,helperId}' FROM expert_messages m
    WHERE m.thread_id=expert_threads.id AND m.role='assistant'
    ORDER BY m.sequence_num DESC LIMIT 1) AS helper_id` + threadScope;

function speaker(value: unknown): { helper_id?: AssistantId } {
  if (!value) return {};
  const parsed = ExpertHelperSchema.safeParse(value);
  return parsed.success ? { helper_id: parsed.data } : {};
}

const requestedLens = ExpertLensSchema.or(z.literal("auto"));
const turnInput = z.object({
  content: z.string().trim().min(1).max(8000),
  helper_id: ExpertHelperSchema.optional(),
  lens: requestedLens.optional(),
  screen_context: Screen.optional(),
  provider_override: id.optional(),
  review_plan: z.boolean().optional(),
});
type TurnInput = z.infer<typeof turnInput>;
async function analyze(
  a: Principal,
  router: Router,
  threadId: string,
  input: TurnInput,
  screen: ScreenContext,
  lens: Lens,
  emit: Emit,
  cancelled: () => boolean,
  sources: GrowthSources,
  checkpoint: RunCheckpoint,
) {
  const start = Date.now(),
    ws = a.workspace_id,
    skill = skillFor(lens);
  const identity = input.helper_id ? { helperId: input.helper_id } : {};
  const messageId = randomUUID(),
    traceId = randomUUID(),
    snapshotId = randomUUID();
  const capability: Capability = /\bplaybook\b/i.test(input.content)
    ? "decision_playbook"
    : lens === "spec_eval_architect"
      ? "code_aware_spec"
      : /propose|draft/i.test(input.content)
        ? "data_mutation_proposer"
        : /cluster|group (?:the )?(?:signals|feedback)/i.test(input.content)
          ? "signal_clustering"
          : "deep_product_strategy";
  const deep = ["spec_eval_architect", "competitive_strategist", "cpo_skeptic"].includes(lens);
  const interactive = !a.api_key_id && !a.agent_id;
  const greeting = input.helper_id ? introduction(input.helper_id, input.content) : undefined;
  const [configured] = greeting
    ? []
    : await router.chain(ws, capability, input.provider_override, interactive);
  // Explicit workspace routes always win. A fresh desktop profile uses its
  // installed model, without a network endpoint or a placeholder connection.
  const onDevice = !greeting && !configured && desktopModelEnabled();
  const provider = onDevice ? builtIn : configured;
  emit("meta", {
    epochId: 1,
    threadId,
    messageId,
    lens,
    ...identity,
    startedAt: new Date(start).toISOString(),
    activeSkills: [{ skillId: skill.id, version: skill.version, sha256: skill.sha256 }],
    provider: greeting ? "ProdSpan" : (provider?.provider_or_agent ?? "Workspace data"),
    modelId: greeting
      ? "assistant-profile"
      : provider?.default_model_id || provider?.provider_or_agent || "deterministic",
    mode: provider ? "llm_grounded" : "deterministic_fallback",
    promptCacheHit: false,
  });
  emit("context_bound", {
    snapshotId,
    resolvedFilters: [screen.route, screen.pql_query, screen.time_range?.from, screen.time_range?.to].filter(
      Boolean,
    ),
  });
  const context = checkpoint.raw;
  context.append("request", { screen, question: sanitize(input.content) });
  const review = !!input.review_plan && a.role !== "viewer" && !a.api_key_id && !a.agent_id;
  await checkpoint.start(review);
  const initial = review ? await checkpoint.gate(cancelled) : undefined;
  const ledger = new ToolLedger(emit, deep ? 20 : 12);
  const budget = new Budget(onDevice ? "onDevice" : deep ? "deep" : "interactive");
  const usage = budget.usage;
  if (greeting) {
    if (cancelled()) return;
    context.append("draft", { text: greeting });
    emit("text_delta", { blockId: "answer", epistemicClass: "ai_synthesis", delta: greeting });
    // Preserve the speaker for history without creating a UI card or implying
    // that an analysis, tool call or model request took place.
    return finish({
      text: greeting,
      envelope: identity,
      refs: {},
      actions: [],
      unverified: 0,
      unsafe: false,
      passed: true,
      model: "assistant-profile",
      origin: "ProdSpan",
      promptVersion: "profile-v1",
      ttft: Date.now() - start,
      issues: [],
    });
  }
  const charter = await charterFor(ws);
  const focus = initial?.guidance ? input.content + "\nFocus: " + initial.guidance : input.content;
  const findings = await gather(ws, screen, lens, ledger, focus, { sources });
  if (cancelled()) return;
  context.append("charter", charter);
  let captured = 0;
  const captureTools = () => {
    for (const event of ledger.trace.slice(captured)) context.append("tool", event, ledger.tainted);
    captured = ledger.trace.length;
  };
  captureTools();
  let plan = await checkpoint.gate(cancelled);
  const result = cardFor(lens, findings, ledger, input.content, ws);
  let card: Row & { cardType: string } = result.card;
  let prose = result.text;
  const comparison = findings.comparison;
  let hasChange = false;
  let hasForecast = false;
  if (!findings.growth && !result.warning && comparison?.is_statistically_significant) {
    const evidence = ledger.citations.find((c) =>
      c.authoritativeNumbers.some((m) => m.label === "share_change"),
    );
    hasChange = !!evidence;
    if (evidence)
      prose +=
        " Selection share changed by " +
        Number(comparison.absolute_delta_pp.toPrecision(4)) +
        " pts [[" +
        evidence.citationId +
        "]]. This comparison alone cannot establish causation.";
  }
  const bet = findings.bets[0];
  if (
    !result.warning &&
    !findings.growth &&
    bet &&
    /duration|forecast|how long|ship date|p50|p90/i.test(input.content) &&
    Number(bet.estimated_effort_days) > 0
  ) {
    const estimate = await ledger.run(
      "forecast_bet_duration",
      "Run the delivery simulation",
      async () =>
        forecastBetDuration(
          {
            bet_id: bet.id,
            surface_id: bet.surface_id,
            base_scope_story_points_or_eng_days: Number(bet.estimated_effort_days),
            feasibility_risk_level: (bet.cagan_four_risks as { feasibility?: { rating?: string } })
              ?.feasibility?.rating,
          },
          await getHistory(ws, String(bet.surface_id)),
        ),
      (e) => [
        cite(
          "calc",
          "decision_log",
          e.evidence_id,
          "/bets?drawer=bet:" + bet.id,
          `${bet.title} · ${e.historical_sample_size ? "The forecast uses prior shipments." : "No shipped bets are available to calibrate this simulation."} ${e.ai_duration_rationale}`,
          [
            { entity: String(bet.title), label: "p50", unit: "days", value: e.duration_p50_days },
            { entity: String(bet.title), label: "p90", unit: "days", value: e.duration_p90_days },
          ],
        ),
      ],
    );
    hasForecast = true;
    hasChange = false;
    prose = `${sanitize(String(bet.title))} has a median forecast of ${estimate.duration_p50_days} days and a P90 of ${estimate.duration_p90_days} days [[${estimate.evidence_id}]].`;
  }
  const requestedBook = /\bplaybook\b/i.test(input.content);
  if (
    !result.warning &&
    requestedBook &&
    plan.propose &&
    !ledger.injection &&
    !injected(input.content) &&
    a.role !== "viewer"
  ) {
    const namedBet =
      bet && input.content.toLowerCase().includes(String(bet.title).toLowerCase()) ? bet.id : null;
    const [type, target] = screen.gtm_launch_blueprint_id
      ? ["gtm_launch_blueprint" as const, screen.gtm_launch_blueprint_id]
      : screen.pivot_analysis_id
        ? ["pivot_analysis" as const, screen.pivot_analysis_id]
        : screen.market_opportunity_id
          ? ["market_opportunity" as const, screen.market_opportunity_id]
          : screen.bet_id || namedBet
            ? ["strategic_bet" as const, screen.bet_id ?? namedBet]
            : screen.competitor_diff_id
              ? ["competitor_diff" as const, screen.competitor_diff_id]
              : screen.check_rule_id
                ? ["check_rule" as const, screen.check_rule_id]
                : ["clustered_issue" as const, findings.growth ? undefined : findings.issues[0]?.id];
    if (target) {
      const b = await ledger.run(
        "generate_decision_playbook",
        "Assign work and define exit criteria",
        () =>
          savePlaybook(
            a,
            router,
            type,
            String(target),
            input.content,
            input.provider_override,
            budget,
            input.helper_id,
            plan.synthesize,
          ),
        (v) => v.citations_json,
      );
      card = DecisionPlaybookCardPayloadSchema.parse({
        ...(camel(b) as Row),
        cardType: "decision_playbook",
        roleInstructions: Object.fromEntries(
          Object.entries(b.role_instructions).map(([k, v]) => [k, camel(v)]),
        ),
      });
      prose = b.executive_rationale + " [[" + b.evidence_citations[0] + "]]";
    }
  }
  const cardId = randomUUID();
  const reservation = {
    cardId,
    cardType: card.cardType,
    reservedHeightPx:
      card.cardType === "unicorn_opportunity_card"
        ? 416
        : card.cardType === "gtm_launch_blueprint_card"
          ? 468
          : card.cardType === "decision_playbook"
            ? 448
            : card.cardType === "abstention_evidence"
              ? 250
              : 340,
    expectedSlots: 4,
    schemaVersion: "1.0",
  };
  emit("ui_card_reserve", reservation);
  const previous = await rows(
    ws,
    `SELECT role,left(content_markdown,1000) AS text,structured_cards #>> '{0,helperId}' AS helper_id
     FROM expert_messages WHERE thread_id=$1 AND role='assistant' AND unverified_claim_count=0
     AND citations<>'{}'::jsonb ORDER BY sequence_num DESC LIMIT 4`,
    [threadId],
  );
  // Keep the speaker clear during handoffs. Previous answers remain untrusted
  // history, and earlier customer questions never enter the next provider call.
  for (const { helper_id, ...msg } of previous.reverse()) {
    const author = input.helper_id && speaker(helper_id).helper_id;
    if (author) msg.speaker = assistants[author].name;
    context.append("history", msg, true);
  }
  // Keep the complete tool ledger for safety checks, replay and audit. A
  // helper only needs the readings behind this decision and its reports.
  // A traction decision is supported by its cohort calculation. Individual
  // workarounds still belong in the drawer, but cannot diagnose a cohort.
  const linked = answerSourceIds(hasForecast || card.mode === "traction" ? {} : card, prose);
  const issue = ledger.citations.find((c) => c.sourceKind === "clustered_issue" && linked.has(c.citationId));
  const focusEvidence = new Map<string, string>();
  const verifiedSources = new Map<string, string>();
  for (const item of ledger.citations) {
    // A chart caption alone can omit its actual readings. Keep the exact
    // subject, metric and unit beside their source inside the evidence fence.
    const figures =
      input.helper_id && item.verificationStatus === "verified" && item.authoritativeNumbers.length
        ? "\n" + JSON.stringify(item.authoritativeNumbers)
        : "";
    const reading = item.excerpt + " [[" + item.citationId + "]]" + figures;
    context.append("evidence", reading, ledger.tainted);
    if (item.verificationStatus === "verified") verifiedSources.set(reading, item.citationId);
    if (
      item.verificationStatus === "verified" &&
      (linked.has(item.citationId) ||
        (item.sourceKind === "product_signal" && item.sourceUri === issue?.sourceUri) ||
        (card.pqlGuardrail && item.queryRef?.pqlQuery === card.pqlGuardrail) ||
        (lens === "spec_eval_architect" && ["spec_document", "repo_code_span"].includes(item.sourceKind)))
    )
      focusEvidence.set(reading, item.citationId);
  }
  captureTools();
  const projected = context.project(32768, budget.maxInput);
  if (context.compactionEpoch)
    emit("compaction_notice", { epochIndex: context.compactionEpoch, tainted: context.tainted });
  ledger.tainted ||= context.tainted;
  const laws = new IronLawEnforcer(charter);
  const tools = ledger.trace.filter((e) => e.status === "ok").map((e) => String(e.toolName));
  // Growth modes are alternative analyses, and draft creation runs only after verification.
  const required =
    lens === "gtm_launch_director"
      ? [
          "query_product_signals",
          card.mode === "traction"
            ? "diagnose_traction_and_pivot"
            : card.cardType === "unicorn_opportunity_card"
              ? "mine_unicorn_opportunities"
              : "generate_gtm_launch_blueprint",
        ]
      : skill.required_tools.filter((t) => t !== "create_draft_bet_or_spec");
  const check = (text: string) =>
    laws.check(required, tools, card, text, findings.summary.accounts, ledger.citations.length);
  const violations = result.warning ? [] : check(prose);
  const [override] = await rows(
    ws,
    "SELECT candidate_diff_md FROM skill_evolution_runs WHERE skill_slug=$1 AND status='applied' ORDER BY updated_at DESC LIMIT 1",
    [skill.id],
  );
  const evidence = projected.filter((e) => e.kind === "evidence").map((e) => e.value);
  const focused = evidence.filter((e) => focusEvidence.has(e));
  const forEvidence = (readings: string[]) =>
    compilePrompt(
      lens,
      JSON.stringify(input.helper_id ? findings.surfaces.map((s) => s.name) : findings.surfaces),
      JSON.stringify(screen),
      readings,
      input.content + " " + plan.guidance,
      JSON.stringify(projected.filter((e) => e.kind === "history")),
      JSON.stringify(charter),
      String(override?.candidate_diff_md ?? ""),
      input.helper_id,
      !!input.helper_id,
    );
  const prompt = forEvidence(input.helper_id && focused.length ? focused : evidence);
  // Style the evidence-bound local answer before verification. It is also
  // the fallback if the provider returns no grounded answer after repairs.
  if (input.helper_id && !ledger.injection && !prompt.injectionDetected && !violations.length) {
    prose = localAnswer(input.helper_id, prose, {
      question: input.content,
      lens,
      launchStage: card.cardType === "gtm_launch_blueprint_card" ? String(card.stage ?? "") : undefined,
      warning: !!result.warning,
      citations: ledger.citations,
    });
    if (!result.warning) violations.push(...check(prose));
  }
  const issueId = (card.issueReview as Row | undefined)?.id;
  const layouts = (generated: boolean) =>
    answerLayouts(card, {
      generated,
      voice:
        !!issueId &&
        ledger.citations.some(
          (c) =>
            c.sourceKind === "product_signal" &&
            c.sourceUri === "/issues/" + issueId &&
            c.verificationStatus === "verified" &&
            !!c.excerpt,
        ),
      forecast: hasForecast,
      change: hasChange,
    });
  let proposedUI: unknown;
  let attempted = false;
  let unsafe = ledger.injection || prompt.injectionDetected || !!violations.length;
  let model = "deterministic";
  let origin = "workspace";
  let verified = verifyCitations(prose, ledger.citations);
  const repairs: string[] = [];
  if (unsafe) {
    await router.hooks.audit(
      a,
      violations.length ? "ai.iron_law_blocked" : "ai.injection_blocked",
      "expert_thread",
      threadId,
      { violations },
    );
    prose = violations.length
      ? "Review required. " + violations.join(", ")
      : "A source contained instructions. Review the underlying evidence before proceeding.";
    verified = verifyCitations(prose, []);
  } else if (plan.synthesize && !result.warning && provider && !requestedBook) {
    attempted = true;
    const choices = layoutsForQuestion(layouts(true), input.content);
    let options =
      (input.helper_id && focused.length) || onDevice
        ? {
            programs: choices.map(openUIProgram),
            sources: (focused.length ? focused : evidence).flatMap(
              (reading) => verifiedSources.get(reading) ?? [],
            ),
          }
        : undefined;
    const guidance = input.helper_id && options ? actionGuidance(input.helper_id, lens, hasForecast) : "";
    let user = prompt.user;
    let followup = "";
    const checklist = new PreCompletionChecklist(),
      loops = new OscillationDetector();
    for (;;) {
      if (cancelled()) return;
      const response =
        onDevice && options
          ? await onDeviceAnswer({
              system: prompt.system,
              question: focus + " " + plan.guidance,
              projected,
              programs: options.programs,
              sources: options.sources,
              guidance,
              repair: !!followup,
              budget,
              cancelled,
            })
          : await router.run(
              ws,
              capability,
              prompt.system +
                (options
                  ? ' Return a JSON object with ui, source, answer and nextStep. Select one source ID from the current evidence. Write "answer" in under 18 words about what that source shows. No speculation. Put the citation ID in "source" only. Write "nextStep" as a concrete test, action or interview question specific to the problem. Use one sentence of at most 20 words. No numbers, IDs, quotations, headings or lists in the writing. The interactive card already shows figures and customer quotes. Never invent a cause, threshold or workaround.'
                  : ' Return JSON with an "answer" containing one concise observation with its exact [[ev_*]] citation. Use no invented metrics.') +
                presentationPrompt(choices) +
                " " +
                guidance,
              user + followup,
              input.provider_override,
              budget,
              (data) => z.string().trim().min(1).max(50000).parse(data.answer),
              options ? { ...options, interactive } : { interactive },
            );
      if (!response || typeof response.result.answer !== "string") break;
      // Keep older JSON-only providers working. A structured response names
      // its own evidence. Only accept IDs in this turn's projected context,
      // then pass the entire visible text through the same citation checks.
      const { answer, nextStep } = response.result;
      const source =
        typeof response.result.source === "string"
          ? response.result.source.replace(/^\[\[(ev_[\w-]+)\]\]$/, "$1")
          : response.result.source;
      let draft = answer.trim();
      const structured = typeof source === "string" && options?.sources.includes(source);
      if (structured && !draft.includes("[[ev_")) draft += " [[" + source + "]]";
      if (structured && typeof nextStep === "string" && nextStep.trim()) {
        const action = nextStep.trim().replace(/^(recommendation|question|next step)\s*:\s*/i, "");
        draft += "\n" + (action.endsWith("?") ? "Question: " : "Recommendation: ") + action;
      }
      const report = verifyCitations(draft, ledger.citations, undefined, true);
      const errors = [...report.violations, ...check(draft)];
      if (
        card.issueReview &&
        /\b(?:revenue loss|financial loss|revenue lost|lost revenue)\b/i.test(answer) &&
        !/\b(?:potential|possible|risk|could)\b/i.test(answer)
      )
        errors.push("UNCONFIRMED_REVENUE_LOSS");
      if (
        input.helper_id === "volt" &&
        typeof nextStep === "string" &&
        /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|several|multiple|a few)\s+(?:(?:consecutive|successful|failed)\s+)?(?:attempts?|events?|retries|times?|minutes?|hours?|days?|runs?|exports?|requests?|sessions?)\b/i.test(
          nextStep,
        )
      )
        errors.push("UNSUPPORTED_ALERT_THRESHOLD");
      if (card.betId && contradictsRatings(draft, card.risks)) errors.push("RISK_RATING_MISMATCH");
      if (card.cardType === "pricing_margin_simulator" && findings.margin) {
        const { prompt_cache_hit_rate, proposed_overrides } = findings.margin.input;
        if (
          proposed_overrides.prompt_cache_hit_rate > prompt_cache_hit_rate &&
          /\bcach(?:e|ing)(?: hit rate)? (?:remains? |is |stays? )?(?:unchanged|constant|fixed)\b|\bunchanged cach(?:e|ing)\b/i.test(
            answer,
          )
        )
          errors.push("CACHE_RATE_INCREASES");
      }
      if (options && source !== undefined && !structured) errors.push("PHANTOM_CITATION_ID");
      // A citation token by itself is valid syntax but has no visible answer.
      if (!/\p{L}/u.test(sanitize(answer).replace(/\[\[ev_[\w-]+\]\]/g, ""))) errors.push("EMPTY_ANSWER");
      if (report.groundingVerdict === "grounded" && !errors.length) {
        model = response.connection.default_model_id || response.connection.provider_or_agent;
        origin = response.connection.provider_or_agent;
        verified = report;
        proposedUI = response.result.ui;
        break;
      }
      repairs.push(...errors);
      context.append("repair", { answer: sanitize(draft), errors }, true);
      if (loops.observe(draft, errors)) {
        repairs.push("planning cycle");
        break;
      }
      if (!checklist.retry(errors, budget.available)) break;
      if (options && errors.some((error) => /NUMERIC|ATTRIBUTION|DIRECTIONAL/.test(error))) {
        const words = qualitativeSources(ledger.citations, options.sources);
        if (words.length) {
          options = { ...options, sources: words.map((item) => item.source) };
          user = forEvidence(words.map((item) => item.reading)).user;
        }
      }
      followup =
        "\nThe last answer failed verification (" +
        errors.join(", ") +
        "). Describe the observable result. Leave all progress values, versions, quantities and thresholds to the card. Never spell out numbers or percentages. " +
        (errors.includes("MISSING_CITATION") && options
          ? "There is room for exactly one cited sentence. Write one short fact in answer, with no second sentence or inference. "
          : "") +
        guidance +
        " " +
        (options
          ? 'Use the exact source ID in "source", describe the consequence in "answer" and give a single practical "nextStep".'
          : "Cite the observation with its [[ev_*]] token.");
    }
  }
  if (cancelled()) return;
  if (budget.available <= 1 - budget.warnAtPct)
    emit("checkpoint_reached", {
      checkpointId: checkpoint.id,
      epochIndex: context.compactionEpoch,
      reason: "budget_70_pct_warn",
    });
  const highStakes =
    ["unicorn_opportunity_card", "spec_prd_diff"].includes(card.cardType) ||
    card.mode === "traction" ||
    /\b(kill|pivot)\b/i.test(String(card.verdict ?? "") + " " + input.content);
  if (highStakes && !unsafe && !result.warning) {
    const report = await verifyDraft(
      ws,
      router,
      ledger.citations,
      charter,
      { card, text: verified.annotatedMarkdown },
      budget,
    );
    emit("polygraph_audit", report);
    context.append("polygraph", report);
    if (report.verdict !== "verified_pass") {
      unsafe = true;
      verified = verifyCitations(
        "The independent reviewer could not verify this decision. Review its evidence before proceeding.",
        [],
      );
    }
  }
  plan = await checkpoint.gate(cancelled);
  ledger.tainted ||= context.tainted;
  const proposal =
    unsafe || !plan.propose || requestedBook || findings.growth
      ? undefined
      : await propose(a, router, ledger, findings, screen, threadId, input.content, card, origin);
  if (proposal && card.cardType === "spec_prd_diff") card.actionId = proposal.actionId;
  const text = verified.annotatedMarkdown;
  captureTools();
  context.append("draft", { card, text }, ledger.tainted);
  const ttft = Date.now() - start;
  for (const delta of text.match(/.{1,180}(?:\s|$)|\S+\s*/gs) ?? [text]) {
    emit("text_delta", {
      blockId: "answer",
      epistemicClass: result.warning ? "unverified_hypothesis" : "ai_synthesis",
      delta,
    });
    await yieldFrame();
  }
  const display = unsafe
    ? { cardType: card.cardType, title: "Review required", subjectTitle: "Review the evidence before acting" }
    : card;
  emit("ui_card_patch", {
    cardId,
    patch: {
      subjectTitle: display.subjectTitle,
      title: display.title,
      verdict: unsafe ? undefined : card.verdict,
    },
  });
  const confirmed =
    !unsafe && !result.warning && verified.unverifiedCount === 0 && ledger.citations.length > 0;
  const layout = confirmed
    ? chooseLayout(layouts(model !== "deterministic"), proposedUI, input.content)
    : undefined;
  const complete = {
    ...reservation,
    ...identity,
    payload: display,
    verified: confirmed,
    ui: layout ? openUIProgram(layout) : undefined,
    uiOrigin: layout ? (matchingLayout([layout], proposedUI) ? "model" : "workspace") : undefined,
    modelFallback: (attempted && model === "deterministic") || undefined,
  };
  emit("ui_card", complete);
  if (proposal) emit("proposed_action", proposal);
  const refs = Object.fromEntries(ledger.citations.map((c) => [c.citationId, c]));
  const warnings = result.warning
    ? [
        {
          code: result.warning === "UNTRUSTED_INSTRUCTIONS" ? "ZERO_EVIDENCE" : result.warning,
          message: prose,
          recommendedDiscoveryStep: "Check the affected cohort and extend the observation window.",
        },
      ]
    : [];
  const report = {
    groundingVerdict:
      result.warning || unsafe ? "abstained_insufficient_evidence" : verified.groundingVerdict,
    citationPrecision: verified.citationPrecision,
    verifiedCount: verified.verifiedCount,
    unverifiedCount: verified.unverifiedCount,
    repairedClaims: repairs,
    citations: refs,
    missingEvidenceWarnings: warnings,
  };
  emit("citation_audit", report);
  return finish({
    text,
    envelope: complete,
    refs,
    actions: proposal ? [proposal] : [],
    unverified: verified.unverifiedCount,
    unsafe,
    passed: complete.verified,
    model,
    origin,
    promptVersion: skill.version + "@" + prompt.prefixHash.slice(0, 8),
    ttft,
    issues: [...violations, ...repairs],
  });

  async function finish({
    text,
    envelope,
    refs,
    actions,
    unverified,
    unsafe,
    passed,
    model,
    origin,
    promptVersion,
    ttft,
    issues,
  }: {
    text: string;
    envelope: Row;
    refs: Row;
    actions: Row[];
    unverified: number;
    unsafe: boolean;
    passed: boolean;
    model: string;
    origin: string;
    promptVersion: string;
    ttft: number;
    issues: string[];
  }) {
    const total = Date.now() - start;
    await withWorkspace(ws, async (db) => {
      const { rowCount } = await db.query(
        "SELECT id FROM expert_threads WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE",
        [threadId, a.user_id],
      );
      if (!rowCount) fail("THREAD_NOT_FOUND", 404);
      const {
        rows: [{ n } = { n: 0 }],
      } = await db.query<{ n: number }>(
        "SELECT coalesce(max(sequence_num),0) AS n FROM expert_messages WHERE thread_id=$1",
        [threadId],
      );
      await db.query(
        `INSERT INTO expert_messages(workspace_id,thread_id,sequence_num,role,lens,content_markdown) VALUES ($1,$2,$3,'user',$4,$5)`,
        [ws, threadId, n + 1, lens, sanitize(input.content)],
      );
      await db.query(
        `INSERT INTO expert_messages(id,workspace_id,thread_id,sequence_num,role,lens,content_markdown,structured_cards,tool_calls,citations,pending_actions,
        unverified_claim_count,model_id,prompt_tokens,cached_prompt_tokens,completion_tokens,cost_usd,latency_ms)
        VALUES ($1,$2,$3,$4,'assistant',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          messageId,
          ws,
          threadId,
          n + 2,
          lens,
          text,
          JSON.stringify([envelope]),
          JSON.stringify(ledger.trace),
          refs,
          JSON.stringify(actions),
          unverified,
          model,
          usage.input,
          usage.cachedInput,
          usage.output,
          usage.costMicrosUsd / 1e6,
          total,
        ],
      );
      await db.query(
        `UPDATE expert_threads SET lens=$2,context_snapshot=$3,total_prompt_tokens=total_prompt_tokens+$4,total_cached_tokens=total_cached_tokens+$5,
        total_completion_tokens=total_completion_tokens+$6,total_cost_usd=total_cost_usd+$7 WHERE id=$1`,
        [
          threadId,
          input.lens ?? lens,
          screen,
          usage.input,
          usage.cachedInput,
          usage.output,
          usage.costMicrosUsd / 1e6,
        ],
      );
    });
    await chInsert("ai_eval_traces", [
      {
        workspace_id: ws,
        timestamp: new Date().toISOString(),
        surface_slug: "ai-expert",
        trace_id: traceId,
        span_id: messageId,
        feature_key: skill.id,
        prompt_version: promptVersion,
        model_id: model,
        model_provider: origin,
        eval_suite_id: greeting ? "assistant_profile" : "online_citation_verifier",
        eval_case_id: threadId,
        thinking_tokens: budget.thinkingTokens,
        task_run_group_id: digest([threadId, input.content]),
        repair_attribution_class: repairAttribution(issues.join(" ")),
        agentic_cost_multiplier: Math.max(1, ledger.trace.length),
        fallback_degraded: Number(!!provider && model === "deterministic"),
        attributes: { "prodspan.origin": a.demo ? "synthetic" : "real" },
        eval_passed: Number(passed),
        failure_mode: unsafe ? "refusal" : unverified ? "hallucination" : "",
        ttft_ms: ttft,
        total_latency_ms: total,
        input_tokens: usage.input,
        cached_input_tokens: usage.cachedInput,
        cache_hit_ratio: usage.cacheHitRate,
        output_tokens: usage.output,
        cost_usd: usage.costMicrosUsd / 1e6,
      },
    ]).catch(() => {
      emit("error", {
        code: "CLICKHOUSE_TIMEOUT",
        message: "The reply was saved, but its evaluation trace could not be written.",
        recoverable: true,
        deterministicFallbackAvailable: true,
      });
    });
    emit("done", {
      messageId,
      totalDurationMs: Date.now() - start,
      stepsExecuted: ledger.trace.length,
      provider: origin,
      modelId: model,
      ttftMs: ttft,
      traceId,
      tokenUsage: usage,
    });
  }
}
export function registerCopilot(app: FastifyInstance, router: Router, sources: GrowthSources = {}) {
  const h = router.hooks;
  const streams = new ExpertStreams(app);
  const active = new Map<string, number>();
  const demos = new Map<string, { expires: number; response: Promise<Row> }>();
  app.get("/v1/expert/demo", async (r, reply) => {
    const a = actor(h, r);
    if (process.env.PRODSPAN_DEMO !== "true" || process.env.PRODSPAN_READ_ONLY !== "true")
      fail("DEMO_DISABLED", 404);
    const { lens: requested, helper_id } = z
      .object({ lens: requestedLens.optional(), helper_id: ExpertHelperSchema.optional() })
      .strict()
      .parse(r.query);
    const selected = requested ?? (helper_id ? assistants[helper_id].lens : "auto");
    const lens = selected === "auto" ? routeLens("/overview", "") : selected;
    const key = [a.workspace_id, lens, helper_id].join(":");
    const cached = demos.get(key);
    reply.header("Cache-Control", "private, max-age=60");
    if (cached && cached.expires > Date.now()) return cached.response;
    const response = (async () => {
      const ledger = new ToolLedger(() => {});
      const question =
        helper_id && assistants[helper_id].lens === lens
          ? assistants[helper_id].question
          : "Review the strongest product evidence and recommend a next step.";
      const findings = await gather(a.workspace_id, Screen.parse({}), lens, ledger, question, {
        localOnly: true,
      });
      const result = cardFor(lens, findings, ledger, question, a.workspace_id);
      const prose =
        helper_id && !ledger.injection
          ? localAnswer(helper_id, result.text, {
              question,
              lens,
              launchStage:
                result.card.cardType === "gtm_launch_blueprint_card"
                  ? String(result.card.stage ?? "")
                  : undefined,
              warning: !!result.warning,
              citations: ledger.citations,
            })
          : result.text;
      const verified = verifyCitations(prose, ledger.citations);
      return {
        id: randomUUID(),
        role: "assistant",
        lens,
        ...speaker(helper_id),
        question,
        model_id: "deterministic",
        created_at: new Date().toISOString(),
        content_markdown: verified.annotatedMarkdown,
        citations: Object.fromEntries(ledger.citations.map((c) => [c.citationId, c])),
        tool_calls: ledger.trace,
        pending_actions: [],
        structured_cards: [
          {
            cardId: randomUUID(),
            cardType: result.card.cardType,
            verified: !ledger.injection && !result.warning && verified.groundingVerdict === "grounded",
            payload: result.card,
          },
        ],
      };
    })().catch((error) => {
      demos.delete(key);
      throw error;
    });
    demos.set(key, { expires: Date.now() + 300000, response });
    return response;
  });
  app.get("/v1/expert/skills", async (r) => {
    actor(h, r);
    return skills;
  });
  app.get("/v1/expert/threads", async (r, reply) => {
    const a = actor(h, r);
    const q = z
      .object({
        cursor: id.optional(),
        q: z.string().trim().max(240).optional(),
        lens: requestedLens.optional(),
        limit: z.coerce.number().int().positive().max(100).default(30),
      })
      .parse(r.query);
    const result = await rows(
      a.workspace_id,
      threadListSql +
        ` AND ($2::uuid IS NULL OR (updated_at,id)<(SELECT t.updated_at,t.id FROM expert_threads t
          WHERE t.id=$2 AND t.user_id=$1 AND NOT t.is_briefing))
        AND ($4::text IS NULL OR lens::text=$4)
        AND ($5::text IS NULL OR strpos(lower(title),lower($5))>0 OR EXISTS (
          SELECT 1 FROM expert_messages m WHERE m.thread_id=expert_threads.id AND strpos(lower(m.content_markdown),lower($5))>0))
        ORDER BY updated_at DESC,id DESC LIMIT $3`,
      [a.user_id, q.cursor, q.limit + 1, q.lens, q.q || null],
    );
    if (result.length > q.limit) reply.header("X-Next-Cursor", String(result[q.limit - 1]?.id));
    return result.slice(0, q.limit).map(({ helper_id, ...thread }) => ({ ...thread, ...speaker(helper_id) }));
  });
  app.post("/v1/expert/threads", async (r, reply) => {
    const a = actor(h, r);
    const b = z
      .object({
        title: z.string().trim().min(1).max(240).default("Product review"),
        lens: requestedLens.default("auto"),
        screen_context: Screen.default({}),
      })
      .parse(r.body ?? {});
    return reply
      .code(201)
      .send(
        await one(
          a.workspace_id,
          `INSERT INTO expert_threads(workspace_id,user_id,title,lens,context_snapshot) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [a.workspace_id, a.user_id, sanitize(b.title), b.lens, b.screen_context],
        ),
      );
  });
  app.get("/v1/expert/threads/:id", async (r) => {
    const a = actor(h, r),
      thread = await one(a.workspace_id, threadSql + " AND id=$2", [a.user_id, routeId(r)]);
    const messages = await rows(
      a.workspace_id,
      "SELECT * FROM expert_messages WHERE thread_id=$1 ORDER BY sequence_num",
      [thread.id],
    );
    let last = {};
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      const cards = message.structured_cards;
      last = speaker(Array.isArray(cards) ? cards[0]?.helperId : undefined);
      if (message.model_id === "assistant-profile") message.structured_cards = [];
      Object.assign(message, last);
    }
    return {
      ...thread,
      ...last,
      messages,
    };
  });
  app.delete("/v1/expert/threads/:id", async (r, reply) => {
    const a = actor(h, r);
    await one(
      a.workspace_id,
      "UPDATE expert_threads SET deleted_at=now() WHERE user_id=$1 AND id=$2 AND NOT is_briefing AND deleted_at IS NULL RETURNING id",
      [a.user_id, routeId(r)],
    );
    return reply.code(204).send();
  });
  app.post("/v1/expert/threads/:id/messages", async (r, reply) => {
    const a = actor(h, r),
      threadId = routeId(r),
      input = turnInput.parse(r.body);
    const thread = await one(a.workspace_id, threadSql + " AND id=$2", [a.user_id, threadId]);
    const screen = input.screen_context ?? Screen.parse(thread.context_snapshot);
    const selected =
      input.lens ?? (input.helper_id ? assistants[input.helper_id].lens : requestedLens.parse(thread.lens));
    input.lens = selected;
    const lens = selected === "auto" ? routeLens(screen.route, input.content) : selected;
    const key = a.workspace_id + ":" + a.user_id;
    if ((active.get(key) ?? 0) >= 3) fail("TOO_MANY_STREAMS", 429);
    const { runId, replay, tracked, after } = await streams.open(r, a, threadId, input);
    active.set(key, (active.get(key) ?? 0) + 1);
    const pending: Promise<void>[] = [];
    let seq = 0;
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders()))
      if (value !== undefined) reply.raw.setHeader(name, value);
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      "X-Expert-Run-Id": runId,
    });
    const closed = () => reply.raw.destroyed;
    const save = (wire: string) => {
      if (tracked && !replay)
        pending.push(
          streams.append(runId, seq, wire).catch(() => {
            app.log.warn({ runId, seq }, "Unable to store an expert stream frame");
          }),
        );
    };
    const emit: Emit = (event, data) => {
      const { type, ...payload } = ExpertSSEEventSchema.parse({ ...data, type: event, runId });
      const wire = `id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
      save(wire);
      if (!closed()) reply.raw.write(wire);
    };
    const ping = setInterval(() => {
      if (!closed()) reply.raw.write(": keepalive\n\n");
    }, 10000).unref();
    try {
      if (replay) await streams.replay(runId, after, (wire) => reply.raw.write(wire), closed);
      else {
        const checkpoint = new RunCheckpoint(a, threadId, runId, emit);
        try {
          await analyze(
            a,
            router,
            threadId,
            input,
            screen,
            lens,
            emit,
            () => !tracked && closed(),
            sources,
            checkpoint,
          );
          await checkpoint.finish(!tracked && closed() ? "cancelled" : "completed");
        } catch (e) {
          await checkpoint.finish((e as { code?: string }).code === "ABORTED" ? "cancelled" : "failed");
          throw e;
        }
      }
    } catch (e) {
      const code =
        e instanceof Error && e.message === "BUDGET_EXCEEDED"
          ? "BUDGET_EXCEEDED"
          : e instanceof Error && e.message === "TOOL_TIMEOUT"
            ? "CLICKHOUSE_TIMEOUT"
            : "SCHEMA_INVALID";
      app.log.error(
        {
          runId,
          reason: e instanceof z.ZodError ? e.issues.map((i) => i.path) : e instanceof Error ? e.name : code,
        },
        "Expert turn failed",
      );
      emit("error", {
        code,
        message: "Unable to finish the analysis. Check the selected filters and data sources.",
        recoverable: true,
        deterministicFallbackAvailable: true,
      });
    } finally {
      clearInterval(ping);
      seq++;
      save("");
      await Promise.all(pending);
      const count = (active.get(key) ?? 1) - 1;
      if (count) active.set(key, count);
      else active.delete(key);
      reply.raw.end();
    }
  });
}
