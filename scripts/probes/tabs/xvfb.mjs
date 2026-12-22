import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

async function xdotool(...args) {
  try {
    const result = await run("/usr/bin/xdotool", args, {
      env: { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY },
      timeout: 3000, maxBuffer: 4096,
    });
    return result.stdout.trim();
  } catch {
    console.warn("Xvfb test failed at xdotool", args[0]);
    throw new Error("Cannot confirm the test browser on Xvfb.");
  }
}

// Native shortcuts bypass web content. Restrict them to the private display
// created by xvfb-run on a GitHub-hosted runner, never a desktop session.
export async function assertProbeDisplay(page, title) {
  const { DISPLAY, GITHUB_ACTIONS, RUNNER_ENVIRONMENT, TRACKER_TAB_XVFB } = process.env;
  if (process.platform !== "linux" || GITHUB_ACTIONS !== "true"
    || RUNNER_ENVIRONMENT !== "github-hosted" || TRACKER_TAB_XVFB !== "1"
    || !/^:\d+$/.test(DISPLAY) || !/^[a-zA-Z0-9-]{8,70}$/.test(title)) {
    throw new Error("Private runner display required.");
  }
  const server = (await readFile("/tmp/.X" + DISPLAY.slice(1) + "-lock", "utf8")).trim();
  if (!/^[1-9]\d*$/.test(server)
    || (await readFile("/proc/" + server + "/comm", "utf8")).trim() !== "Xvfb"
    || !(await readFile("/proc/" + server + "/cmdline", "utf8")).split("\0").includes(DISPLAY)) {
    throw new Error("The test display is not Xvfb.");
  }
  const cdp = await page.context().browser().newBrowserCDPSession();
  let pid;
  try {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    pid = processInfo.find((p) => p.type === "browser")?.id;
  } finally {
    await cdp.detach();
  }
  if (!pid || await page.title() !== title) throw new Error("Unexpected test target.");
  const id = await xdotool("search", "--onlyvisible", "--name", "^" + title + "( |$)");
  if (!/^[1-9]\d*$/.test(id) || await xdotool("getwindowpid", id) !== String(pid)) {
    throw new Error("The test browser must own one matching visible window.");
  }
  if (await xdotool("getwindowfocus").catch(() => "") !== id) await xdotool("windowfocus", "--sync", id);
  if (await xdotool("getwindowfocus") !== id || await page.title() !== title
    || !await page.evaluate(() => document.visibilityState === "visible")) {
    throw new Error("The test window did not receive focus.");
  }
}

export async function sendProbeKeys(page, title, ...keys) {
  if (!keys.length || !keys.every((key) => /^[A-Za-z0-9_+]+$/.test(key))) throw new Error("Invalid key.");
  await assertProbeDisplay(page, title);
  await xdotool("key", "--delay", "75", ...keys);
}

export async function cycleTwice(page, title, checkFirst, checkSecond) {
  await assertProbeDisplay(page, title);
  try {
    await xdotool("keydown", "Control_L", "key", "Tab");
    await checkFirst();
    await xdotool("key", "Tab");
    await checkSecond();
  } finally {
    await xdotool("keyup", "Control_L");
  }
}
