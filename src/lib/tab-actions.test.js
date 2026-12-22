// @vitest-environment node
import { probeSharedDuplicate, probeTabReset } from "../../scripts/probes/tab-actions.mjs";
import { assertProbeDisplay, sendProbeKeys } from "../../scripts/probes/tabs/xvfb.mjs";

vi.mock("../../scripts/probes/tabs/xvfb.mjs", async (load) => ({
  ...await load(), sendProbeKeys: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test("native key delivery refuses anything outside the dedicated CI display", async () => {
  vi.stubEnv("TRACKER_TAB_XVFB", "0");
  await expect(assertProbeDisplay(null, "NightlyTrackerTest")).rejects.toThrow("Private runner display");
});

const home = "https://nightly-tracker.invalid/pin";
const restored = { currentIndex: 0, entries: [{ url: home }] };
function browser({ after = restored, activeTabId = 11 } = {}) {
  const live = { id: 11, index: 0, windowId: 1, pinned: true, active: true };
  const copy = { id: 12, index: 1, windowId: 1, pinned: true, active: true };
  const mirrored = [{ ...live, windowId: 2, id: 21, active: false }, { ...copy, windowId: 2, id: 22, active: false }];
  let enabled = false;
  const query = vi.fn().mockResolvedValueOnce([live]);
  const update = vi.fn().mockResolvedValueOnce(live);
  const chrome = {
    runtime: { getManifest: () => ({ name: "Nightly Tracker disposable tab test" }) },
    tabs: { query, update, duplicate: async () => copy, remove: vi.fn() },
    windows: { create: async () => ({ id: 2 }), remove: vi.fn() },
  };
  vi.stubGlobal("chrome", chrome);
  const evaluate = async (fn, arg) => fn(arg);
  const worker = { evaluate, url: () => "chrome-extension://" + "a".repeat(32) + "/tab-test.js" };
  const page = {
    goto: vi.fn(), bringToFront: vi.fn(), url: () => home, close: async () => {},
    title: async () => "NightlyTrackerPinnedTabHome", waitForURL: vi.fn(),
    getByRole: () => ({ click: vi.fn() }),
  };
  const toggle = {
    evaluate: async (fn) => fn({ checked: enabled }), waitFor: vi.fn(),
    click: async () => { enabled = !enabled; },
  };
  const tabs = { locator: () => toggle, evaluate: async () => true };
  const settings = { ...page, locator: () => tabs };
  const cdp = { send: vi.fn().mockResolvedValueOnce({
    currentIndex: 1, entries: [{ url: home }, { url: "https://nightly-tracker.invalid/away" }],
  }).mockResolvedValueOnce(after) };
  const context = {
    newPage: vi.fn().mockResolvedValueOnce(settings).mockResolvedValueOnce(page),
    serviceWorkers: () => [worker], route: vi.fn(), unroute: async () => {},
    newCDPSession: async () => cdp, waitForEvent: async () => page,
  };
  return {
    context, tabs, toggle,
    reset() {
      query.mockResolvedValueOnce([{ ...live, active: false }, { id: 33, windowId: 1, pinned: false, active: true }]);
    },
    share() {
      query.mockResolvedValueOnce([live, copy, ...mirrored]).mockResolvedValueOnce([
        { ...mirrored[0], id: activeTabId, active: true }, mirrored[1], copy, { ...live, id: 98, active: false },
      ]).mockRejectedValue(new Error("No transfer"));
    },
    local() {
      query.mockResolvedValue([live, copy, { id: 91, windowId: 2, active: true, pinned: false, status: "complete" }]);
    },
  };
}

test("Ctrl+W must return to the original URL and clear the forward and back history", async () => {
  for (const [after, expected] of [
    [restored, "present"],
    [{ currentIndex: 0, entries: [{ url: home }, { url: "https://nightly-tracker.invalid/away" }] }, "inconclusive"],
    [{ currentIndex: 0, entries: [{ url: "about:blank" }] }, "inconclusive"],
  ]) {
    const runner = browser({ after });
    runner.reset();
    expect((await probeTabReset(runner.context)).state).toBe(expected);
  }
  expect(sendProbeKeys).toHaveBeenCalledWith(expect.anything(), "NightlyTrackerPinnedTabAway", "ctrl+w");
});

test("the active shared pin must be the original live tab, not its placeholder", async () => {
  for (const [activeTabId, expected] of [[11, "present"], [21, "inconclusive"]]) {
    const runner = browser({ activeTabId });
    runner.share();
    expect((await probeSharedDuplicate(runner.context)).state).toBe(expected);
  }
});

test("absence requires a disabled feature, working Settings and two genuinely window-local pins", async () => {
  const runner = browser();
  runner.tabs.evaluate = async () => false;
  runner.toggle.count = async () => 0;
  runner.local();
  expect((await probeSharedDuplicate(runner.context)).state).toBe("absent");
  const stillShared = browser();
  stillShared.tabs.evaluate = async () => false;
  stillShared.toggle.count = async () => 0;
  stillShared.share();
  expect((await probeSharedDuplicate(stillShared.context)).state).toBe("inconclusive");
  const broken = browser();
  broken.toggle.waitFor.mockRejectedValueOnce(new Error("Missing Settings"));
  expect((await probeSharedDuplicate(broken.context)).state).toBe("inconclusive");
});
