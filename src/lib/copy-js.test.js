// @vitest-environment node
import { probeJsCopy } from "../../scripts/probes/copy-js.mjs";
import { assertProbeDisplay } from "../../scripts/probes/tabs/xvfb.mjs";

vi.mock("node:os", async (load) => ({ ...await load(), platform: () => "linux" }));
vi.mock("../../scripts/probes/tabs/xvfb.mjs", () => ({ assertProbeDisplay: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("GITHUB_ACTIONS", "true");
  vi.stubEnv("RUNNER_ENVIRONMENT", "github-hosted");
  vi.stubEnv("TRACKER_TAB_XVFB", "1");
  vi.stubEnv("GITHUB_REPOSITORY", "iAnonymous3000/brave-nightly-tracker");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function fixture(outcomes = ["unchanged", "clean"]) {
  const pages = [];
  return {
    pages, grantPermissions: vi.fn(), clearPermissions: vi.fn(),
    newPage: vi.fn(async () => {
      let handler, url;
      const page = {
        close: vi.fn(async () => {}), url: () => url,
        waitForTimeout: vi.fn(), bringToFront: vi.fn(),
        getByRole: () => ({ click: vi.fn() }),
        route: vi.fn((_, fn) => { handler = fn; }),
        fulfill: vi.fn(), abort: vi.fn(),
        goto: vi.fn(async (target) => {
          url = target;
          const serve = (dest) => handler({
            request: () => ({ isNavigationRequest: () => true, url: () => dest }),
            fulfill: page.fulfill, abort: page.abort,
          });
          await serve(target + "/other");
          await serve(target);
          await serve(target);
        }),
        evaluate: vi.fn(() => outcomes.shift()),
      };
      pages.push(page);
      return page;
    }),
  };
}

test("copy uses identical synthetic URLs, fixed origins and no live page loads", async () => {
  const context = fixture();
  expect((await probeJsCopy(context)).state).toBe("present");
  expect(context.grantPermissions.mock.calls.map(([, { origin }]) => origin))
    .toEqual(["https://copy-control.invalid", "https://www.youtube.com"]);
  for (const page of context.pages) {
    expect(page.abort).toHaveBeenCalledTimes(2);
    expect(page.fulfill).toHaveBeenCalledTimes(1);
    expect(page.fulfill.mock.calls[0][0].body).not.toMatch(/script|http|clipboard/);
    expect(page.close).toHaveBeenCalledOnce();
    expect(page.evaluate.mock.calls[0][1]).toMatchObject({
      original: "hTtPs://Youtu.Be/B?si=oLb865I64uJlLRJX", clean: "https://youtu.be/B",
    });
  }
  expect(assertProbeDisplay).toHaveBeenCalledTimes(4);
  expect(context.clearPermissions).toHaveBeenCalledOnce();
});

test.each([
  ["clean", "clean"], ["unknown", "clean"], ["unchanged", "unknown"],
])("require both controls when outcomes are %s and %s", async (a, b) => {
  const context = fixture([a, b]);
  expect((await probeJsCopy(context)).state).toBe("inconclusive");
  expect(context.clearPermissions).toHaveBeenCalledOnce();
});

test("successful writes of the original from both origins record a negative observation", async () => {
  const context = fixture(["unchanged", "unchanged"]);
  expect((await probeJsCopy(context)).state).toBe("absent");
  expect(context.clearPermissions).toHaveBeenCalledOnce();
});

test("an unconfirmed display cannot access clipboard permissions", async () => {
  const context = fixture();
  assertProbeDisplay.mockRejectedValueOnce(new Error("No test display"));
  expect((await probeJsCopy(context)).state).toBe("inconclusive");
  expect(context.grantPermissions).not.toHaveBeenCalled();
  expect(context.pages[0].evaluate).not.toHaveBeenCalled();
  expect(context.pages[0].close).toHaveBeenCalledOnce();
});

test.each(["TRACKER_TAB_XVFB", "GITHUB_ACTIONS", "GITHUB_REPOSITORY", "RUNNER_ENVIRONMENT"])(
  "rejects missing runner marker %s", async (marker) => {
    vi.stubEnv(marker, "");
    const context = fixture();
    expect((await probeJsCopy(context)).state).toBe("inconclusive");
    expect(context.newPage).not.toHaveBeenCalled();
    expect(context.grantPermissions).not.toHaveBeenCalled();
  });

test("the page checks the seed before comparing exact clipboard text", async () => {
  const context = fixture();
  await probeJsCopy(context);
  const [observe, args] = context.pages[1].evaluate.mock.calls[0];
  // Only an in-memory stand-in exists in this Node test.
  const clipboard = { writeText: vi.fn(), readText: vi.fn() };
  vi.stubGlobal("navigator", { clipboard });
  vi.stubGlobal("location", { href: args.url });
  vi.stubGlobal("document", { hasFocus: () => true });
  vi.stubGlobal("window", { isSecureContext: true });
  try {
    clipboard.readText.mockResolvedValueOnce(args.clean);
    expect(await observe(args)).toBe("unknown");
    expect(clipboard.writeText.mock.calls).toEqual([[args.title]]);
    for (const [value, result] of [[args.clean, "clean"], [args.original, "unchanged"], [args.clean + "?other", "unknown"]]) {
      clipboard.readText.mockResolvedValueOnce(args.title).mockResolvedValueOnce(value);
      expect(await observe(args)).toBe(result);
      expect(clipboard.writeText).toHaveBeenLastCalledWith(args.original);
    }
    document.hasFocus = () => false;
    clipboard.writeText.mockClear();
    expect(await observe(args)).toBe("unknown");
    expect(clipboard.writeText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
