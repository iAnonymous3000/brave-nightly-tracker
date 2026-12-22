import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { readPortableReport } from "../src/lib/portable.js";

const path = process.argv[2];
const source = await readFile(path, "utf8");
const state = JSON.parse(source);
const raw = JSON.parse(await readFile(join(process.env.RUNNER_TEMP, "portable", "results.json"), "utf8"));
if (raw.run_id !== process.env.GITHUB_RUN_ID || raw.attempt !== process.env.GITHUB_RUN_ATTEMPT
  || !readPortableReport(raw, buildQueueSnapshot(state))) throw new Error("Invalid component results");
if (await readFile(path, "utf8") !== source) throw new Error("Checkpoint changed");
const temp = path + ".component-" + process.pid;
await writeFile(temp, JSON.stringify({ ...state, portable_report: raw }, null, 2) + "\n", { flag: "wx" });
await rename(temp, path);
if (raw.results.some((r) => r.status !== "passed")) process.exitCode = 1;
