import { excerpt } from "../lib/tracker-core.js";
import { descriptionOnly, rowSummary } from "./PRRow.jsx";

/**
 * Every fixture goes through excerpt(), because that is the only shape the
 * component ever receives: one line, whitespace collapsed, inline code
 * replaced by spaces. Bodies below are real brave-core PR templates.
 */
const row = (body, title = "[Wallet] Add thing", summary = "Add thing.") =>
  rowSummary({ title, summary, body_excerpt: excerpt(body) });

describe("rowSummary", () => {
  test("keeps a summary that says more than the title", () => {
    expect(row("irrelevant", "Add thing", "Adds a pill that warns when the chain is degraded."))
      .toBe("Adds a pill that warns when the chain is degraded.");
  });

  test("treats a one-word or tag-stripped variation of the title as an echo", () => {
    expect(row("Shows a pill when degraded.", "[gn][plaster] Adding add_configs", "Adding add_configs."))
      .toBe("Shows a pill when degraded.");
    expect(row("Shows a pill when degraded.", "Fix crash on startup", "Fix crash on Android startup."))
      .toBe("Shows a pill when degraded.");
  });

  test("uses the first sentence of the description", () => {
    expect(row("Shows a pill when degraded. Second sentence.")).toBe("Shows a pill when degraded.");
  });

  test("strips an inline Description heading and its separator", () => {
    expect(row("## Description\n\n- Add a reusable wrapper that hides spinners.\n\n## Test plan\n1. x"))
      .toBe("Add a reusable wrapper that hides spinners.");
    expect(row("## Summary\n\nAdds the toggle. Second.\n\n### Testplan\n1. open settings")).toBe("Adds the toggle.");
  });

  test("does not swallow prose before a dash as if it were a heading", () => {
    expect(row("## Summary\n\nUpdates ads-core: bump to the new version.")).toBe("Updates ads-core: bump to the new version.");
    expect(row("## Description\nRe-enable the flag - it was off before.")).toBe("Re-enable the flag - it was off before.");
  });

  test("drops reference lines wherever they sit on the collapsed line", () => {
    expect(row("- Resolves https://github.com/brave/brave-browser/issues/58672")).toBe("");
    expect(row("- Resolves https://github.com/brave/brave-browser/issues/58672\n\nThe menu had two dead items. Removes them."))
      .toBe("The menu had two dead items.");
    expect(row("Fixes #123\n\nShows a pill when degraded.")).toBe("Shows a pill when degraded.");
    expect(row("Resolves - no issue.")).toBe("");
    expect(row("Related https://github.com/brave/brave-browser/issues/5238")).toBe("");
    expect(row("Subtask of https://github.com/brave/brave-browser/issues/51439 <img width=\"446\" src=\"https://github.com/user-attachments/x.png\">"))
      .toBe("");
  });

  test("never shows test plans, checklists or screenshots however they are headed", () => {
    expect(row("Adds a toggle. ## Test plan 1. Open settings 2. Toggle")).toBe("Adds a toggle.");
    // An unpunctuated one-line description before the section is still the description.
    expect(row("Adds a toggle\n\n### Testplan\n1. Open settings")).toBe("Adds a toggle");
    expect(row("Adds the toggle to the panel for users\n\n## Steps to test\n1. open")).toBe("Adds the toggle to the panel for users");
    expect(row("Moves the icon before the menu so it stays put\n\n## Screenshots\n<img src=\"x\">")).toBe("Moves the icon before the menu so it stays put");
    expect(row("Uplift of #123\n\n## Pre-approval checklist\n- [ ] item")).toBe("");
  });

  test("flattens markdown and HTML into words", () => {
    expect(row("Uses **per-flow** instead of **per-state** timers. More.")).toBe("Uses per-flow instead of per-state timers.");
    expect(row("See [the design doc](https://x/y) for the overall context. More.")).toBe("See the design doc for the overall context.");
    expect(row("Adds a pill to the wallet panel today. <img width=\"400\" src=\"https://github.com/user-attachments/a.png\">"))
      .toBe("Adds a pill to the wallet panel today.");
  });

  test("skips sentences with holes where inline code used to be", () => {
    expect(row("This PR updates the reference for `foo`. It also renames the helper for clarity.")).toBe("It also renames the helper for clarity.");
    expect(row("There was already a plaster in place making use of `x`.")).toBe("");
  });

  test("does not cut on e.g. or i.e. or inside parentheses", () => {
    expect(row("Adds a formatter, i.e. one that rounds to the largest unit. Then more."))
      .toBe("Adds a formatter, i.e. one that rounds to the largest unit.");
    expect(row("A single-largest-unit formatter (e.g. 3 days, not 72 h.) for the ads UI. More."))
      .toBe("A single-largest-unit formatter (e.g. 3 days, not 72 h.) for the ads UI.");
  });

  test("caps a run-on description at a word boundary", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const out = row(long);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.endsWith("…")).toBe(true);
    expect(out.slice(0, -1).endsWith(" ")).toBe(false);
    expect(/word\d+…$/.test(out)).toBe(true);
  });

  test("ordinary prose containing section-like words is not cut", () => {
    expect(row("Adds tests for the parser so results match after a reload.")).toBe(
      "Adds tests for the parser so results match after a reload.",
    );
    // The same words as real headings still cut.
    expect(row("Adds the parser.\n\n## Tests\n1. run")).toBe("Adds the parser.");
    expect(row("Adds the parser.\n\nResults:\n- ok")).toBe("Adds the parser.");
    expect(row("Adds the parser.\n\n### Before\n<img src=\"a\">\n### After\n<img src=\"b\">")).toBe("Adds the parser.");
  });

  test("a heading followed by a short unpunctuated description survives", () => {
    expect(row("## Description\nFix crash on startup when profile is locked\n\n## Test plan\n1. x"))
      .toBe("Fix crash on startup when profile is locked");
  });

  test("descriptionOnly is what the detail shows and never includes references", () => {
    expect(descriptionOnly(excerpt("- Resolves https://x/1\n\nThe menu had two dead items. Removes them.\n\n## Test plan\n1")))
      .toBe("The menu had two dead items. Removes them.");
  });
});
