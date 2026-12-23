import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const scanRoots = [
  ".github/workflows",
  "index.html",
  "vite.config.js",
  "src",
  "scripts",
];

const skippedDirectories = new Set([
  "node_modules",
  "dist",
  "coverage",
  ".git",
]);
const skippedFiles = new Set([
  "scripts/security-check.mjs",
]);

const forbiddenPatterns = [
  {
    name: "dangerouslySetInnerHTML",
    pattern: /\bdangerouslySetInnerHTML\b/,
  },
  {
    name: "direct HTML writes",
    pattern: /\.(?:innerHTML|outerHTML)\s*=/,
  },
  {
    name: "document.write",
    pattern: /\bdocument\.write\s*\(/,
  },
  {
    name: "eval",
    pattern: /\beval\s*\(/,
  },
  {
    name: "new Function",
    pattern: /\bnew\s+Function\s*\(/,
  },
  {
    name: "persisted GitHub token",
    pattern: /storageSetJSON\s*\([^,\n]+,\s*[^)\n]*githubToken/,
  },
  {
    name: "external Google font origin",
    pattern: /https:\/\/fonts\.(?:googleapis|gstatic)\.com/,
  },
];

async function collectFiles(path) {
  const fullPath = join(root, path);
  const entries = await readdir(fullPath, { withFileTypes: true }).catch(async (error) => {
    if (error?.code === "ENOTDIR") return null;
    throw error;
  });

  if (entries === null) return [fullPath];

  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name)) continue;
      files.push(...await collectFiles(join(path, entry.name)));
    } else if (/\.(?:html|js|jsx|mjs|json|yml|yaml)$/.test(entry.name)) {
      files.push(join(fullPath, entry.name));
    }
  }
  return files;
}

// The build injects PROD_CSP by exact string replacement of DEV_CSP inside
// index.html. If the two drift apart, production silently ships the dev policy
// (websocket origins, script-src 'unsafe-inline'), so enforce sync here.
async function collectCspFindings() {
  const indexHtml = await readFile(join(root, "index.html"), "utf8");
  const viteConfig = await readFile(join(root, "vite.config.js"), "utf8");

  const metaMatch = /http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]*)"/.exec(indexHtml);
  const devMatch = /const DEV_CSP = "([^"]*)";/.exec(viteConfig);
  const prodMatch = /const PROD_CSP = "([^"]*)";/.exec(viteConfig);

  const cspFindings = [];
  if (!metaMatch) cspFindings.push("index.html is missing a Content-Security-Policy meta tag.");
  if (!devMatch) cspFindings.push("vite.config.js is missing the DEV_CSP constant.");
  if (!prodMatch) cspFindings.push("vite.config.js is missing the PROD_CSP constant.");

  if (metaMatch && devMatch && metaMatch[1] !== devMatch[1]) {
    cspFindings.push("index.html CSP does not exactly match DEV_CSP in vite.config.js; the production build would silently keep the dev policy.");
  }

  if (prodMatch) {
    const prodCsp = prodMatch[1];
    if (prodCsp.includes("ws://")) {
      cspFindings.push("PROD_CSP must not allow websocket origins.");
    }
    if (prodCsp.includes("fonts.googleapis.com") || prodCsp.includes("fonts.gstatic.com")) {
      cspFindings.push("PROD_CSP must not allow Google Fonts origins.");
    }
    if (!prodCsp.includes("font-src 'self';")) {
      cspFindings.push("PROD_CSP font-src must stay restricted to 'self'.");
    }
    const data = "https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/";
    const allowed = ["queue-snapshot", "verification-history", "native-evidence", "platforms/macOS", "platforms/Windows"]
      .map((name) => data + name + ".json").join(" ");
    if (!prodCsp.includes("connect-src 'self' https://api.github.com " + allowed + ";")) {
      cspFindings.push("PROD_CSP connect-src must stay restricted to this app, GitHub API and the exact public report paths.");
    }
    if (/script-src[^;]*'unsafe-inline'/.test(prodCsp)) {
      cspFindings.push("PROD_CSP script-src must not include 'unsafe-inline'.");
    }
    if (prodCsp.includes("unsafe-eval")) {
      cspFindings.push("PROD_CSP must not include 'unsafe-eval'.");
    }
  }

  return cspFindings;
}

