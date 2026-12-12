#!/usr/bin/env bun
// Usage:
//   bun ensure-executable.mjs --target <dir> [--os auto|mac|win] [--dry-run] [--json]
//
// Ensures <target> and <target>/DrawDB exist, and ensures the OS-appropriate
// DrawDB Local executable is present in <target>:
//   mac -> <target>/DrawDB Local.app
//   win -> <target>/drawdb-local.exe
//
// If missing, fetches ONLY the matching OS executable from:
//   https://github.com/machingclee/drawdb-local/tree/main/executables

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const REPO_URL = "https://github.com/machingclee/drawdb-local.git";
const RAW_BASE = "https://raw.githubusercontent.com/machingclee/drawdb-local/main";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      index += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function detectOs(requested) {
  const val = String(requested ?? "auto").trim().toLowerCase();
  if (val === "mac" || val === "macos" || val === "darwin") return "mac";
  if (val === "win" || val === "windows" || val === "win32") return "win";
  if (val !== "auto") {
    fail(`Unsupported --os "${requested}". Only "mac" and "win" executables are available.`);
  }
  if (process.platform === "darwin") return "mac";
  if (process.platform === "win32") return "win";
  fail(
    `Detected platform "${process.platform}", but only macOS ("mac") and Windows ("win") executables are published in https://github.com/machingclee/drawdb-local/tree/main/executables. Pass --os mac or --os win explicitly if needed.`,
  );
}

function executableMarker(targetDir, platform) {
  if (platform === "mac") {
    return {
      dest: path.join(targetDir, "DrawDB Local.app"),
      binary: path.join(targetDir, "DrawDB Local.app", "Contents", "MacOS", "drawdb-local"),
      repoSubpath: "executables/mac",
      entryName: "DrawDB Local.app",
    };
  }
  return {
    dest: path.join(targetDir, "drawdb-local.exe"),
    binary: path.join(targetDir, "drawdb-local.exe"),
    repoSubpath: "executables/win",
    entryName: "drawdb-local.exe",
  };
}

function trySparseClone(platform, targetDir, marker) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "drawdb-local-exec-"));
  try {
    const clone = spawnSync(
      "git",
      ["clone", "--depth", "1", "--filter=blob:none", "--sparse", REPO_URL, tmpDir],
      { encoding: "utf8" },
    );
    if (clone.status !== 0) {
      throw new Error(clone.stderr || clone.stdout || "git clone failed");
    }
    const sparse = spawnSync("git", ["-C", tmpDir, "sparse-checkout", "set", marker.repoSubpath], {
      encoding: "utf8",
    });
    if (sparse.status !== 0) {
      throw new Error(sparse.stderr || sparse.stdout || "git sparse-checkout failed");
    }
    const source = path.join(tmpDir, marker.repoSubpath, marker.entryName);
    if (!fs.existsSync(source)) {
      throw new Error(`Expected ${marker.repoSubpath}/${marker.entryName} not found in repository`);
    }
    fs.cpSync(source, marker.dest, { recursive: true, force: true });
    if (platform === "mac") {
      fs.chmodSync(marker.binary, 0o755);
      spawnSync("xattr", ["-dr", "com.apple.quarantine", marker.dest], { stdio: "ignore" });
    }
    return "git-sparse-clone";
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function downloadFile(url, dest) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
}

async function tryRawDownload(platform, marker) {
  if (platform === "win") {
    await downloadFile(`${RAW_BASE}/executables/win/drawdb-local.exe`, marker.dest);
    return "https-raw-download";
  }
  const files = [
    "Contents/Info.plist",
    "Contents/MacOS/drawdb-local",
    "Contents/Resources/icon.icns",
  ];
  for (const rel of files) {
    const url = `${RAW_BASE}/executables/mac/${encodeURIComponent("DrawDB Local.app")}/${rel}`;
    await downloadFile(url, path.join(marker.dest, rel));
  }
  fs.chmodSync(marker.binary, 0o755);
  spawnSync("xattr", ["-dr", "com.apple.quarantine", marker.dest], { stdio: "ignore" });
  return "https-raw-download";
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const rawTarget = flags.target ?? positional[0];
if (!rawTarget) {
  fail("Usage: bun ensure-executable.mjs --target <dir> [--os auto|mac|win] [--dry-run] [--json]");
}

const targetDir = path.resolve(String(rawTarget));
const drawdbDir = path.join(targetDir, "DrawDB");
const platform = detectOs(flags.os);
const marker = executableMarker(targetDir, platform);

const targetExisted = fs.existsSync(targetDir);
const drawdbExisted = fs.existsSync(drawdbDir);
const execExisted = fs.existsSync(marker.binary);

if (flags["dry-run"]) {
  const plan = {
    targetDir,
    drawdbDir,
    os: platform,
    executablePath: marker.dest,
    targetExisted,
    drawdbExisted,
    executableInstalled: execExisted,
    action: execExisted ? "none" : `fetch ${marker.repoSubpath}/${marker.entryName}`,
  };
  if (flags.json) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log(`Target folder : ${plan.targetDir} (${targetExisted ? "exists" : "will create"})`);
    console.log(`DrawDB folder : ${plan.drawdbDir} (${drawdbExisted ? "exists" : "will create"})`);
    console.log(`OS            : ${plan.os}`);
    console.log(`Executable    : ${plan.executablePath} (${execExisted ? "already present" : "missing - will download/clone"})`);
  }
  process.exit(0);
}

fs.mkdirSync(drawdbDir, { recursive: true });

let method = "already-installed";
if (!execExisted) {
  try {
    method = trySparseClone(platform, targetDir, marker);
  } catch (gitError) {
    try {
      method = await tryRawDownload(platform, marker);
    } catch (dlError) {
      fail(
        [
          `Failed to install DrawDB Local (${platform}) into ${targetDir}.`,
          `  git sparse-clone error : ${gitError.message}`,
          `  https download error   : ${dlError.message}`,
          `You can manually copy ${marker.repoSubpath}/${marker.entryName} from https://github.com/machingclee/drawdb-local/tree/main/executables`,
        ].join("\n"),
      );
    }
  }
}

const report = {
  targetDir,
  drawdbDir,
  os: platform,
  executablePath: marker.dest,
  createdTargetDir: !targetExisted,
  createdDrawdbDir: !drawdbExisted,
  method,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Workspace ready at ${report.targetDir}`);
  console.log(`  DrawDB folder : ${report.drawdbDir}${report.createdDrawdbDir ? " (created)" : ""}`);
  console.log(`  executable    : ${report.executablePath} (${report.method})`);
}
