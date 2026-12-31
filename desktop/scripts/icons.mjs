// Run on macOS after changing assets/icon.png. Commit both platform icons so
// Windows builds can run without Xcode or a macOS host.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dest = path.join(root, "build-icons");
const iconset = path.join(mkdtempSync(path.join(tmpdir(), "prodspan-icons-")), "ProdSpan.iconset");
mkdirSync(dest, { recursive: true });
mkdirSync(iconset);
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const px = String(size * scale);
    const name = "icon_" + size + "x" + size + (scale === 1 ? "" : "@2x") + ".png";
    execFileSync("sips", [
      "-z",
      px,
      px,
      path.join(root, "assets/icon.png"),
      "--out",
      path.join(iconset, name),
    ]);
  }
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(dest, "icon.icns")]);

const images = [16, 32, 48, 64, 128, 256];
const header = Buffer.alloc(6 + images.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let position = header.length;
const pngs = images.map((size, i) => {
  const name = path.join(path.dirname(iconset), size + ".png");
  execFileSync("sips", ["-z", String(size), String(size), path.join(root, "assets/icon.png"), "--out", name]);
  const png = readFileSync(name);
  const entry = 6 + i * 16;
  header[entry] = header[entry + 1] = size % 256;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(position, entry + 12);
  position += png.length;
  return png;
});
writeFileSync(path.join(dest, "icon.ico"), Buffer.concat([header, ...pngs]));
