import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function runNode(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        BRAVE_SCAN_GITHUB_TOKEN: "",
        GITHUB_TOKEN: "",
        GITHUB_ACTIONS: "",
        GITHUB_OUTPUT: "",
        GITHUB_STEP_SUMMARY: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("Scheduled scan CLI", () => {
  test("runs the scheduled scanner CLI without network in fixture mode", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nightly-scan-"));
    const stateFile = join(directory, "state.json");
    const outputFile = join(directory, "latest.json");

    const result = await runNode([
      "scripts/run-scheduled-scan.mjs",
      "--use-fixtures",
      "--state-file", stateFile,
      "--output-file", outputFile,
    ]);
    const state = JSON.parse(await readFile(stateFile, "utf8"));

    // A fixture run still produces a usable demo artifact, but fabricated
    // records must never read as a trustworthy checkpoint (audit finding 08).
    expect(result.code).toBe(2);
    expect(state.schema_version).toBe(1);
    expect(state.last_run.checkpoint_safe).toBe(false);
    expect(state.last_run.checkpoint_blocked_reasons).toContain("Fixture data is not a real scan.");
  });

  test("scheduled scanner refuses a fixture run that would fall back to production paths", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nightly-scan-guard-"));

    const missingBoth = await runNode(["scripts/run-scheduled-scan.mjs", "--use-fixtures"]);
    expect(missingBoth.code).not.toBe(0);
    expect(missingBoth.stderr).toContain("requires explicit --state-file and --output-file");

    const missingOutput = await runNode([
      "scripts/run-scheduled-scan.mjs",
      "--use-fixtures",
      "--state-file", join(directory, "state.json"),
    ]);
    expect(missingOutput.code).not.toBe(0);
    expect(missingOutput.stderr).toContain("requires explicit --state-file and --output-file");
  });

  test("scheduled scanner refuses to relabel an unsupported state schema", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nightly-scan-schema-"));
    const stateFile = join(directory, "state.json");
    await writeFile(stateFile, JSON.stringify({ schema_version: 99, records: [] }), "utf8");

    const result = await runNode([
      "scripts/run-scheduled-scan.mjs",
      "--use-fixtures",
      "--state-file", stateFile,
      "--output-file", join(directory, "latest.json"),
    ]);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("Unsupported scheduled scan state schema");
  });

  test("scheduled scanner preserves a corrupt state file and fails closed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nightly-scan-corrupt-"));
    const stateFile = join(directory, "state.json");
    const outputFile = join(directory, "latest.json");
    const corruptBytes = '{"schema_version":1,"records":';
    await writeFile(stateFile, corruptBytes, "utf8");

    const result = await runNode([
      "scripts/run-scheduled-scan.mjs",
      "--use-fixtures",
      "--state-file", stateFile,
      "--output-file", outputFile,
    ]);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("refusing to overwrite it");
    expect(await readFile(stateFile, "utf8")).toBe(corruptBytes);
    await expect(readFile(outputFile, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  test.each([
    ["null", "null", "must be a JSON object"],
    ["malformed records", JSON.stringify({
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      records: "lost",
      pending_enrichment_pr_numbers: [],
      scan_history: [],
      last_run: null,
    }), "records are missing or malformed"],
    ["unsafe integer PR ID", '{"schema_version":1,"owner":"brave","repo":"brave-core","last_attempted_scan_at":null,"last_successful_scan_at":null,"records":[{"pr_number":9007199254740993}],"pending_enrichment_pr_numbers":[],"scan_history":[],"last_run":null}', "records are missing or malformed"],
  ])("scheduled scanner refuses present but unsafe %s state", async (_label, bytes, expectedError) => {
    const directory = await mkdtemp(join(tmpdir(), "nightly-scan-unsafe-"));
    const stateFile = join(directory, "state.json");
    await writeFile(stateFile, bytes, "utf8");

    const result = await runNode([
      "scripts/run-scheduled-scan.mjs",
      "--use-fixtures",
      "--state-file", stateFile,
      "--output-file", join(directory, "latest.json"),
    ]);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(expectedError);
    expect(await readFile(stateFile, "utf8")).toBe(bytes);
  });
});
