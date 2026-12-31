// Password input comes exclusively through stdin. This is a first-run-only
// operation, scoped to the exact synthetic owner and tenant in a private demo.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { withWorkspace, closeDb, DEMO_USER_ID, DEMO_WORKSPACE_ID } from "../../packages/db/src/index.ts";

if (process.env.PRODSPAN_DEMO !== "false" || process.env.PRODSPAN_READ_ONLY !== "false") {
  throw new Error("Password initialization requires a private instance with demo login disabled");
}
const password = readFileSync(0, "utf8");
if (password.length < 12 || password.length > 512) throw new Error("Choose 12 to 512 characters");
const apiRequire = createRequire(new URL("../../apps/api/package.json", import.meta.url));
const { hash } = apiRequire("@node-rs/argon2");
const passwordHash = await hash(password, { memoryCost: 65536, timeCost: 3, parallelism: 4 });
try {
  await withWorkspace(DEMO_WORKSPACE_ID, async (db) => {
    const changed = await db.query(
      `UPDATE users u
      SET password_hash=$1
      WHERE id=$2 AND u.email='alex@acme.example' AND u.password_hash IS NULL
        AND u.oidc_provider='demo' AND u.oidc_subject='acme-owner'
        AND EXISTS (SELECT FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
          WHERE m.user_id=u.id AND m.role='owner' AND w.id=$3
          AND w.slug='acme-ai-saas' AND w.settings->>'seed'='20260401')`,
      [passwordHash, DEMO_USER_ID, DEMO_WORKSPACE_ID],
    );
    if (changed.rowCount !== 1)
      throw new Error("Expected a new synthetic owner without an existing password");
  });
} finally {
  await closeDb();
}
