import { probeNewsNavigation, probeReadingList, probeWayback } from "../../scripts/probes/content-ui.mjs";

// Model observations only. The runner verifies the actual selectors and layout
// against the release binary with isolated profiles.
function browser() {
  const loc = {
    locator: () => loc, filter: () => loc, waitFor: vi.fn(), count: async () => 0,
    click: vi.fn(), inputValue: vi.fn().mockResolvedValue("Default (Enabled)"),
    allInnerTexts: vi.fn(), evaluate: vi.fn(),
    getAttribute: async () => "Automatically load saved versions from Wayback Machine on missing pages",
    innerText: vi.fn().mockResolvedValue("Brave sends the page URL to the Internet Archive."),
  };
  let current;
  const page = {
    setDefaultTimeout: vi.fn(), setViewportSize: vi.fn(), locator: loc.locator,
    goto: vi.fn(async (url) => { current = url; }), url: () => current, close: vi.fn(async () => {}),
  };
  return { newPage: async () => page, loc, page };
}

test.each([
  [["Following"], ["Channels", "Publishers"], "present"],
  [["For You", "Following"], ["Channels", "Publishers"], "inconclusive"],
  [["Following"], [], "inconclusive"],
])("requires the complete News menu and the exact feed list", async (feeds, sections, state) => {
  const context = browser();
  context.loc.allInnerTexts.mockResolvedValueOnce(sections).mockResolvedValueOnce(feeds);
  expect((await probeNewsNavigation(context)).state).toBe(state);
  expect(context.loc.click.mock.calls).toEqual([[], [{ trial: true }]]);
  expect(context.page.close).toHaveBeenCalledOnce();
});

test.each([
  ["Disabled", "ERR_INVALID_URL", "absent"],
  ["Enabled", "ERR_INVALID_URL", "inconclusive"],
  ["Disabled", "ERR_TIMED_OUT", "inconclusive"],
])("a News navigation failure alone cannot prove a disabled sidebar", async (flag, error, state) => {
  const context = browser();
  context.loc.inputValue.mockResolvedValue(flag);
  context.page.goto.mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error("net::" + error + " at chrome-untrusted://news/"));
  expect((await probeNewsNavigation(context)).state).toBe(state);
  expect(context.loc.click).not.toHaveBeenCalled();
});

test("Wayback requires a visible disclosure and inspects the opt-in without enabling it", async () => {
  const context = browser();
  context.loc.evaluate.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await probeWayback(context)).toMatchObject({ state: "present", enabled: false });
  context.loc.evaluate.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  context.loc.innerText.mockResolvedValueOnce("Automatically look up snapshots.");
  expect((await probeWayback(context)).state).toBe("inconclusive");
  context.loc.evaluate.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
  expect((await probeWayback(context)).state).toBe("inconclusive");
  context.loc.evaluate.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await probeWayback(context)).state).toBe("absent");
  context.loc.evaluate.mockResolvedValueOnce(null);
  expect((await probeWayback(context)).state).toBe("inconclusive");
  expect(context.loc.click).not.toHaveBeenCalled();
  expect(context.page.goto.mock.calls.every(([url]) => url === "chrome://settings/braveContent")).toBe(true);
});

test("Reading List checks the physical button margins and centering as well as computed padding", async () => {
  const context = browser();
  const box = { padding: Array(4).fill("8px"), spacing: "8px", top: 8, bottom: 8, center: 0 };
  context.loc.evaluate.mockResolvedValue(box);
  expect((await probeReadingList(context)).state).toBe("present");
  for (const change of [{ top: 1 }, { bottom: 0 }, { center: 50 }, { padding: ["8px", "0px", "8px", "8px"] }]) {
    context.loc.evaluate.mockResolvedValue({ ...box, ...change });
    expect((await probeReadingList(context)).state).toBe("inconclusive");
  }
  expect(context.loc.click).not.toHaveBeenCalled();
  expect(context.page.close).toHaveBeenCalledTimes(5);
});
