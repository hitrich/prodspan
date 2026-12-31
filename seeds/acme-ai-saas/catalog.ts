import { ago, forWorkspace } from "../fixture.ts";
export { ago, day, epoch, sha, json } from "../fixture.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID } from "../../packages/db/src/index.ts";

export const workspace = DEMO_WORKSPACE_ID;
export const owner = DEMO_USER_ID;
export const insert = forWorkspace(workspace);
export const id = (n: number) => "01950000-0000-7000-8000-" + String(n).padStart(12, "0");

export const surfaces = [
  { slug: "onboarding", name: "Onboarding", type: "onboarding", score: 93, route: "/welcome/**", mrr: 40500 },
  {
    slug: "checkout-billing",
    name: "Checkout & billing",
    type: "billing",
    score: 82,
    route: "/checkout/**",
    mrr: 63200,
  },
  {
    slug: "ai-copilot",
    name: "AI Copilot",
    type: "ai_feature",
    score: 71,
    route: "/assistant/**",
    mrr: 27500,
  },
  {
    slug: "sso-enterprise",
    name: "Enterprise SSO",
    type: "platform",
    score: 54,
    route: "/auth/**",
    mrr: 35200,
  },
] as const;

type Issue = readonly [string, number, number, string, string, string, string];
export const issues: readonly Issue[] = [
  [
    "Enterprise SSO redirect loop on Checkout",
    3,
    142000,
    "friction_bug",
    "critical",
    "After v2.14.0, four enterprise accounts return to sign-in after authentication. Checkout drop-off rose 38.4%.",
    "We authenticate in Okta and Checkout takes us straight back to the sign-in page.",
  ],
  [
    "Copilot retries erode gross margin",
    2,
    83000,
    "margin_bleed",
    "critical",
    "Repeated completions raised cost per request, cutting gross margin from 71% to 48%.",
    "The assistant starts again after giving me the first answer. Our usage doubled.",
  ],
  [
    "SCIM provisioning gap",
    3,
    96000,
    "competitive_gap",
    "high",
    "RivalFlow now offers SCIM at $35 per seat. Three accounts cited automatic provisioning at cancellation.",
    "RivalFlow removes access automatically when an employee leaves. We need that for our audit.",
  ],
  [
    "Missing tax ID blocks checkout",
    1,
    28400,
    "ux_dropoff",
    "high",
    "VAT validation fails when billing is inherited from a parent organization.",
    "Our invoice has a VAT number already. It still asks for another one.",
  ],
  [
    "Copilot loses source citations",
    2,
    21750,
    "ai_quality_regression",
    "high",
    "Long replies sometimes omit the source linked in the first paragraph.",
    "I can’t send this to my team unless I can tell where the data came from.",
  ],
  [
    "Invitation links expire too soon",
    0,
    17200,
    "ux_dropoff",
    "medium",
    "A link sent on Friday often expires before the new teammate starts on Monday.",
    "Our new starters get expired invites after the weekend.",
  ],
  [
    "Invoice PDF omits line items",
    1,
    12600,
    "friction_bug",
    "medium",
    "Large invoices truncate the last page in exported billing documents.",
    "Exported invoices only show the first page of charges.",
  ],
  [
    "First answer arrives late",
    2,
    12100,
    "friction_bug",
    "medium",
    "Time to first token exceeds two seconds on longer requests.",
    "I’m never sure whether the assistant received the message.",
  ],
  [
    "Domain verification needs clearer errors",
    3,
    9900,
    "unmet_need",
    "medium",
    "Admins need to see which DNS record failed before retrying.",
    "Tell me which part of my domain record is wrong.",
  ],
  [
    "Workspace setup stalls on import",
    0,
    8600,
    "ux_dropoff",
    "medium",
    "Large CSV files time out before the sample rows appear.",
    "I waited for the import, but it never showed a preview.",
  ],
  [
    "Annual plan discount is hard to find",
    1,
    8200,
    "unmet_need",
    "medium",
    "Buyers miss the price comparison when switching billing cadence.",
    "Can we see how much a year would save before we change plans?",
  ],
  [
    "Usage limit warnings arrive too late",
    2,
    7600,
    "competitive_gap",
    "medium",
    "StackPilot increased Pro usage limits. Customers want headroom estimates before a run.",
    "StackPilot’s cap lets us finish the month without asking finance for an increase.",
  ],
  [
    "Duplicate welcome emails",
    0,
    4200,
    "friction_bug",
    "low",
    "Retries sometimes enqueue the same welcome message twice.",
    "The welcome guide reached my team twice.",
  ],
  [
    "Role names differ across identity providers",
    3,
    3900,
    "unmet_need",
    "low",
    "Identity and workspace role labels do not match in admin settings.",
    "Does the editor role correspond to author in our directory?",
  ],
  [
    "Billing address resets on refresh",
    1,
    3200,
    "friction_bug",
    "low",
    "A browser refresh during address verification clears unsaved fields.",
    "I had to type the company address again.",
  ],
  [
    "Long prompts overflow the editor",
    2,
    2700,
    "friction_bug",
    "low",
    "Pasted output wraps beyond the composer on smaller displays.",
    "I can’t read the end of a pasted paragraph on a tablet.",
  ],
  [
    "Template previews lack context",
    0,
    2100,
    "unmet_need",
    "low",
    "The first-run template selector does not preview sample records.",
    "I want to see a filled example before choosing.",
  ],
  [
    "Receipt link is hard to locate",
    1,
    1800,
    "unmet_need",
    "low",
    "Billing owners search the workspace menu for prior receipts.",
    "Where do I find the receipt from last month?",
  ],
];
export const accounts = [
  ["Globex", 46000],
  ["Initech", 41000],
  ["Northstar", 31000],
  ["Vanguard", 24000],
] as const;

