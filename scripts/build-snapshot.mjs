import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildQueueSnapshot, scheduledArtifactImportBlockers } from "../src/lib/scheduled-scan.js";

const { values } = parseArgs({ options: {
  "state-file": { type: "string", default: "data/scheduled-scan-state.json" },
  "output-file": { type: "string", default: "data/queue-snapshot.json" },
} });
const source = resolve(values["state-file"]);
const output = resolve(values["output-file"]);
if (source === output) throw new Error("Snapshot and checkpoint paths must differ.");
const snapshot = buildQueueSnapshot(JSON.parse(await readFile(source, "utf8")));
const blockers = scheduledArtifactImportBlockers(snapshot, { maxAgeHours: 36 });
if (blockers.length) throw new Error(blockers.join(" "));
await mkdir(dirname(output), { recursive: true });
const temp = output + ".tmp-" + process.pid;
await writeFile(temp, JSON.stringify(snapshot) + "\n", { flag: "wx" });
try {
  await rename(temp, output);
} catch (error) {
  await unlink(temp);
  throw error;
}
console.log(`Published snapshot of ${snapshot.prs.length} PRs for ${snapshot.merged_since} to ${snapshot.generated_at}.`);
