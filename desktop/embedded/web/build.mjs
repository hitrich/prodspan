import { build } from "esbuild";
import postcss from "postcss";
import { copyFile, cp, mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { writeNotices } from "../../scripts/notices.mjs";

const here = import.meta.dirname;
const desktop = path.resolve(here, "../..");
const web = path.resolve(desktop, "../apps/web");
const requireWeb = createRequire(path.join(web, "package.json"));
const tailwind = requireWeb("@tailwindcss/postcss");
const output = path.join(desktop, "runtime/web");
const product = path.join(web, "src/product");
const workers = (await readdir(product)).filter((name) => name.endsWith(".worker.ts"));
const shared = {
  absWorkingDir: web,
  bundle: true,
  metafile: true,
  minify: true,
  charset: "utf8",
  legalComments: "eof",
  platform: "browser",
  target: "chrome130",
  outdir: path.join(output, "static"),
  nodePaths: [path.join(web, "node_modules")],
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_PRODSPAN_DESKTOP": '"1"',
  },
};

await mkdir(output, { recursive: true });
const [, , workerBundle, workspaceBundle] = await Promise.all([
  copyFile(path.join(here, "index.html"), path.join(output, "index.html")),
  cp(path.join(web, "public"), output, { recursive: true }),
  build({
    ...shared,
    entryPoints: workers.map((name) => path.join(product, name)),
    // Keep the actual worker URLs constructed with new URL(..., import.meta.url).
    // The files contain browser JavaScript, served as text/javascript.
    outExtension: { ".js": ".ts" },
    format: "iife",
  }),
  build({
    ...shared,
    entryPoints: { app: path.join(here, "entry.jsx") },
    jsx: "automatic",
    format: "esm",
    splitting: true,
    alias: {
      "next/navigation": path.join(here, "navigation.mjs"),
      "next/dynamic": path.join(here, "dynamic.jsx"),
      "nuqs/adapters/next/app": "nuqs/adapters/react",
    },
    loader: { ".woff2": "file", ".woff": "file", ".webp": "file", ".png": "file" },
    plugins: [
      {
        name: "workspace-styles",
        setup(builder) {
          builder.onResolve({ filter: /^\/fonts\// }, ({ path }) => ({ path, external: true }));
          builder.onLoad({ filter: /[\\/]styles[\\/]theme\.css$/ }, async ({ path: from }) => {
            const source = await readFile(from, "utf8");
            const result = await postcss([tailwind({ base: web })]).process(source, { from });
            return { contents: result.css, loader: "css" };
          });
        },
      },
    ],
  }),
]);
await writeNotices(
  path.join(output, "../WEB-NOTICES.txt"),
  web,
  { ...workerBundle.metafile.inputs, ...workspaceBundle.metafile.inputs },
  [path.resolve(web, "../../packages/chrome-ui")],
);
console.log("Bundled the ProdSpan workspace with", workers.length, "web workers.");
