import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdtemp, open, readFile, readdir, realpath, rm } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { declaredTests } from "../upstream-tests.mjs";
import { buildPlan, requireValid, sha256 } from "./plan.mjs";
import { executePlan, invocation, targets } from "./protocol.mjs";

async function readBounded(path, limit) {
  const info = await lstat(path);
  requireValid(info.isFile() && info.size > 0 && info.size <= limit, "Invalid file type or size");
  return readFile(path);
}

export function verifyProvenance(plan, proof) {
  const keys = ["version", "tag_sha", "browser_sha", "queue_sha256", "upstream_sha256", "manifest_sha256"];
  const digest = (hash) => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) && !/^0+$/.test(hash);
  requireValid(proof?.schema === 1 && proof.target === "linux-x64" && keys.every((key) => proof[key] === plan[key])
    && digest(proof.args_sha256) && targets.every((target) => digest(proof.binaries?.[target]))
    && proof.binaries[targets[0]] !== proof.binaries[targets[1]], "Operator provenance mismatch");
  return { args_sha256: proof.args_sha256,
    binaries: Object.fromEntries(targets.map((target) => [target, proof.binaries[target]])) };
}

export function verifySource(bytes, candidates) {
  const blob = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  const names = new Set(declaredTests(bytes.toString("utf8").replace(/^/gm, "+")));
  requireValid(bytes.length <= 450000 && candidates.every((entry) =>
    entry.release_blob === blob && names.has(entry.name)), "Release source or test declaration mismatch");
}

async function isolatedHost() {
  requireValid(process.platform === "linux" && process.arch === "x64" && process.getuid() !== 0,
    "Requires an isolated non-root Linux x64 worker");
  const interfaces = await readdir("/sys/class/net");
  const addresses = Object.values(networkInterfaces()).flat();
  requireValid(interfaces.length === 1 && interfaces[0] === "lo" && addresses.length
    && addresses.every((address) => address.internal), "Only a loopback interface is allowed");
}

async function fingerprint(path) {
  const info = await lstat(path, { bigint: true });
  requireValid(info.isFile() && (info.mode & 0o111n) && !(info.mode & 0o6022n)
    && await realpath(path) === path, "Expected a regular, trusted executable");
  return [info.ino, info.dev, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

async function verifyBinary(path, expected) {
  const id = await fingerprint(path);
  const file = await open(path, "r");
  const header = Buffer.alloc(20);
  try { await file.read(header, 0, 20, 0); } finally { await file.close(); }
  requireValid(header.subarray(0, 6).toString("hex") === "7f454c460201"
    && header.readUInt16LE(18) === 62 && [2, 3].includes(header.readUInt16LE(16)), "Expected x64 ELF");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  requireValid(hash.digest("hex") === expected && id === await fingerprint(path), "Binary digest mismatch");
  return id;
}

async function preparedBuild(build, plan, proof) {
  const directory = resolve(build);
  requireValid(basename(dirname(directory)) === "out" && await realpath(directory) === directory,
    "Expected a canonical Chromium out directory");
  const root = dirname(dirname(directory));
  requireValid(sha256(await readBounded(join(directory, "args.gn"), 1024 * 1024)) === proof.args_sha256,
    "Build arguments do not match operator provenance");
  for (const [path, cases] of Map.groupBy(plan.cases, (entry) => entry.path)) {
    const source = join(root, "brave", path);
    requireValid(await realpath(source) === source, "Unexpected source location");
    verifySource(await readBounded(source, 450000), cases);
  }
  const binaries = new Map();
  for (const target of targets) {
    const path = join(directory, target);
    binaries.set(target, { path, id: await verifyBinary(path, proof.binaries[target]) });
  }
  return { root, binaries };
}

function launch(path, args, home, env) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(path, args, { cwd: home, env, detached: true, shell: false, stdio: "ignore" });
    let timedOut = false;
    function stopGroup() {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") reject(new Error("Process group cleanup failed")); }
    }
    const timer = setTimeout(() => { timedOut = true; stopGroup(); }, 180000);
    child.once("error", () => { clearTimeout(timer); reject(new Error("Test binary failed to start")); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      stopGroup();
      resolveExit(timedOut ? null : code);
    });
  });
}

async function invoke(binary, name) {
  await isolatedHost();
  requireValid(binary.id === await fingerprint(binary.path), "Binary changed after verification");
  const home = await mkdtemp("/tmp/brave-native-");
  try {
    const { args, env, output } = invocation(home, name);
    const exitCode = await launch(binary.path, args, home, env);
    requireValid(binary.id === await fingerprint(binary.path), "Binary changed during testing");
    if (exitCode == null) return { exitCode, data: null, sha256: null };
    try {
      const bytes = await readBounded(output, 64 * 1024 * 1024);
      return { exitCode, data: JSON.parse(bytes), sha256: sha256(bytes) };
    } catch {
      // Never include a binary's output, environment or profile in a receipt.
      return { exitCode, data: null, sha256: null };
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

export async function run(args) {
  const text = { type: "string" };
  const { values } = parseArgs({ args, options: {
    queue: text, upstream: text, mode: text, build: text, provenance: text, pr: text,
    "allow-isolated-native-tests": { type: "boolean" },
  } });
  const { mode = "plan", queue, upstream, build, provenance, pr } = values;
  requireValid(queue && upstream && ["plan", "discover", "run"].includes(mode)
    && (pr == null || /^[1-9]\d{0,9}$/.test(pr)), "Supply --queue, --upstream and a valid mode");
  const plan = buildPlan(await readBounded(queue, 32 * 1024 * 1024),
    await readBounded(upstream, 64 * 1024 * 1024), pr && Number(pr));
  if (mode === "plan") return plan;
  requireValid(build && provenance && values["allow-isolated-native-tests"] && plan.eligible,
    "Live modes require eligible cases, --build, --provenance and --allow-isolated-native-tests");
  await isolatedHost();
  const proof = verifyProvenance(plan, JSON.parse(await readBounded(provenance, 32768)));
  const { root, binaries } = await preparedBuild(build, plan, proof);
  const result = await executePlan(plan, mode, root, (target, name) => invoke(binaries.get(target), name));
  return { ...result, ...proof };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = await run(process.argv.slice(2));
    console.log(JSON.stringify(report, null, 2));
    if (report.mode !== "plan" && (!report.discovered
      || (report.mode === "run" && report.passed !== report.discovered))) process.exitCode = 2;
  } catch (error) {
    const detail = error instanceof SyntaxError || error.code ? "Check arguments, files and JSON." : error.message;
    console.error("Native checks stopped. " + detail);
    process.exitCode = 1;
  }
}
