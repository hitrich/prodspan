import { build } from "esbuild";
import { cp, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { writeNotices } from "./notices.mjs";

const desktop = path.resolve(import.meta.dirname, "..");
const root = path.dirname(desktop);
const output = path.join(desktop, "runtime");
const modules = path.join(desktop, "node_modules");
const external = ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "@node-rs/argon2"];
await mkdir(output, { recursive: true });
const result = await build({
  entryPoints: [path.join(desktop, "embedded/api/engine.mts")],
  // Retain the relative path used to verify the pinned, signed-off skill files.
  outfile: path.join(output, "api/engine/index.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  metafile: true,
  legalComments: "eof",
  banner: {
    js: `import { createRequire as createNativeRequire } from "node:module";
import { fileURLToPath as nativePath } from "node:url";
const require = createNativeRequire(import.meta.url);
const __filename = nativePath(import.meta.url);
const __dirname = nativePath(new URL(".", import.meta.url));`,
  },
  alias: {
    pg: path.join(desktop, "embedded/data/pg.mts"),
    ioredis: path.join(root, "packages/db/src/desktop-redis.ts"),
    bullmq: path.join(root, "packages/db/src/desktop-jobs.ts"),
  },
  external,
  define: { "process.env.NODE_ENV": '"production"' },
});
const assets = [
  ["packages/db/migrations/postgres", "migrations"],
  ["packages/ai-expert/skills", "skills"],
  ["desktop/embedded/api/worker.cjs", "worker.cjs"],
];
for (const [from, dest] of assets) {
  await cp(path.join(root, from), path.join(output, dest), { recursive: true });
}
const native = (await readdir(path.join(modules, "@node-rs")))
  .filter((name) => name.startsWith("argon2-" + process.platform + "-" + process.arch))
  .map((name) => "@node-rs/" + name);
if (!native.length) throw Error("Install the native authentication package for this build platform.");
for (const name of [...external, ...native]) {
  await cp(path.join(modules, name), path.join(output, "node_modules", name), { recursive: true });
}

await writeNotices(path.join(output, "API-NOTICES.txt"), process.cwd(), result.metafile.inputs);
console.log("Bundled the full API, database migrations and verified skills.");