async function collectReleaseFindings() {
  const [ci, deploy, monitor, playwright] = await Promise.all([
    ".github/workflows/ci.yml", ".github/workflows/deploy-pages.yml",
    ".github/workflows/monitor.yml", "playwright.config.js",
  ].map((path) => readFile(join(root, path), "utf8")));
  const findings = [];
  const [build, rest = ""] = deploy.split(/^ {2}deploy:$/m);
  const [release, smoke = ""] = rest.split(/^ {2}smoke:$/m);

  if (/^ {2}push:/m.test(ci) || !/^ {2}pull_request:/m.test(ci) || !/^ {2}workflow_call:/m.test(ci)
    || !build.includes("uses: ./.github/workflows/ci.yml") || !build.includes("github.ref == 'refs/heads/main'")) {
    findings.push("Run CI once on PRs and reuse it for main-only releases.");
  }
  const stages = ci.split(/^ {6}- name:/m);
  const required = [
    "run: npm run check", "manifest=$(node scripts/smoke-pages.mjs --manifest)",
    'PLAYWRIGHT_DIST: "1"\n        run: npm run test:e2e', 'test "$tested" = "$MANIFEST"',
    "uses: actions/upload-pages-artifact@",
  ].map((step) => stages.findIndex((stage) => stage.includes(step)));
  if (required.some((index, i) => index <= (required[i - 1] ?? 0))
    || required.slice(0, -1).some((index) => /^\s*if:/m.test(stages[index]))
    || !stages[required.at(-1)]?.includes("path: dist")
    || /continue-on-error:|if: always\(\)|npm run build/.test(ci)
    || !playwright.includes("process.env.PLAYWRIGHT_DIST") || !playwright.includes("npm run preview")
    || !/^ {2}compatibility:\n {4}needs: build$/m.test(build)
    || !build.includes("ref: scan-data")
    || !build.includes("run: node scripts/check-compatibility.mjs .scheduled-scan-worktree/data/queue-snapshot.json")
    || /continue-on-error:|if: always\(\)/.test(build)
    || !/^ {4}needs: \[build, compatibility\]$/m.test(release) || !release.includes("uses: actions/deploy-pages@")) {
    findings.push("Only deploy the production artifact that passed the full check and browser tests.");
  }
  if (/: write\b|secrets\./.test([ci, build, smoke, monitor].join("\n"))
    || !smoke.includes("needs: [build, deploy]") || !smoke.includes("run: node scripts/smoke-pages.mjs")
    || !/^ {2}schedule:$/m.test(monitor) || !monitor.includes("run: node scripts/monitor-feed.mjs")) {
    findings.push("Keep CI, the live Pages smoke test, and independent daily feed monitoring read-only.");
  }
  return findings;
}

