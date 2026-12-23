import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { googleTestRunners } from "../../src/lib/native-evidence.js";
import { checkCompatibility } from "../check-compatibility.mjs";

export function checkInputs(queue, snapshot, audit) {
  if (!isDeepStrictEqual(queue, snapshot) || !snapshot?.runtime_report || !audit?.native_plan
    || !checkCompatibility(snapshot).checks) throw new Error("Scan input changed or unavailable.");
  const raw = snapshot.runtime_report;
  const { native_plan: plan, ...report } = audit;
  const normalized = { ...report, results: report.results.map(({ files: _files, ...pr }) => pr) };
  if (!isDeepStrictEqual(normalized, snapshot.upstream_report) || plan.repository !== "brave/brave-core"
    || plan.status !== "not_run" || plan.schema !== 1
    || ["batch_id", "version", "tag_sha", "browser_sha", "run_id", "attempt"].some((k) => plan[k] !== raw[k])) {
    throw new Error("The native selection does not belong to the published scan.");
  }
}

const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const tag = /^[a-f0-9]{40}$/;
export function sourceURL(path, release) {
  if (!tag.test(release?.tag_sha)) throw new Error("Invalid release identity.");
  // Auxiliary codec pinned to the release DEPS revision and its own SHA-256.
  if (path === "bitcoin/src/base58.cpp") {
    return "https://raw.githubusercontent.com/bitcoin/bitcoin/8105bce5b384c72cf08b25b7c5343622754e7337/src/base58.cpp";
  }
  if (path === "DEPS") return "https://raw.githubusercontent.com/brave/brave-core/" + release.tag_sha + "/DEPS";
  if (!/^(ios\/browser\/ui\/webui|net\/base|test\/data\/brave_ads\/conversions\/order|components|browser|chromium|chromium_src|patches|base|common|third_party)\/[\w./-]+$/.test(path)
    || path.split("/").some((part) => !part || part.startsWith("."))) throw new Error("Invalid pinned source path.");
  if (path.startsWith("chromium/")) {
    if (!/^\d{2,4}\.\d{1,5}\.\d{1,6}\.\d{1,5}$/.test(release.chromium_version)) throw new Error("Chromium dependency requires review.");
    return "https://raw.githubusercontent.com/chromium/chromium/" + release.chromium_version + "/" + path.slice(9);
  }
  return "https://raw.githubusercontent.com/brave/brave-core/" + release.tag_sha + "/" + path;
}

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(18000) });
      if (!response.ok) throw new Error("Public file unavailable, HTTP " + response.status);
      const parts = [];
      let length = 0;
      for await (const part of response.body) {
        length += part.length;
        if (length > 4_000_000) throw new Error("Pinned file too large.");
        parts.push(part);
      }
      return Buffer.concat(parts);
    } catch (error) {
      if (attempt >= 3) throw error;
      await pause(1000 * attempt);
    }
  }
}

// DEPS is never evaluated. Only the one external codec declaration is
// relevant to this runner. Unrelated dependency rolls must not disable it.
export function codecDeclaration(data) {
  const entries = data.toString("utf8").split(/\r?\n/).filter((line) => line.includes("third_party/bitcoin-core/src"));
  if (entries.length !== 1) throw new Error("Missing or ambiguous codec dependency.");
  return Buffer.from(entries[0].trim() + "\n");
}

export function verifyInput(path, data, pin, plan) {
  if (createHash("sha256").update(data).digest("hex") !== pin) {
    throw new Error("Review changed dependency " + path);
  }
  const test = plan?.files.find((file) => file.path === path);
  if (test) {
    const id = createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
    if (id !== test.release_blob) throw new Error("Test bytes do not match the scan " + path);
  }
}

export async function prepare(suite, root, queue, read = download, plan) {
  if (suite !== "wallet" && !googleTestRunners.includes(suite)) throw new Error("Unknown test harness.");
  const pins = await json("scripts/native-" + suite + "/pins.json");
  const paths = Object.keys(pins);
  if (!paths.length || paths.length > 160) throw new Error("Review the source manifest.");
  const directory = join(root, "native-" + suite, "source");
  const worker = async () => {
    while (paths.length) {
      const path = paths.shift();
      const bytes = await read(sourceURL(path, queue.runtime_report));
      const data = path === "DEPS" ? codecDeclaration(bytes) : bytes;
      verifyInput(path, data, pins[path], plan);
      const file = join(directory, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data, { flag: "wx" });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log("Verified", Object.keys(pins).length, "pinned files for", suite);
}

// A health warning can fail the parent after a valid queue has been
// published. Require that exact published attempt even in this case.
export function selectRun(runtime, env) {
  const run = runtime?.run_id;
  if (typeof run !== "string" || !/^[1-9]\d{0,19}$/.test(run)
    || (env.GITHUB_EVENT_NAME === "workflow_run" && (env.PARENT_RUN !== run || env.PARENT_ATTEMPT !== runtime.attempt))) {
    throw new Error("No matching published scan attempt.");
  }
  return run;
}

if (import.meta.main) {
  const action = process.argv[2];
  const queue = await json("scan/data/queue-snapshot.json");
  if (action === "select") {
    const run = selectRun(queue.runtime_report, process.env);
    if (!checkCompatibility(queue).checks) throw new Error("No matching scan to test.");
    await appendFile(process.env.GITHUB_OUTPUT, "scan=" + run + "\n");
  } else if (action === "validate") {
    checkInputs(queue, await json("data/queue-snapshot.json"), await json("data/upstream-tests.json"));
  } else {
    const { native_plan } = await json("data/upstream-tests.json");
    await prepare(action, process.env.RUNNER_TEMP, queue, download, native_plan);
  }
}
