import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Resolve esbuild input paths relative to the build's working directory.
// Use the innermost node_modules to find the package beneath pnpm's .pnpm.
export async function writeNotices(output, base, inputs, additional = []) {
  const folders = new Set(additional);
  for (const filename of Object.keys(inputs)) {
    const file = path.resolve(base, filename);
    const parts = file.split(path.sep);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0) continue;
    const end = at + (parts[at + 1].startsWith("@") ? 3 : 2);
    folders.add(parts.slice(0, end).join(path.sep));
  }
  const notices = new Set();
  for (const folder of folders) {
    const manifest = JSON.parse(await readFile(path.join(folder, "package.json"), "utf8"));
    const files = (await readdir(folder, { withFileTypes: true }))
      .filter(
        (entry) => entry.isFile() && /^(?:license|licence|copyright|notice|ofl)(?:[.-]|$)/i.test(entry.name),
      )
      .map((entry) => entry.name)
      .sort();
    const texts = await Promise.all(files.map((name) => readFile(path.join(folder, name), "utf8")));
    notices.add([manifest.name + " " + manifest.version, manifest.license, ...texts].join("\n"));
  }
  await writeFile(output, [...notices].sort().join("\n\n"));
}
