// Adds the Linux packages to a release's latest.json, the file installed
// desktop apps read to find updates (src/lib/desktop-updater.ts). Run by the
// linux-release job in .github/workflows/release.yml, once, after both
// architectures are built:
//
//   node scripts/add-linux-to-latest-json.mjs <latest.json> <packages folder> <download URL base>
//
// The updater looks for linux-<arch>-<appimage|deb|rpm> and then linux-<arch>,
// with Rust's names for the architectures (x86_64, aarch64), whatever the
// package files call them. Only packages with a signature (<package>.sig, made
// when TAURI_SIGNING_PRIVATE_KEY is set) are added; every other entry in the
// file is kept, so one architecture can be missing or added later.

import fs from "node:fs";
import path from "node:path";

const PACKAGES = {
    "linux-x86_64-appimage": "OpenKeep-linux-x86_64.AppImage",
    "linux-x86_64-deb": "OpenKeep-linux-amd64.deb",
    "linux-x86_64-rpm": "OpenKeep-linux-x86_64.rpm",
    // For an updater that doesn't know its format.
    "linux-x86_64": "OpenKeep-linux-x86_64.AppImage",
    "linux-aarch64-appimage": "OpenKeep-linux-aarch64.AppImage",
    "linux-aarch64-deb": "OpenKeep-linux-arm64.deb",
    "linux-aarch64-rpm": "OpenKeep-linux-aarch64.rpm",
    "linux-aarch64": "OpenKeep-linux-aarch64.AppImage",
};

const [latestFile, folder, base] = process.argv.slice(2);
if (!latestFile || !folder || !base) {
    console.error("Usage: node scripts/add-linux-to-latest-json.mjs <latest.json> <packages folder> <download URL base>");
    process.exit(1);
}

const latest = JSON.parse(fs.readFileSync(latestFile, "utf8"));
latest.platforms ??= {};
for (const [target, file] of Object.entries(PACKAGES)) {
    const sigFile = path.join(folder, `${file}.sig`);
    if (!fs.existsSync(path.join(folder, file)) || !fs.existsSync(sigFile)) {
        console.log(`${target}: no signed ${file}, not added`);
        continue;
    }
    latest.platforms[target] = { signature: fs.readFileSync(sigFile, "utf8").trim(), url: `${base}/${file}` };
    console.log(`${target}: ${file}`);
}
fs.writeFileSync(latestFile, JSON.stringify(latest, null, 2));
