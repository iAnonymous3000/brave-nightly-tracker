import { metricsProbes } from "./metrics.mjs";
import { panelProbes } from "./panels.mjs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { snapshotRelease } from "../../src/lib/nightly-release.js";
import { buildQueueSnapshot } from "../../src/lib/scheduled-scan.js";
import { desktopBinding, nativeDesktopPlan, readNativeDesktopReport } from "../../src/lib/native-desktop.js";
import { withDisposableNightly } from "../runtime-browser.mjs";
import { ime } from "./ime.mjs";
import { leoHistory } from "./leo.mjs";
import { horizontalTabs, verticalRestore, withTabSetupRetry } from "./tabs.mjs";

const probes = {
  ...panelProbes,
  ...metricsProbes,
  "editcontext-ime": { journey: ime },
  "leo-clear-all": { journey: leoHistory },
  "vertical-group-restore": { journey: verticalRestore, fixture: "tabs", restoreTabs: true },
  "horizontal-tab-layout": { journey: horizontalTabs, fixture: "tabs" },
};
const { values } = parseArgs({ options: {
  "state-file": { type: "string" }, metadata: { type: "string" }, output: { type: "string" },
} });
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const snapshot = buildQueueSnapshot(await json(values["state-file"]));
const release = snapshotRelease(snapshot);
const asset = await json(values.metadata);
const executable = resolve(process.env.RUNNER_TEMP, "nightly/package/opt/brave.com/brave-nightly/brave-browser-nightly");
if (process.env.GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker"
  || process.env.RUNNER_ENVIRONMENT !== "github-hosted" || process.platform !== "linux" || process.arch !== "x64"
  || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || asset.executable !== executable
  || await realpath(executable) !== executable || asset.sha256 !== snapshot.runtime_report?.sha256
  || Object.entries(release).some(([key, value]) => asset[key] !== value)) {
  throw new Error("Expected a credential-free hosted runner and the exact published Linux package.");
}
const results = [];
const versions = new Set();
const options = {
  executable, version: release.version,
  expectedChromium: snapshot.runtime_report.chromium_version,
  onChromium: (value) => versions.add(value),
};
for (const spec of nativeDesktopPlan(snapshot.prs)) {
  let status = "inconclusive";
  try {
    const { journey, fixture, restoreTabs } = probes[spec.id];
    // Headed native Views on a private hosted Xvfb display only.
    if (fixture === "tabs" && (!process.env.DISPLAY || process.env.TRACKER_TAB_XVFB !== "1")) {
      throw new Error("Private display required.");
    }
    const launch = (markMeasured) => withDisposableNightly(
      { ...options, fixture, restoreTabs, captchaMetrics: spec.id === "private-metrics", headless: fixture !== "tabs" },
      (context) => journey(context, markMeasured),
    );
    status = journey === horizontalTabs ? await withTabSetupRetry(launch) : await launch();
  } catch (error) {
    // Do not disclose database rows, profile paths or browser logs.
    console.warn("Unable to complete isolated check", spec.id, error?.name === "TimeoutError" ? "timeout" : "unavailable");
  }
  results.push({ id: spec.id, status, binding: desktopBinding(spec) });
  console.log(spec.id, status);
}
if (results.length && (versions.size !== 1 || !versions.has(snapshot.runtime_report.chromium_version))) {
  throw new Error("Unexpected Chromium version.");
}
const raw = {
  schema: 1, batch_id: snapshot.batch_id, version: release.version, tag_sha: release.tag_sha, browser_sha: release.browser_sha,
  sha256: asset.sha256, chromium_version: snapshot.runtime_report.chromium_version,
  platform: "Linux", arch: "x64", profile: "fresh-en-US", checked_at: new Date().toISOString(),
  run_id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, results,
};
if (!readNativeDesktopReport(raw, snapshot)) throw new Error("Invalid desktop report.");
await writeFile(values.output, JSON.stringify(raw, null, 2) + "\n", { flag: "wx" });
