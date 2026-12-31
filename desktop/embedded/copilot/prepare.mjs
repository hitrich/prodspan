import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const source = import.meta.dirname;
const target = path.resolve(process.argv[2], "copilot");
const platform = process.platform + "-" + process.arch;
const binary = {
  "linux-x64": "linux-x64",
  "darwin-x64": "mac-x64",
  "darwin-arm64": "mac-arm64-metal",
  "win32-x64": "win-x64",
}[platform];
if (!binary) throw Error("No embedded model build for " + platform);
await mkdir(target, { recursive: true });

const manifest = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
const lock = JSON.parse(await readFile(path.join(source, "package-lock.json"), "utf8"));
// Require exactly the native package for this platform. CUDA bundles and the
// development toolchain are never installed. All resolved hashes stay pinned.
const addon = "@node-llama-cpp/" + binary;
const pinned = lock.packages["node_modules/" + addon];
if (!pinned?.integrity || pinned.version !== manifest.dependencies["node-llama-cpp"])
  throw Error("Missing pinned native library for " + platform);
manifest.dependencies[addon] = pinned.version;
lock.packages[""].dependencies = manifest.dependencies;
delete pinned.optional;
for (const [name, value] of [["package.json", manifest], ["package-lock.json", lock]]) {
  await writeFile(path.join(target, name), JSON.stringify(value, null, 2));
}
const args = ["ci", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links", "--workspaces=false"];
const npm = process.env.npm_execpath;
if (npm && npm.endsWith("npm-cli.js")) {
  execFileSync(process.execPath, [npm, ...args], { cwd: target, stdio: "inherit" });
} else {
  execFileSync("npm", args, { cwd: target, stdio: "inherit", shell: process.platform === "win32" });
}
const modules = path.join(target, "node_modules");
const binaries = await readdir(path.join(modules, "@node-llama-cpp"));
if (binaries.length !== 1 || binaries[0] !== binary) throw Error("Unexpected native library set: " + binaries);
for (const file of ["node-llama-cpp/LICENSE", addon + "/LICENSE"]) {
  if (!(await stat(path.join(modules, file))).size) throw Error("Missing license for " + file);
}
// Omit the 36 MB git bundle used only to compile llama.cpp from source.
await unlink(path.join(modules, "node-llama-cpp/llama/gitRelease.bundle"));
for (const name of ["inference.mjs", "Qwen-LICENSE.txt", "llama.cpp-LICENSE.txt", "NOTICE.txt"]) {
  await copyFile(path.join(source, name), path.join(target, name));
}

const weight = path.join(target, "qwen.gguf");
const sha = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db";
const sourceURL =
  "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/" +
  "9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf?download=true";
async function valid(file) {
  if ((await stat(file).catch(() => null))?.size !== 491400032) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex") === sha;
}

if (!(await valid(weight))) {
  const temp = weight + ".part";
  if (process.env.PRODSPAN_GGUF_FILE) {
    await copyFile(process.env.PRODSPAN_GGUF_FILE, temp);
  } else {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const response = await fetch(sourceURL, { signal: AbortSignal.timeout(600000) });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw Error("Model download returned " + response.status);
        }
        await pipeline(response.body, createWriteStream(temp));
        if (!(await valid(temp))) throw Error("Model download incomplete or corrupt.");
        break;
      } catch (error) {
        if (attempt === 4) throw error;
        await sleep(5000 * attempt);
      }
    }
  }
  if (!(await valid(temp))) throw Error("The model checksum does not match the pinned Qwen release.");
  await rename(temp, weight);
}
const { selfCheck } = await import(pathToFileURL(path.join(target, "inference.mjs")).href);
await selfCheck();
console.log("Verified the pinned Qwen model and " + binary + " inference engine.");