export const ssoQuotes = [
  issues[0]?.[6] ?? "",
  "The identity prompt succeeds, but it sends me back to the same Checkout screen.",
  "I tried paying for more seats three times today and keep getting signed out.",
  "The SAML response is valid. The callback just keeps bouncing between two pages.",
  "After our identity provider redirects, the purchase never finishes.",
  "Nobody in procurement can complete Checkout using SSO this morning.",
  "We can use the dashboard. Only Checkout asks us to authenticate again.",
  "The new billing flow takes us back to Okta after every redirect.",
  "We can’t renew until the single sign-on loop is fixed.",
  "The payment button opens sign-in again even though I am already signed in.",
  "Every SAML callback starts a new session when we buy seats.",
  "We have a purchase order expiring today and sign-in keeps restarting.",
  "We tested two browsers. Both send admins from Checkout to the login page.",
  "An identity redirect started looping right after the latest release.",
  "We see a successful login in our audit log and no payment confirmation.",
  "I approve the identity prompt and then have to approve it again.",
  "Step two in billing loops through our corporate sign-in indefinitely.",
  "This only happens when we use single sign-on to add licenses.",
  "We can’t get past the last redirect after the Checkout sign-in.",
];
export function account(issue: number, i: number): readonly [string, number] {
  if (issue === 0) return accounts[i % 4] ?? accounts[0];
  const count = issue === 2 ? 3 : 5;
  const arr = issues[issue]?.[2] ?? 0;
  return [`team-${issue + 1}-${(i % count) + 1}`, arr / count];
}

export async function identity(db: Client) {
  await insert(db, "workspaces", {
    id: workspace,
    slug: "acme-ai-saas",
    name: "Acme AI SaaS",
    settings: {
      demo_mode: true,
      seed: 20260401,
      default_currency: "USD",
      workspace_total_arr_usd: 1996800,
      default_gross_margin_target_pct: 70,
    },
  });
  await db.query(
    `INSERT INTO users(id,email,full_name,oidc_provider,oidc_subject)
    VALUES($1,'alex@acme.example','Alex Morgan','demo','acme-owner') ON CONFLICT(id) DO NOTHING`,
    [owner],
  );
  await insert(db, "workspace_members", { id: id(3), user_id: owner, role: "owner" });
  for (const [i, surface] of surfaces.entries()) {
    await insert(db, "product_surfaces", {
      id: id(11 + i),
      name: surface.name,
      slug: surface.slug,
      surface_type: surface.type,
      owner_user_id: owner,
      health_status: surface.score < 70 ? "critical" : surface.score < 85 ? "degraded" : "healthy",
      health_score: surface.score,
      attributed_mrr_usd: surface.mrr,
      is_ai_powered: i === 2,
      route_patterns: [surface.route],
      repo_paths: ["src/" + surface.slug + "/**"],
      slo_targets: {
        max_p95_latency_ms: i === 2 ? 2500 : 750,
        max_cls: 0.1,
        min_eval_pass_rate: 0.92,
        max_friction_rate_pct: 5,
      },
    });
  }
  for (const [i, tag, commit, title, surface, pr, age] of [
    [0, "v2.14.0", "8f3c91a", "Refresh SAML session before checkout", 3, 418, 10],
    [1, "v2.13.2", "63ab40d", "Move payment details into the review step", 1, 410, 34],
    [2, "v2.13.1", "7bd401f", "Add workspace import previews", 0, 401, 44],
    [3, "v2.13.0", "a14c982", "Cache assistant context", 2, 390, 63],
  ] as const)
    await insert(db, "releases", {
      id: id(21 + i),
      version_tag: tag,
      commit_sha: commit,
      title,
      surface_id: id(11 + surface),
      pr_number: pr,
      repo_full_name: "acme/platform",
      deployed_at: ago(age),
      author_handle: "alex",
      metadata: { files_changed: ["src/" + surfaces[surface].slug + "/index.ts"] },
    });
  for (const [i, name, slug, role, unit, baseline, current, target, pql] of [
    [
      0,
      "Weekly active teams",
      "weekly-active-teams",
      "north_star",
      "count",
      1240,
      1350,
      1500,
      "type:adoption",
    ],
    [1, "M3 retention", "m3-retention", "retention_cohort", "percent", 86.1, 84.3, 90, "type:adoption"],
    [2, "Gross margin", "gross-margin", "unit_economics", "percent", 71, 48, 75, "surface:ai-copilot"],
    [
      3,
      "Exposed ARR",
      "exposed-arr",
      "guardrail",
      "usd",
      183000,
      issues.reduce((sum, issue) => sum + (["high", "critical"].includes(issue[4]) ? issue[2] : 0), 0),
      125000,
      "severity:(high OR critical)",
    ],
    [4, "Eval pass rate", "eval-pass-rate", "guardrail", "percent", 94.2, 81.5, 96, "type:eval_fail"],
  ] as const) {
    await insert(db, "north_star_metrics", {
      id: id(31 + i),
      name,
      slug,
      tree_role: role,
      unit,
      baseline_value: baseline,
      current_value: current,
      target_value: target,
      pql_definition: pql,
      is_primary: i === 0,
      parent_metric_id: i === 0 ? null : id(31),
      direction: i === 3 ? "lower_is_better" : "higher_is_better",
      target_date: ago(-90).slice(0, 10),
      owner_user_id: owner,
    });
  }
}
