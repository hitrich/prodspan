import type { FastifyInstance } from "fastify";
import type { ApiHooks, Principal } from "@prodspan/domain";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { actor, one, rows, id, fail } from "./store.js";
import { RawExecutionContext } from "./harness.js";
import { injected, sanitize } from "../grounding/injection-guard.js";
import type { Emit } from "../tools.js";

const planSchema = z.object({ synthesize: z.boolean(), propose: z.boolean(), guidance: z.string().max(600) });
export function checkpointRoutes(app: FastifyInstance, h: ApiHooks) {
  for (const action of ["pause", "steer", "resume", "cancel"]) {
    app.post("/v1/ai/threads/:threadId/checkpoints/:checkpointId/" + action, async (r) => {
      const a = actor(h, r);
      if (a.role === "viewer" || a.api_key_id || a.agent_id) fail("VIEWER_READ_ONLY", 403);
      h.auth(r, "session", true);
      const { threadId, checkpointId } = z.object({ threadId: id, checkpointId: id }).parse(r.params);
      const patch =
        action === "pause" || action === "cancel"
          ? {}
          : planSchema
              .partial()
              .strict()
              .parse(r.body ?? {});
      if (patch.guidance && injected(patch.guidance)) fail("UNTRUSTED_INSTRUCTIONS", 422);
      if (patch.guidance) patch.guidance = sanitize(patch.guidance);
      const result = await rows(
        a.workspace_id,
        `UPDATE harness_checkpoints SET checkpoint_status=$4,
        plan_tree_json=plan_tree_json||$5::jsonb WHERE id=$1 AND thread_id=$2 AND user_id=$3
        AND checkpoint_status=ANY($6::text[]) RETURNING checkpoint_status,plan_tree_json`,
        [
          checkpointId,
          threadId,
          a.user_id,
          action === "cancel" ? "cancelled" : action === "resume" ? "running" : "paused_user",
          patch,
          action === "resume"
            ? ["paused_user", "pending_hitl_whitelist"]
            : ["running", "paused_user", "pending_hitl_whitelist"],
        ],
      );
      if (!result.length) fail("CHECKPOINT_NOT_ACTIVE", 409);
      await h.audit(a, "checkpoint." + action, "harness_checkpoint", checkpointId);
      return result[0];
    });
  }
}
export class RunCheckpoint {
  readonly raw = new RawExecutionContext();
  constructor(
    readonly who: Principal,
    readonly thread: string,
    readonly id: string,
    private emit: Emit,
  ) {}
  async start(wait: boolean) {
    const plan = { synthesize: true, propose: true, guidance: "" };
    await rows(
      this.who.workspace_id,
      `INSERT INTO harness_checkpoints
      (id,workspace_id,thread_id,user_id,plan_tree_json,checkpoint_status)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [
        this.id,
        this.who.workspace_id,
        this.thread,
        this.who.user_id,
        plan,
        wait ? "pending_hitl_whitelist" : "running",
      ],
    );
    this.emit("plan_proposed", { checkpointId: this.id, threadId: this.thread, plan, waiting: wait });
  }
  async store() {
    await rows(
      this.who.workspace_id,
      `UPDATE harness_checkpoints SET raw_events_json=$2,
     scratchpad_refs_json=$3,compaction_epoch=$4,tainted_across_prior_epochs=tainted_across_prior_epochs OR $5 WHERE id=$1`,
      [
        this.id,
        JSON.stringify(this.raw.events),
        this.raw.scratchpad.slices,
        this.raw.compactionEpoch,
        this.raw.tainted,
      ],
    );
  }
  async gate(cancelled: () => boolean) {
    await this.store();
    const end = Date.now() + 90000;
    let paused = false;
    for (;;) {
      if (cancelled() || Date.now() > end) fail("ABORTED", 409);
      const checkpoint = await one(
        this.who.workspace_id,
        "SELECT checkpoint_status,plan_tree_json FROM harness_checkpoints WHERE id=$1",
        [this.id],
      );
      if (checkpoint.checkpoint_status === "running") {
        const plan = planSchema.parse(checkpoint.plan_tree_json);
        if (paused || (plan.guidance && !this.raw.tainted))
          this.raw.append("steering", plan, !!plan.guidance);
        if (paused) this.emit("step_redirected", { checkpointId: this.id, plan });
        return plan;
      }
      if (checkpoint.checkpoint_status === "cancelled") fail("ABORTED", 409);
      if (!paused)
        this.emit("checkpoint_reached", {
          checkpointId: this.id,
          epochIndex: this.raw.compactionEpoch,
          reason: checkpoint.checkpoint_status === "paused_user" ? "user_paused" : "pending_hitl_whitelist",
        });
      paused = true;
      await delay(350);
    }
  }
  async finish(status: string) {
    await this.store();
    await rows(
      this.who.workspace_id,
      "UPDATE harness_checkpoints SET checkpoint_status=$2 WHERE id=$1 AND checkpoint_status<>'cancelled'",
      [this.id, status],
    );
  }
}
