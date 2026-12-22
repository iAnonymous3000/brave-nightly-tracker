import { probeRecap, probeRecapLayout } from "../../scripts/probes/recap.mjs";

// Exercise the decision boundaries without launching Brave in the unit suite.
function browser(enabled) {
  const hide = { isVisible: vi.fn().mockResolvedValue(false), click: vi.fn() };
  const launch = { click: vi.fn() };
  const items = {
    count: vi.fn().mockResolvedValue(enabled ? 2 : 1),
    filter: ({ hasText }) => hasText.test("Hide stats card") ? hide : launch,
  };
  const menu = { locator: (name) => name === "leo-menu-item" ? items : { click: vi.fn() } };
  const marker = { waitFor: vi.fn() };
  const stats = { hover: vi.fn(), locator: () => marker };
  const heading = { waitFor: vi.fn() };
  const page = {
    setDefaultTimeout: vi.fn(), goto: vi.fn(), close: vi.fn().mockResolvedValue(),
    evaluate: vi.fn().mockResolvedValue(enabled), url: () => "chrome://newtab/",
    waitForURL: vi.fn(), setViewportSize: vi.fn(),
    locator: (name) => ({
      filter: () => ({ "leo-buttonmenu": menu, ".ads-blocked": stats, ".recap-card .slide h2": heading })[name],
    }),
    waitForFunction: (check) => {
      if (!check()) throw new Error("condition not satisfied");
    },
  };
  return { newPage: async () => page, page, hide, launch, items, marker, heading };
}

test("disabled Recap requires a healthy, opened menu with just the Hide action", async () => {
  const context = browser(false);
  expect((await probeRecap(context)).state).toBe("absent");
  expect(context.hide.click).toHaveBeenCalledWith({ trial: true });
  expect(context.launch.click).not.toHaveBeenCalled();
  context.marker.waitFor.mockRejectedValueOnce(new Error("Stats did not load"));
  expect((await probeRecap(context)).state).toBe("inconclusive");
  context.hide.click.mockRejectedValueOnce(new Error("Menu not open"));
  expect((await probeRecap(context)).state).toBe("inconclusive");
  context.items.count.mockResolvedValue(2);
  expect((await probeRecap(context)).state).toBe("inconclusive");
  expect(context.page.close).toHaveBeenCalledTimes(4);
});

test("the Stats link must be clicked and its destination must render", async () => {
  const context = browser(true);
  context.launch.click.mockRejectedValueOnce(new Error("Missing link"));
  expect((await probeRecap(context)).state).toBe("inconclusive");
  context.heading.waitFor.mockRejectedValueOnce(new Error("Blank page"));
  expect((await probeRecap(context)).state).toBe("inconclusive");
  expect((await probeRecap(context)).state).toBe("present");
  expect(context.page.waitForURL).toHaveBeenCalledWith("chrome://recap/", expect.anything());
  expect(context.page.goto.mock.calls.every(([url]) => url === "chrome://newtab/")).toBe(true);
});

test("only an unregistered page plus a disabled gate confirms an unavailable layout", async () => {
  for (const [enabled, reason, expected] of [
    [false, "ERR_INVALID_URL", "absent"],
    [false, "ERR_TIMED_OUT", "inconclusive"],
    [true, "ERR_INVALID_URL", "inconclusive"],
  ]) {
    const context = browser(enabled);
    context.page.goto.mockResolvedValueOnce().mockRejectedValueOnce(new Error("net::" + reason + " at chrome://recap/"));
    expect((await probeRecapLayout(context)).state).toBe(expected);
  }
});

test("short desktop layout must retain the wide ratio and fit between the padded bounds", async () => {
  const context = browser(true);
  const rect = { left: 331.2, top: 32, width: 537.59, height: 336, right: 868.79, bottom: 368 };
  const card = { getAnimations: () => [], getBoundingClientRect: () => rect };
  vi.stubGlobal("document", { querySelector: () => card, documentElement: { clientWidth: 1200, clientHeight: 400 } });
  vi.stubGlobal("getComputedStyle", () => ({
    zoom: "0.672", paddingLeft: "32px", paddingRight: "32px", paddingTop: "32px", paddingBottom: "32px",
  }));
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    expect((await probeRecapLayout(context)).state).toBe("present");
    expect(context.page.setViewportSize).toHaveBeenCalledWith({ width: 1200, height: 400 });
    rect.width = 189;
    expect((await probeRecapLayout(context)).state).toBe("inconclusive");
    Object.assign(rect, { width: 537.59, top: 45, bottom: 381 });
    expect((await probeRecapLayout(context)).state).toBe("inconclusive");
  } finally {
    vi.unstubAllGlobals();
  }
});
