// Produces a clean, upload-ready zip of the built extension for the Chrome Web
// Store. Builds first, then zips dist/ while excluding OS cruft (.DS_Store) and
// any source maps so nothing extraneous ships to users or reviewers.

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const releaseDir = resolve(root, "release");

// manifest.json (not package.json) is the version the Web Store reads, so the
// release filename is named from it to avoid the two ever drifting apart.
const { version } = JSON.parse(
  readFileSync(resolve(root, "public/manifest.json"), "utf8"),
);
const zipPath = resolve(releaseDir, `styleshift-v${version}.zip`);

// 1. Fresh production build.
execFileSync("npm", ["run", "build"], { stdio: "inherit" });

// 2. Strip OS/editor cruft and any stray source maps from dist.
execFileSync("find", [
  "dist",
  "(",
  "-name",
  ".DS_Store",
  "-o",
  "-name",
  "*.map",
  ")",
  "-delete",
]);

// 3. Zip dist/ contents at the archive root (manifest.json must be top-level).
mkdirSync(releaseDir, { recursive: true });
const tempDir = mkdtempSync(resolve(releaseDir, ".styleshift-"));
const tempZipPath = resolve(tempDir, "extension.zip");
try {
  execFileSync("zip", ["-r", "-X", tempZipPath, "."], {
    cwd: resolve(root, "dist"),
    stdio: "inherit",
  });
  // Replace this version's archive only after zip has completed successfully.
  renameSync(tempZipPath, zipPath);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

console.log(`\nPackaged extension → ${zipPath}`);
