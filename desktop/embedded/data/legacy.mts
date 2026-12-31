import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { generateGtmLaunchBlueprint } from "../../../packages/idea-gtm/src/launch.ts";
import { decode, MAX_BYTES } from "../../local/store.cjs";
import { Pool } from "./pg.mts";

type RecordDates = { id: string; createdAt: string; updatedAt: string };
type Project = RecordDates & {
  name: string;
  description: string;
  example: boolean;
  brief: {
    ideaId: string;
    audience: string;
    problem: string;
    solution: string;
    scope: string;
    success: string;
    risks: string;
  };
  feedback: (RecordDates & { customer: string; source: string; text: string })[];
  ideas: (RecordDates & { title: string; description: string; status: string; feedbackIds: string[] })[];
  tasks: (RecordDates & { title: string; done: boolean })[];
  experiments: (RecordDates & {
    title: string;
    hypothesis: string;
    metric: string;
    target: string;
    result: string;
    decision: string;
  })[];
};

type Client = Awaited<ReturnType<Pool["connect"]>>;

function sections(items: Record<string, string>) {
  return Object.entries(items)
    .filter(([, value]) => value.trim())
    .map(([label, value]) => "## " + label + "\n\n" + value)
    .join("\n\n");
}

async function importProject(db: Client, workspace: string, user: string, project: Project, offset: number) {
  const surface = randomUUID();
  const { name, brief, tasks, createdAt, updatedAt } = project;
  await db.query(
    `INSERT INTO product_surfaces
      (id, workspace_id, owner_user_id, slug, name, description, lifecycle, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'discovery', $7, $8)`,
    [surface, workspace, user, "project-" + project.id, name, project.description, createdAt, updatedAt],
  );

  // A restored copy in 0.2 can reuse every ID except the project ID. Remap
  // children within this project so links never cross between copies.
  const issues = new Map(project.feedback.map((note) => [note.id, randomUUID()]));
  if (issues.size) {
    const notes = project.feedback.map((note) => ({
      ...note,
      id: issues.get(note.id),
      summary: [note.text, [note.customer, note.source].filter(Boolean).join(" · ")]
        .filter(Boolean)
        .join("\n\n"),
    }));
    await db.query(
      `INSERT INTO clustered_issues
        (workspace_id, surface_id, id, fingerprint, title, summary, issue_kind, friction_category, severity,
         top_attributes, first_seen_at, last_seen_at, created_at, updated_at)
       SELECT $1, $2, id, 'desktop-' || id, left(trim(text), 180), summary, 'unmet_need', 'feedback', 'info',
         jsonb_build_object('customer', customer, 'source', source, 'representative_quotes', jsonb_build_array(text)),
         "createdAt", "updatedAt", "createdAt", "updatedAt"
       FROM jsonb_to_recordset($3::jsonb) AS notes(id uuid, text text, summary text, customer text, source text,
         "createdAt" timestamptz, "updatedAt" timestamptz)`,
      [workspace, surface, JSON.stringify(notes)],
    );
  }

  const ideas = project.ideas.map((idea) => {
    const issueIds = idea.feedbackIds.map((id) => issues.get(id));
    return {
      ...idea,
      id: randomUUID(),
      node_kind: "opportunity",
      status: idea.status === "parked" ? "parked" : "active",
      evidence: { issue_id: issueIds[0], issue_ids: issueIds, original_status: idea.status },
    };
  });
  const tests = project.experiments.map(
    ({ title, hypothesis, metric, target, result, decision, createdAt, updatedAt }) => ({
      id: randomUUID(),
      createdAt,
      updatedAt,
      title,
      node_kind: "assumption_test",
      status: "active",
      assumption: { belief: hypothesis, metric, target, result, decision },
      description: sections({
        Hypothesis: hypothesis,
        Metric: metric,
        Target: target,
        Result: result,
        Decision: decision,
      }),
    }),
  );
  const nodes = [...ideas, ...tests].map((node, i) => ({
    ...node,
    position: { x: 320 * ((offset + i) % 5), y: 200 * Math.floor((offset + i) / 5) },
  }));
  if (nodes.length) {
    await db.query(
      `INSERT INTO opportunity_nodes
        (workspace_id, surface_id, owner_user_id, id, node_kind, status, title, description,
         assumption_hypothesis, evidence_summary, canvas_position, created_at, updated_at)
       SELECT $1, $2, $3, id, node_kind, status, title, description, COALESCE(assumption, '{}'),
         COALESCE(evidence, '{}'), position, "createdAt", "updatedAt"
       FROM jsonb_to_recordset($4::jsonb) AS nodes(id uuid, node_kind ost_node_kind, status ost_node_status,
         title text, description text, assumption jsonb, evidence jsonb, position jsonb,
         "createdAt" timestamptz, "updatedAt" timestamptz)`,
      [workspace, surface, user, JSON.stringify(nodes)],
    );
  }

  const selected = ideas[project.ideas.findIndex((idea) => idea.id === brief.ideaId)];
  const content = sections({
    Idea: selected?.title ?? "",
    Audience: brief.audience,
    Problem: brief.problem,
    Solution: brief.solution,
    Scope: brief.scope,
    Success: brief.success,
    Risks: brief.risks,
  });
  if (!content && !tasks.length) return nodes.length;

  // The full workspace opens a spec and a launch plan from a draft bet.
  // Keep every imported plan in draft without inventing delivery decisions.
  const bet = randomUUID();
  const opportunity = selected?.id ?? null;
  const next = await db.query("SELECT coalesce(max(substr(bet_code,5)::int),0)+1 AS n FROM strategic_bets");
  const code = "BET-" + String(next.rows[0].n).padStart(3, "0");
  await db.query(
    `INSERT INTO strategic_bets
      (id, workspace_id, surface_id, owner_user_id, bet_code, opportunity_node_id, title, summary, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      bet,
      workspace,
      surface,
      user,
      code,
      opportunity,
      selected?.title ?? name,
      brief.problem || project.description,
      createdAt,
      updatedAt,
    ],
  );
  if (content) {
    await db.query(
      `INSERT INTO spec_documents
        (workspace_id, surface_id, author_user_id, bet_id, opportunity_node_id, slug, title,
         content_markdown, linked_issue_ids, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::uuid[],$10,$11)`,
      [
        workspace,
        surface,
        user,
        bet,
        opportunity,
        "brief-" + project.id,
        name + " product brief",
        content,
        selected?.evidence.issue_ids ?? [],
        createdAt,
        updatedAt,
      ],
    );
  }
  // The Launch editor accepts up to 100 checkboxes per plan.
  for (let i = 0; i < tasks.length; i += 100) {
    const title = name + " launch" + (tasks.length > 100 ? " " + (i / 100 + 1) : "");
    const plan = generateGtmLaunchBlueprint({ title });
    const checks = tasks.slice(i, i + 100).map(({ title, done }) => ({
      title,
      category: "project",
      group: "Project tasks",
      ownerRole: "pm_cpo",
      blockingLaunch: false,
      status: done ? "done" : "todo",
    }));
    await db.query(
      `INSERT INTO gtm_launch_blueprints
        (workspace_id, created_by, target_entity_type, target_entity_id, title,
         product_weight_pct, distribution_weight_pct, primary_gtm_motion, channel_plans_json,
         launch_timeline_json, non_code_ops_checklist_json, created_at, updated_at)
       VALUES ($1,$2,'strategic_bet',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        workspace,
        user,
        bet,
        title,
        plan.product_weight_pct,
        plan.distribution_weight_pct,
        plan.primary_gtm_motion,
        JSON.stringify(plan.channel_plans_json),
        JSON.stringify(plan.launch_timeline_json),
        JSON.stringify(checks),
        createdAt,
        updatedAt,
      ],
    );
  }
  return nodes.length;
}

