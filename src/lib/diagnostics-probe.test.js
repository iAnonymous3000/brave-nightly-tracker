import {
  probeCampaignOrderColumns, probeConversionEvents, probeConversionPatterns, probeExtractedOrders,
} from "../../scripts/probes/diagnostics.mjs";

// Verify that a failed page, a renamed column or an unavailable gate never
// gets counted as a confirmed result. No ads, URLs or order rows are needed.
function browser(verbose) {
  const patterns = ["Campaign ID", "Ad Type", "Checkout URL Pattern", "Thank You URL Pattern"];
  const orders = ["Tab ID", "URL", "Campaign ID", "Order ID", "Order Value", "Order Currency"];
  const tables = {
    "Active conversion URL patterns (0)": patterns,
    "Extracted orders (0)": orders,
    "Conversion events (0)": ["Placement ID", "Time"],
  };
  const dates = [0, 1].map(() => {
    let value = "";
    return { waitFor: vi.fn(), fill: (date) => { value = date; }, inputValue: () => value };
  });
  let preset = "day";
  const select = {
    inputValue: () => preset,
    selectOption: (option) => { preset = option; },
    locator: () => ({ innerText: () => "Last 24 hours" }),
  };
  const clear = vi.fn(() => { preset = "day"; });
  const rows = vi.fn().mockReturnValue(0);
  const visible = { isVisible: () => true };
  const sections = {
    count: () => verbose ? 3 : 1,
    filter: ({ has }) => ({
      getByText: () => visible,
      getByRole: () => ({ click: clear }),
      locator: (selector) => ({
        "table tbody": { waitFor: vi.fn() },
        "tbody tr": { count: rows },
        "thead th:visible": { allInnerTexts: () => tables[has] },
        "p": { filter: () => visible },
        "select": select,
        'input[type="date"]': {
          count: () => preset === "custom" ? 2 : 0,
          first: () => dates[0], last: () => dates[1], nth: (n) => dates[n],
        },
      })[selector],
    }),
  };
  const link = { click: vi.fn() };
  const page = {
    setDefaultTimeout: vi.fn(), close: vi.fn().mockResolvedValue(),
    goto: vi.fn(), url: () => "chrome://ads-internals/", waitForURL: vi.fn(),
    getByRole: (_, { name }) => name,
    locator: (selector) => selector.startsWith("nav") ? { filter: () => link } : sections,
    evaluate: () => verbose,
  };
  return { newPage: async () => page, link, page, patterns, orders, rows, clear, dates };
}

test("the base table must be empty, healthy and show both URL columns", async () => {
  const context = browser(false);
  expect((await probeConversionPatterns(context)).state).toBe("present");
  context.rows.mockReturnValueOnce(1);
  expect((await probeConversionPatterns(context)).state).toBe("inconclusive");
  context.patterns.pop();
  expect((await probeConversionPatterns(context)).state).toBe("inconclusive");
  expect(context.page.close).toHaveBeenCalledTimes(3);
});

test.each([probeConversionEvents, probeExtractedOrders, probeCampaignOrderColumns])(
  "%s needs the explicit gate and a working Conversions tab to confirm absence", async (probe) => {
    const context = browser(false);
    expect((await probe(context)).state).toBe("absent");
    context.link.click.mockRejectedValueOnce(new Error("service not initialized"));
    expect((await probe(context)).state).toBe("inconclusive");
    expect((await probe(browser(undefined))).state).toBe("inconclusive");
  },
);

test("the date controls must both accept values and reset", async () => {
  const context = browser(true);
  expect((await probeConversionEvents(context)).state).toBe("present");
  expect(context.dates.map((input) => input.inputValue())).toEqual(["2025-06-01", "2025-06-02"]);
  context.clear.mockImplementationOnce(() => {});
  expect((await probeConversionEvents(context)).state).toBe("inconclusive");
});

test("the old Matching Campaigns column cannot verify the per-campaign UI", async () => {
  const context = browser(true);
  expect((await probeCampaignOrderColumns(context)).state).toBe("present");
  context.orders[2] = "Matching Campaigns";
  expect((await probeExtractedOrders(context)).state).toBe("present");
  expect((await probeCampaignOrderColumns(context)).state).toBe("inconclusive");
});
