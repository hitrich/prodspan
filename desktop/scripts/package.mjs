import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { flipFuses, FuseV1Options as Fuse, FuseVersion } from "@electron/fuses";
import { packager } from "@electron/packager";
import yazl from "yazl";
import { bundleNotices, createDiskImage, signingOptions } from "./mac-dmg.mjs";

const platform = process.argv[2];
const mac = platform === "darwin";
const arch = process.argv[3] || (mac ? process.arch : "x64");
if (!["darwin", "win32"].includes(platform) || !["arm64", "x64"].includes(arch)) {
  throw new Error("Choose darwin or win32, followed by arm64 or x64.");
}
if (mac && process.platform !== "darwin") throw new Error("Build the macOS bundle on a Mac.");

const root = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "dist");
const runtime = path.join(root, "runtime");
if (arch !== process.arch || platform !== process.platform) {
  throw Error("Package on the target operating system and processor to include the correct model libraries.");
}
for (const file of ["web/static/app.js", "api/engine/index.mjs", "copilot/qwen.gguf", "worker.cjs"]) {
  if (!(await stat(path.join(runtime, file))).size) throw Error("Run npm run build:desktop first.");
}
const name = manifest.productName;
const fuses = {
  [Fuse.RunAsNode]: false,
  [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
  [Fuse.EnableNodeCliInspectArguments]: false,
  [Fuse.EnableEmbeddedAsarIntegrityValidation]: true,
  [Fuse.OnlyLoadAppFromAsar]: true,
  [Fuse.EnableCookieEncryption]: true,
  [Fuse.GrantFileProtocolExtraPrivileges]: false,
};
const signing = mac ? signingOptions() : null;
await mkdir(out, { recursive: true });
const [folder] = await packager({
  name,
  platform,
  arch,
  dir: root,
  out,
  icon: path.join(root, "build-icons", mac ? "icon.icns" : "icon.ico"),
  appBundleId: "app.prodspan.desktop",
  appCategoryType: "public.app-category.productivity",
  appVersion: manifest.version,
  appCopyright: "ProdSpan contributors",
  electronVersion: manifest.devDependencies.electron,
  asar: true,
  extraResource: [runtime],
  overwrite: true,
  prune: false,
  // Native libraries and model weights must stay outside app.asar.
  // Keep source trees, tests and profiles out of the packaged shell.
  ignore: (name) =>
    Boolean(name) &&
    !/^[/\\]embedded(?:[/\\]web(?:[/\\]assets\.cjs)?)?$/.test(name) &&
    (!/^[/\\](?:src|assets|renderer|local|intelligence|package\.json|LICENSE)(?:[/\\]|$)/.test(name) ||
      /[/\\](?:\.|__tests__|tests?(?:[/\\]|$))|\.(?:test|spec)\.[cm]?js$/i.test(name)),
  win32metadata: { CompanyName: manifest.author, FileDescription: manifest.description },
  ...(mac && {
    usageDescription: { LocalNetwork: "Connect to your ProdSpan server on this network." },
    afterExtract: [
      async ({ buildPath }) => {
        await bundleNotices(root, buildPath);
        // Change the Electron binary before applying a Developer ID signature.
        if (signing) await flipFuses(path.join(buildPath, "Electron.app"), { version: FuseVersion.V1, ...fuses });
      },
    ],
  }),
  ...(signing && { osxSign: { identity: signing.identity, continueOnError: false } }),
});

const binary = path.join(folder, name + (mac ? ".app" : ".exe"));
if (!signing) await flipFuses(binary, { version: FuseVersion.V1, resetAdHocDarwinSignature: mac, ...fuses });

const archive = path.join(out, [name, manifest.version, mac ? "macOS" : "Windows", arch].join("-") + ".zip");
if (mac) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", binary]);
  await createDiskImage({ root, binary, arch, fuses, signing, version: manifest.version });
}
// Hosted builds publish the DMG or the Inno installer. Avoid compressing a second copy of the model.
if (process.env.PRODSPAN_INSTALLER_ONLY === "1") {
  console.log("Prepared installer contents", folder);
} else if (mac) {
  execFileSync("ditto", ["-c", "-k", "--keepParent", binary, archive]);
} else {
  const zip = new yazl.ZipFile();
  const written = pipeline(zip.outputStream, createWriteStream(archive));
  for (const item of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const file = path.join(item.parentPath, item.name);
    zip.addFile(file, name + "/" + path.relative(folder, file).split(path.sep).join("/"));
  }
  zip.end();
  await written;
}
if (process.env.PRODSPAN_INSTALLER_ONLY !== "1") console.log(archive);