async function collectWorkflowFindings() {
  const scheduled = await readFile(join(root, ".github/workflows/scheduled-scan.yml"), "utf8");
  const scheduledRunner = await readFile(join(root, "scripts/run-scheduled-scan.mjs"), "utf8");
  const findings = [];
  const workflowFiles = await collectFiles(".github/workflows");
  for (const workflowFile of workflowFiles) {
    const source = await readFile(workflowFile, "utf8");
    for (const [index, line] of source.split("\n").entries()) {
      const match = /^\s*uses:\s*([^\s#]+)\s*(?:#.*)?$/.exec(line);
      if (!match || match[1].startsWith("./")) continue;
      if (!/@[0-9a-f]{40}$/i.test(match[1])) {
        findings.push(`${relative(root, workflowFile)}:${index + 1} must pin ${match[1]} to a full commit SHA.`);
      }
    }
  }
  const scanJob = scheduled.split(/^ {2}commit-state:/m)[0];
  const [commitJob, health = ""] = (scheduled.split(/^ {2}commit-state:/m)[1] || "").split(/^ {2}runtime-health:/m);
  const steps = scanJob.split(/^ {6}- name:/m);
  const order = ["npm run verify:build", "node scripts/get-nightly.mjs", "node scripts/verify-runtime.mjs", "npm run snapshot"]
    .map((needle) => steps.findIndex((step) => step.includes(needle)));
  if (order.some((index, i) => index <= (order[i - 1] ?? 0))
    || !steps[order[2]]?.includes("if: steps.package.outcome == 'success'")
    || /github\.token|GITHUB_TOKEN|secrets\./i.test(steps[order[2]])
    || !/^ {4}if: github\.ref == 'refs\/heads\/main'$/m.test(commitJob)
    || !health.includes("needs.scan.outputs.runtime") || !health.includes("exit 1")
    || /: write\b|continue-on-error/.test(health)) {
    findings.push("Keep the runtime check credential-free, alert independently and publish only from main.");
  }

  const portable = steps.findIndex((step) => step.includes("bash scripts/portable/run.sh"));
  const source = steps.findIndex((step) => step.includes("node scripts/upstream-tests.mjs"));
  const runner = await readFile(join(root, "scripts/portable/run.sh"), "utf8");
  if (!(order[0] < source && source < portable && portable < order[2])
    || /github\.token|GITHUB_TOKEN|secrets\./i.test(steps[portable])
    || !steps[portable].includes("node scripts/portable/prepare.mjs")
    || !steps[portable].includes("node scripts/attach-portable.mjs")
    || !health.includes("needs.scan.outputs.components") || !health.includes("needs.scan.outputs.upstream")
    || !["unshare --net --mount --pid", "os.chroot(", "os.setuid(uid)", "setpriv --no-new-privs",
      "remount,bind,ro,nosuid,nodev", "env -i"].every((control) => runner.includes(control))) {
    findings.push("Keep the pinned component runner isolated, credential-free and independently monitored.");
  }

  const plan = steps.findIndex((step) => step.includes("node scripts/plan-tests.mjs"));
  const apk = steps.findIndex((step) => step.includes("node scripts/android/get.mjs"));
  const device = steps.findIndex((step) => step.includes("bash scripts/android/run.sh"));
  if (!(source < plan && plan < apk && apk < device && device < order[2])
    || !steps[apk].includes("steps.plan.outputs.android == 'true'")
    || !steps[device].includes("if: steps.apk.outcome == 'success'")
    || /github\.token|GITHUB_TOKEN|secrets\./i.test(steps[device])
    || !steps[order[2]].includes("xvfb-run -a env TRACKER_TAB_XVFB=1")
    || !health.includes("github.ref == 'refs/heads/main'")) {
    findings.push("Generate tests before acquisition, isolate the emulator and keep main health checks mandatory.");
  }
  if (!/^permissions:\n {2}contents: read$/m.test(scheduled)) {
    findings.push("scheduled-scan.yml must default to read-only contents permission.");
  }
  if (/contents: write/.test(scanJob)) {
    findings.push("scheduled-scan.yml must not expose contents: write to the API scan job.");
  }
  if (!/^ {4}permissions:\n {6}contents: write$/m.test(commitJob)) {
    findings.push("scheduled-scan.yml must isolate contents: write in the commit-state job.");
  }
  if (!/^ {4}needs: scan$/m.test(commitJob)) {
    findings.push("scheduled-scan.yml commit-state must depend on a successful scan job.");
  }
  if (!/- name: Upload scheduled scan artifact\n {8}if: always\(\)/m.test(scanJob)) {
    findings.push("scheduled-scan.yml must preserve diagnostics from failed or blocked scans.");
  }
  if (!/process\.exitCode\s*=\s*scheduledScanExitCode\(artifact\)/.test(scheduledRunner)) {
    findings.push("run-scheduled-scan.mjs must return a non-zero status for a blocked checkpoint.");
  }
  if (!/ref: scan-data/.test(scanJob) || !/ref: scan-data/.test(commitJob)
    || !/git push origin HEAD:scan-data/.test(commitJob)) {
    findings.push("Read and write the personal scan-data branch only.");
  }
  if (/secrets\./.test(scheduled)) {
    findings.push("Use the read-only GitHub Actions token for public PR collection.");
  }

  return findings;
}

const files = (await Promise.all(scanRoots.map((path) => collectFiles(path)))).flat();
const findings = [
  ...await collectCspFindings(),
  ...await collectWorkflowFindings(),
  ...await collectReleaseFindings(),
];

for (const file of files) {
  const relativePath = relative(root, file);
  if (skippedFiles.has(relativePath)) continue;
  const content = await readFile(file, "utf8");
  for (const check of forbiddenPatterns) {
    const match = check.pattern.exec(content);
    if (!match) continue;

    const line = content.slice(0, match.index).split("\n").length;
    findings.push(`${relativePath}:${line} matched ${check.name}`);
  }
}

if (findings.length) {
  console.error("Security static check failed:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exitCode = 1;
} else {
  console.log(`Security static check passed for ${files.length} files.`);
}
