import { excerpt } from "../lib/tracker-core.js";
import { renderToStaticMarkup } from "react-dom/server";
import PRRow, { descriptionOnly, rowSummary } from "./PRRow.jsx";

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

  test("skips a repeated title in the description", () => {
    expect(row("Add network health indicator. Shows when a chain is degraded.", "Add network health indicator", ""))
      .toBe("Shows when a chain is degraded.");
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

describe("change row evidence", () => {
  const build = {
    version: "v1.104.16",
    merge_sha: "a".repeat(40),
    tag_sha: "b".repeat(40),
    browser_sha: "c".repeat(40),
    release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
    published_at: "2026-12-17T10:00:00Z",
    checked_at: "2026-12-18T12:00:00Z",
    status: "included",
    release_platforms: ["Linux", "macOS"],
  };

  function render(overrides = {}, expanded = true) {
    const pr = {
      pr_number: 123,
      title: "Add an Android wallet button",
      category: "Brave Wallet",
      impact: "high",
      author: "dev",
      milestone: "1.104.x - Nightly",
      merge_commit_sha: build.merge_sha,
      confidence: 0.84,
      body_excerpt: "Users can check their wallet balance from the home screen. ## Test plan",
      ...overrides,
    };
    const markup = renderToStaticMarkup(<PRRow pr={pr} expanded={expanded} />);
    return new DOMParser().parseFromString(markup, "text/html").body;
  }

  test("keeps the description, platform and source status visible while collapsed", () => {
    const entry = render({}, false);
    expect(entry.querySelector(".row__summary").textContent).toBe("Users can check their wallet balance from the home screen.");
    const meta = entry.querySelector(".row__meta").textContent;
    expect(meta).toContain("Android");
    expect(meta).toContain("Nightly intent");
    expect(meta).not.toContain("verified");
    expect(entry.querySelector(".detail")).toBeNull();
  });

  test("expands long descriptions without echoing the title or repeating the lead", () => {
    const title = "Add wallet setting";
    const lead = "Users can " + "choose an option and ".repeat(11) + "save their choice.";
    const entry = render({ title, body_excerpt: title + ". " + lead + " No restart required." });
    expect(entry.querySelector(".row__summary").textContent).toBe(lead);
    expect(entry.querySelector(".detail__excerpt").textContent).toBe("No restart required.");
  });

  test("explains the classification and distinguishes build source from rollout", () => {
    const entry = render({ build_evidence: build });
    expect(entry.textContent).toContain("Build ancestry verified");
    expect(entry.textContent).toContain("product control");
    expect(entry.textContent).toContain("feature flags");
    expect(entry.textContent).toContain("Release files found for Linux, macOS");
    expect(entry.textContent).not.toContain("84%");
    const urls = [...entry.querySelectorAll("a")].map((link) => link.href);
    expect(urls).toContain("https://github.com/brave/brave-core/pull/123/files");
    expect(urls).toContain(build.release_url);
    expect(urls).toContain(`https://github.com/brave/brave-browser/blob/${build.browser_sha}/package.json`);
    expect(urls).toContain(`https://github.com/brave/brave-core/compare/${build.merge_sha}...${build.tag_sha}`);
  });

  test("limits browser observations to a specific setup and a PR-bound test report", () => {
    const observation = {
      platform: "iOS", version: "v1.104.16", checked_at: "2025-12-22T16:00:00Z",
      source_url: "https://github.com/brave/brave-core/pull/123#issuecomment-1234567",
      result: "not-observed", flag: "default profile",
    };
    const entry = render({ runtime_observations: [observation] });
    expect(entry.textContent).toContain("Not observed");
    expect(entry.textContent).toContain("iOS v1.104.16");
    expect(entry.textContent).toContain("default profile");
    expect(entry.querySelector(".change__history a").href).toBe(observation.source_url);
    const invalid = { ...observation, source_url: "https://example.com/test" };
    expect(render({ runtime_observations: [invalid] }).textContent).not.toContain("Browser observations");
  });

  test("links directly to the merge when the tag and merge are identical", () => {
    const entry = render({ build_evidence: { ...build, tag_sha: build.merge_sha } });
    expect(entry.querySelector("a[href*='/commit/']").href)
      .toBe(`https://github.com/brave/brave-core/commit/${build.merge_sha}`);
    expect(entry.querySelector("a[href*='/compare/']")).toBeNull();
  });

  test("compares the checked source to the later merge in the right direction", () => {
    const entry = render({ build_evidence: { ...build, status: "after" } });
    expect(entry.textContent).toContain("After checked build");
    expect(entry.querySelector("a[href*='/compare/']").href)
      .toBe(`https://github.com/brave/brave-core/compare/${build.tag_sha}...${build.merge_sha}`);
  });

  test("does not trust mismatched revisions or links in a cached record", () => {
    const entry = render({ url: "https://other.invalid/123", merge_commit_sha: "d".repeat(40), build_evidence: build });
    expect(entry.textContent).toContain("unverified");
    expect(entry.querySelector("a[href*='/compare/'], a[href*='/releases/'], a[href*='other.invalid']")).toBeNull();
  });

  test("keeps a related revert prominent even with proof for the original merge", () => {
    const pr = {
      related_prs: [{ pr_number: 456, title: "Revert wallet button", body_excerpt: "Reverts #123" }],
      build_evidence: build,
    };
    const meta = render(pr, false).querySelector(".row__meta").textContent;
    expect(meta).toContain("Revert reported");
    expect(meta).toContain("1 related");
    expect(meta).not.toContain("Build ancestry verified");
    const link = render(pr).querySelector(".change__history a");
    expect(link.textContent).toContain("Revert wallet button");
    expect(link.href).toBe("https://github.com/brave/brave-core/pull/456");
  });

  test("distinguishes missing, stale, partial and exact file counts", () => {
    expect(render({ changed_files_count: null }).textContent).toContain("Files changed · Unknown");
    expect(render({ file_evidence_complete: false, changed_files_count: 2 }).textContent).toContain("Files changed · Unknown");
    expect(render({ files_truncated: true, observed_files_count: 300 }).textContent).toContain("Files changed · At least 300");
    expect(render({ file_evidence_complete: true, changed_files_count: 5 }).textContent).toContain("Files changed · 5");
  });
});