/** Import a 0.2 snapshot exactly once. Never open its store for writing or transmit the contents. */
export async function importProjects(dataDirectory: string, userId: string, workspaceId: string) {
  const file = join(dataDirectory, "..", "local-workspace", "state.json");
  const action = "desktop.import_0_2";
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_BYTES) return 0;
    const db = await new Pool().connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT set_config('app.current_workspace_id', $1::uuid::text, true)", [workspaceId]);
      const prior = await db.query("SELECT 1 FROM audit_logs WHERE workspace_id=$1 AND action=$2 LIMIT 1", [
        workspaceId,
        action,
      ]);
      if (prior.rowCount) {
        await db.query("COMMIT");
        return 0;
      }
      const snapshot: { projects: Project[] } = decode(await readFile(file, "utf8"));
      const projects = snapshot.projects.filter((project) => !project.example);
      let offset = 0;
      for (const project of projects) {
        offset += await importProject(db, workspaceId, userId, project, offset);
      }
      if (projects.length) {
        await db.query(
          `INSERT INTO audit_logs(workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json)
           VALUES ($1,$2,$3,'workspace',$1,jsonb_build_object('projects',$4::int))`,
          [workspaceId, userId, action, projects.length],
        );
      }
      await db.query("COMMIT");
      return projects.length;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  } catch (error) {
    // Never log diagnostics containing a user's old project text or SQL parameters.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("ProdSpan could not import the 0.2 projects. The originals are still available.");
    }
    return 0;
  }
}
