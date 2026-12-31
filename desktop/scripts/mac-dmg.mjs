import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readlink, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { FuseState, FuseV1Options, getCurrentFuseWire } from "@electron/fuses";

export async function bundleNotices(root, buildPath) {
  // Electron's own notices ship beside Electron.app. A drag install copies
  // only the bundle, so include these in the signed resources as well.
  const to = path.join(buildPath, "Electron.app/Contents/Resources");
  await copyFile(path.join(root, "LICENSE"), path.join(to, "LICENSE"));
  await copyFile(path.join(root, "../NOTICE"), path.join(to, "NOTICE"));
  await copyFile(path.join(root, "assets/Inter-LICENSE.txt"), path.join(to, "Inter-LICENSE.txt"));
  await copyFile(path.join(buildPath, "LICENSE"), path.join(to, "Electron-LICENSE.txt"));
  await copyFile(path.join(buildPath, "LICENSES.chromium.html"), path.join(to, "LICENSES.chromium.html"));
}

export function signingOptions() {
  const identity = process.env.PRODSPAN_MAC_SIGN_IDENTITY?.trim();
  const profile = process.env.PRODSPAN_MAC_NOTARY_PROFILE?.trim();
  if (!identity && !profile) {
    console.warn("Using an ad hoc app signature. This build has no Developer ID or Apple notarization.");
    return null;
  }
  if (!identity?.startsWith("Developer ID Application: ") || !profile) {
    throw new Error("Set both the Developer ID Application identity and notarytool Keychain profile.");
  }
  return { identity, profile };
}

function notarize(image, app, { identity, profile }) {
  execFileSync("codesign", ["--sign", identity, "--timestamp", image]);
  const result = JSON.parse(
    execFileSync("xcrun", [
      "notarytool", "submit", image, "--keychain-profile", profile, "--wait", "--output-format", "json",
    ]),
  );
  if (result.status !== "Accepted") throw new Error("Apple rejected submission " + result.id);
  // The disk image submission includes the nested app. Staple that ticket
  // to the standalone app too, before creating the legacy ZIP.
  for (const file of [image, app]) {
    execFileSync("xcrun", ["stapler", "staple", file]);
    execFileSync("xcrun", ["stapler", "validate", file]);
    execFileSync("codesign", ["--verify", "--strict", file]);
  }
}

async function verifyContents(mount, { arch, binary, fuses, root, version }) {
  const app = path.join(mount, path.basename(binary));
  const contents = path.join(app, "Contents");
  const plist = path.join(contents, "Info.plist");
  const field = (key) => execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim();
  assert.equal(await readlink(path.join(mount, "Applications")), "/Applications");
  assert.equal(field("CFBundleIdentifier"), "app.prodspan.desktop");
  assert.equal(field("CFBundleShortVersionString"), version);
  const icon = await readFile(path.join(root, "build-icons/icon.icns"));
  for (const file of [path.join(mount, ".VolumeIcon.icns"), path.join(contents, "Resources", field("CFBundleIconFile"))]) {
    assert((await readFile(file)).equals(icon), "Unexpected installer icon at " + file);
  }
  for (const file of ["LICENSE", "NOTICE", "Inter-LICENSE.txt", "Electron-LICENSE.txt", "LICENSES.chromium.html"]) {
    assert((await readFile(path.join(contents, "Resources", file))).length > 0, "Missing " + file);
  }
  const executable = path.join(contents, "MacOS", field("CFBundleExecutable"));
  execFileSync("lipo", [executable, "-verify_arch", arch === "arm64" ? "arm64" : "x86_64"]);
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  const actual = await getCurrentFuseWire(app);
  for (const [key, enabled] of Object.entries(fuses)) {
    assert.equal(actual[key], enabled ? FuseState.ENABLE : FuseState.DISABLE, FuseV1Options[key]);
  }
  return app;
}

export async function createDiskImage(options) {
  const { binary, root, arch, signing } = options;
  const scratch = await mkdtemp(path.join(tmpdir(), "prodspan-dmg-"));
  const source = path.join(scratch, "installer");
  const mount = path.join(scratch, "verify");
  const target = path.join(root, "dist", "ProdSpan-macOS-" + arch + ".dmg");
  const image = path.join(scratch, path.basename(target));
  const layout = path.join(import.meta.dirname, "mac-dmg-layout.template");
  let mounted = false;
  try {
    await mkdir(source);
    execFileSync("ditto", [binary, path.join(source, path.basename(binary))]);
    await symlink("/Applications", path.join(source, "Applications"));
    await copyFile(layout, path.join(source, ".DS_Store"));
    await copyFile(path.join(root, "build-icons/icon.icns"), path.join(source, ".VolumeIcon.icns"));
    execFileSync("SetFile", ["-a", "C", source]);
    execFileSync("hdiutil", [
      "create", "-quiet", "-fs", "HFS+", "-format", "UDZO", "-nospotlight",
      "-volname", "Drag ProdSpan to Applications", "-srcfolder", source, image,
    ]);
    if (signing) notarize(image, binary, signing);
    execFileSync("hdiutil", ["verify", "-quiet", image]);
    execFileSync("hdiutil", [
      "attach", "-quiet", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, image,
    ]);
    mounted = true;
    assert.deepEqual(await readFile(path.join(mount, ".DS_Store")), await readFile(layout));
    const app = await verifyContents(mount, options);
    if (process.env.PRODSPAN_MAC_SMOKE === "1") {
      assert.equal(arch, process.arch, "Use a matching macOS runner for the launch test.");
      const copy = path.join(scratch, path.basename(binary));
      execFileSync("ditto", [app, copy]);
      for (const phase of ["first", "reopen"]) {
        execFileSync(process.execPath, [
          path.join(import.meta.dirname, "installed-smoke.mjs"),
          path.join(copy, "Contents/MacOS/ProdSpan"),
          path.join(scratch, "profile"),
          phase,
        ], { stdio: "inherit", timeout: 360000 });
      }
    }
    await copyFile(image, target);
    console.log("Verified macOS disk image", target);
  } finally {
    if (mounted) execFileSync("hdiutil", ["detach", "-quiet", mount]);
    await rm(scratch, { recursive: true, force: true });
  }
}
