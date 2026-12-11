// Downloads the ast-metrics binary that Tauri bundles as a sidecar.
//
// The binary lands in src-tauri/binaries/ast-metrics-<target-triple>, the
// name Tauri expects for an externalBin. The folder is not committed: this
// script runs before `tauri dev` and `tauri build` and does nothing when the
// pinned version is already there.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pinned on purpose: the JSON format of `review` may change between versions.
const VERSION = "0.44.0";

const TARGETS = {
  "darwin arm64": { asset: "ast-metrics_Darwin_arm64", triple: "aarch64-apple-darwin" },
  "darwin x64": { asset: "ast-metrics_Darwin_x86_64", triple: "x86_64-apple-darwin" },
  "linux arm64": { asset: "ast-metrics_Linux_arm64", triple: "aarch64-unknown-linux-gnu" },
  "linux x64": { asset: "ast-metrics_Linux_x86_64", triple: "x86_64-unknown-linux-gnu" },
  "win32 x64": { asset: "ast-metrics_Windows_x86_64.exe", triple: "x86_64-pc-windows-msvc" },
};

const target = TARGETS[`${process.platform} ${process.arch}`];
if (!target) {
  console.error(`ast-metrics has no prebuilt binary for ${process.platform}/${process.arch}.`);
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = join(root, "src-tauri", "binaries");
const extension = process.platform === "win32" ? ".exe" : "";
const destination = join(directory, `ast-metrics-${target.triple}${extension}`);
const stamp = join(directory, "ast-metrics.version");

const current = existsSync(stamp) ? readFileSync(stamp, "utf8").trim() : null;
if (current === VERSION && existsSync(destination)) {
  process.exit(0);
}

const url = `https://github.com/ast-metrics/ast-metrics/releases/download/v${VERSION}/${target.asset}`;
console.log(`Downloading ast-metrics ${VERSION} (${target.triple})…`);
const response = await fetch(url);
if (!response.ok) {
  console.error(`Download failed: ${response.status} ${response.statusText} for ${url}`);
  process.exit(1);
}
mkdirSync(directory, { recursive: true });
const temporary = `${destination}.download`;
writeFileSync(temporary, Buffer.from(await response.arrayBuffer()));
chmodSync(temporary, 0o755);
renameSync(temporary, destination);
writeFileSync(stamp, `${VERSION}\n`);
console.log(`ast-metrics ready: ${destination}`);
