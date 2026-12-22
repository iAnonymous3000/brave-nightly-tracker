import { act } from "react";
import ReactDOM from "react-dom/client";
import BraveNightlyTracker from "./BraveNightlyTracker.jsx";
import { fetchGitHubJson, fetchRepoJsonFile } from "./lib/github-client.js";
import { runScan } from "./lib/scan-service.js";
import { storageGetJSON, storageRemove, storageSetJSON } from "./lib/storage.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.confirm = vi.fn(() => true);

vi.mock("./lib/storage.js", () => ({
  storageGetJSON: vi.fn(async (_key, fallback) => fallback),
  storageRemove: vi.fn(async () => ({ ok: true })),
  storageSetJSON: vi.fn(async () => ({ ok: true, bytes: 10 })),
}));

vi.mock("./lib/github-client.js", () => ({
  fetchGitHubJson: vi.fn(async () => ({ resources: {} })),
  fetchRepoJsonFile: vi.fn(async () => ({
    generated_at: "2026-03-27T16:00:00.000Z",
    merged_since: "2026-03-20T00:00:00.000Z",
    latest_scan: {
      scan_at: "2026-03-27T16:00:00.000Z",
      total_results: 0,
      new_pr_numbers: [],
      updated_pr_numbers: [],
    },
    checkpoint_safe: true,
    checkpoint_advanced: true,
    checkpoint_blocked_reasons: [],
    pending_enrichment_pr_numbers: [],
    warnings: [],
    prs: [],
  })),
}));

vi.mock("./lib/scan-service.js", () => ({
  runScan: vi.fn(async () => ({
    mergedRecords: [],
    nextHistory: [],
    checkpointSafe: true, scanAt: new Date().toISOString(),
    warnings: [],
    incomingCount: 0,
  })),
}));

// Realistic PR fixtures for component tests
const MOCK_FEATURE_PR = {
  pr_number: 86123,
  title: "Add wallet network health indicator in panel",
  author: "wallet-dev",
  merged_at: "2026-03-24",
  merged_at_full: "2026-03-24T07:08:00Z",
  updated_at: "2026-03-24T07:10:00Z",
  url: "https://github.com/brave/brave-core/pull/86123",
  labels: ["feature/web3/wallet/ui"],
  milestone: "1.89.x - Nightly",
  body_excerpt: "Adds a network health pill to the wallet panel.",
  changed_files_count: 5,
  key_paths: ["components/brave_wallet_ui/panel/network_health.tsx"],
  file_paths: ["components/brave_wallet_ui/panel/network_health.tsx"],
  category: "Brave Wallet",
  impact: "high",
  summary: "Adds a wallet panel indicator for degraded networks.",
  is_feature: true,
  confidence: 0.93,
  classification_input_hash: "hash1",
};

const MOCK_NOISE_PR = {
  pr_number: 86055,
  title: "Chromium roll to 125.0.6422.60",
  author: "ci-bot",
  merged_at: "2026-03-24",
  merged_at_full: "2026-03-24T06:00:00Z",
  updated_at: "2026-03-24T06:00:00Z",
  url: "https://github.com/brave/brave-core/pull/86055",
  labels: [],
  milestone: null,
  body_excerpt: "Routine chromium roll.",
  changed_files_count: 2,
  key_paths: ["chromium_src/DEPS"],
  file_paths: ["chromium_src/DEPS"],
  category: "Infrastructure",
  impact: "noise",
  summary: "Chromium roll to 125.",
  is_feature: false,
  confidence: 0.95,
  classification_input_hash: "hash2",
};

const MOCK_PRIVACY_PR = {
  pr_number: 86111,
  title: "Harden fingerprinting protections for referral surfaces",
  author: "privacy-dev",
  merged_at: "2026-03-25",
  merged_at_full: "2026-03-25T08:10:00Z",
  updated_at: "2026-03-25T08:15:00Z",
  url: "https://github.com/brave/brave-core/pull/86111",
  labels: ["privacy"],
  milestone: "1.89.x - Nightly",
  body_excerpt: "Tightens fingerprinting protections on referral surfaces.",
  changed_files_count: 4,
  key_paths: ["browser/privacy/referral_protections.cc"],
  file_paths: ["browser/privacy/referral_protections.cc"],
  category: "Privacy & Security",
  impact: "medium",
  summary: "Hardens referral-surface fingerprinting protections.",
  is_feature: false,
  confidence: 0.88,
  classification_input_hash: "hash3",
};

const MOCK_SCHEDULED_AT = new Date(Date.now() - 2 * 3_600_000).toISOString();

const MOCK_SCHEDULED_ARTIFACT = {
  schema_version: 1,
  owner: "brave",
  repo: "brave-core",
  generated_at: MOCK_SCHEDULED_AT,
  merged_since: "2026-03-20T00:00:00.000Z",
  incoming_count: 1,
  total_cached_records: 1,
  latest_scan: {
    scan_at: MOCK_SCHEDULED_AT,
    total_results: 1,
    new_pr_numbers: [86123],
    updated_pr_numbers: [],
  },
  checkpoint_safe: true,
  checkpoint_advanced: true,
  checkpoint_blocked_reasons: [],
  pending_enrichment_pr_numbers: [],
  warnings: [],
  prs: [MOCK_FEATURE_PR],
};

function findButton(container, textMatch) {
  return [...container.querySelectorAll("button")].find((btn) =>
    btn.textContent.includes(textMatch)
  );
}

function findByLabel(container, label) {
  return container.querySelector(`[aria-label="${label}"]`);
}

function click(node) {
  return act(async () => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

async function openSettings(container) {
  await click(findByLabel(container, "Settings"));
}

async function openHealthPanel(container) {
  await click(container.querySelector('[aria-controls="tracker-health-panel"]'));
}

async function setInputValue(input, value) {
  await act(async () => {
    // Use the native setter so React's value tracker sees the change and
    // delivers it through onChange; assigning input.value directly is
    // swallowed by controlled-input deduplication.
    const nativeValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;
    nativeValueSetter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function renderAndInit(root) {
  // The transaction adapter reads the latest committed value before applying
  // each edit. Model those reads as well as the initial legacy fixture.
  const readSeed = storageGetJSON.getMockImplementation();
  const writes = new Map();
  storageGetJSON.mockImplementation((key, ...args) => writes.has(key) ? writes.get(key) : readSeed(key, ...args));
  storageSetJSON.mockImplementation(async (key, value) => {
    writes.set(key, structuredClone(value));
    return { ok: true };
  });
  await act(async () => { root.render(<BraveNightlyTracker />); });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("BraveNightlyTracker", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    storageGetJSON.mockImplementation(async (_key, fallback) => fallback);
    globalThis.confirm.mockReset();
    globalThis.confirm.mockReturnValue(true);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {}),
      },
    });
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.clearAllMocks();
  });

  test("double clicking scan only triggers one run", async () => {
    await renderAndInit(root);

    const scanButton = findButton(container, "Scan brave-core");
    expect(scanButton).toBeTruthy();

    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(runScan).toHaveBeenCalledTimes(1);
  });

  test("sample mode isolates records and triage writes, then restores the real queue", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => key === "brave-nightly-v3:cache" ? [MOCK_FEATURE_PR] : fallback);
    runScan.mockResolvedValue({ mergedRecords: [MOCK_PRIVACY_PR], nextHistory: [],
      scanAt: new Date().toISOString(), warnings: [], incomingCount: 1 });
    await renderAndInit(root);
    await openSettings(container);
    await click(findByLabel(container, "Sample data"));
    expect(container.textContent).not.toContain(MOCK_FEATURE_PR.title);
    await click(findButton(container, "Close settings"));
    await click(findButton(container, "Run sample scan"));
    expect(container.textContent).toContain(MOCK_PRIVACY_PR.title);
    await click(findByLabel(container, "Star PR 86111"));
    expect(storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:cache" || key === "brave-nightly-v3:starred")).toEqual([]);
    expect(storageSetJSON.mock.calls.some(([key]) => key === "brave-nightly-v4:scan:sample")).toBe(true);
    expect(storageSetJSON.mock.calls.some(([key]) => key === "brave-nightly-v3:starred:sample")).toBe(true);
    await click(findButton(container, "Return to live queue"));
    expect(container.textContent).toContain(MOCK_FEATURE_PR.title);
    expect(container.textContent).not.toContain(MOCK_PRIVACY_PR.title);
    storageGetJSON.mockImplementation(async (_key, fallback) => fallback);
  });

  test("keyboard actions follow the focused row and disclose selections hidden by filters", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => key === "brave-nightly-v3:cache" ? [MOCK_FEATURE_PR, MOCK_PRIVACY_PR] : fallback);
    await renderAndInit(root);
    await act(async () => { findByLabel(container, "Details for PR 86111").focus(); });
    await act(async () => { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true })); });
    expect(findByLabel(container, "Star PR 86111").getAttribute("aria-pressed")).toBe("true");
    expect(findByLabel(container, "Star PR 86123").getAttribute("aria-pressed")).toBe("false");
    await click(findByLabel(container, "Select PR 86111"));
    await setInputValue(findByLabel(container, "Search queue"), "wallet");
    expect(container.textContent).toContain("1 hidden by filters, still included");
    storageGetJSON.mockImplementation(async (_key, fallback) => fallback);
  });

  test("an empty Starred filter does not claim every PR is maintenance", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => key === "brave-nightly-v3:cache" ? [MOCK_FEATURE_PR] : fallback);
    await renderAndInit(root);
    await click(findButton(container, "Starred"));
    expect(container.textContent).toContain("No PRs match every active filter");
    expect(container.textContent).not.toContain("Everything here is currently classed as maintenance noise");
  });

  test("filters compose: status chips AND together, category chips OR together", async () => {
    const shieldsFeature = { ...MOCK_FEATURE_PR, pr_number: 90001, title: "Shields feature", category: "Brave Shields" };
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR, shieldsFeature];
      if (key === "brave-nightly-v3:starred") return [86123, 86111];
      return fallback;
    });
    await renderAndInit(root);

    // Starred alone: wallet + privacy.
    await click(findButton(container, "Starred"));
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).toContain("Harden fingerprinting protections");
    expect(container.textContent).not.toContain("Shields feature");

    // Starred AND Features: only the wallet PR is both.
    await click(findButton(container, "Features"));
    expect(findButton(container, "Starred").getAttribute("aria-pressed")).toBe("true");
    expect(findButton(container, "Features").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).not.toContain("Harden fingerprinting protections");

    // Drop the status chips; two categories OR together.
    await click(findButton(container, "Starred"));
    await click(findButton(container, "Features"));
    await click(findButton(container, "Wallet"));
    await click(findButton(container, "Shields"));
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).toContain("Shields feature");
    expect(container.textContent).not.toContain("Harden fingerprinting protections");

    // Status AND category: the case the open item named.
    await click(findButton(container, "Starred"));
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).not.toContain("Shields feature");

    // "All" clears every active filter at once.
    await click(findButton(container, "All"));
    expect(findButton(container, "All").getAttribute("aria-pressed")).toBe("true");
    expect(findButton(container, "Starred").getAttribute("aria-pressed")).toBe("false");
    expect(container.textContent).toContain("Harden fingerprinting protections");
  });

  test("shows empty-state message when no PRs have been scanned", async () => {
    await renderAndInit(root);
    expect(container.textContent).toContain("Your review queue is empty");
  });

  test("warns when saved browser data cannot be parsed", async () => {
    storageGetJSON.mockImplementation(async (key, fallback, options) => {
      if (key === "brave-nightly-v3:cache") {
        options?.onError?.({ key, error: new SyntaxError("Unexpected end of JSON input") });
      }
      return fallback;
    });

    await renderAndInit(root);
    expect(container.textContent).toContain("Saved PR cache couldn\u2019t be read, so defaults are shown");
    storageGetJSON.mockImplementation(async (_key, fallback) => fallback);
  });

  test("does not overwrite an unreadable saved view during hydration", async () => {
    storageGetJSON.mockImplementation(async (key, fallback, options) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:ui") {
        options?.onError?.({ key, error: new SyntaxError("Unexpected end of JSON input") });
      }
      return fallback;
    });

    await renderAndInit(root);
    expect(container.textContent).toContain("Saved queue view couldn\u2019t be read, so defaults are shown");
    expect(storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui")).toHaveLength(0);

    await click(findButton(container, "Newest"));
    const viewWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(viewWrites.at(-1)[1]).toEqual({ sortMode: "newest", hideNoise: true, statusFilters: ["unread"] });
  });

  test("does not overwrite unreadable settings while scrubbing a separate legacy token", async () => {
    storageGetJSON.mockImplementation(async (key, fallback, options) => {
      if (key === "brave-nightly-v3:settings") {
        options?.onError?.({ key, error: new SyntaxError("Unexpected end of JSON input") });
      }
      if (key === "brave-nightly-v3:github-token") return "legacy-token";
      return fallback;
    });

    await renderAndInit(root);
    expect(container.textContent).toContain("Saved settings couldn\u2019t be read, so defaults are shown");
    expect(storageRemove).toHaveBeenCalledWith("brave-nightly-v3:github-token");
    expect(storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:settings"))
      .toHaveLength(0);
  });

  test("does not delete an unreadable legacy-token entry while scrubbing valid settings", async () => {
    storageGetJSON.mockImplementation(async (key, fallback, options) => {
      if (key === "brave-nightly-v3:settings") {
        return { useFixtures: false, githubToken: "legacy-token-in-settings" };
      }
      if (key === "brave-nightly-v3:github-token") {
        options?.onError?.({ key, error: new SyntaxError("Unexpected end of JSON input") });
      }
      return fallback;
    });

    await renderAndInit(root);
    expect(container.textContent).toContain("Saved GitHub token couldn\u2019t be read, so defaults are shown");
    expect(container.textContent).toContain("couldn\u2019t be removed from browser storage");
    expect(storageRemove).not.toHaveBeenCalledWith("brave-nightly-v3:github-token");
    expect(storageSetJSON).toHaveBeenCalledWith("brave-nightly-v3:settings", { useFixtures: false });
  });

  test("settings panel is hidden by default and appears after clicking the settings button", async () => {
    await renderAndInit(root);

    // Settings panel should not be visible initially
    expect(container.querySelector("input[type=password]")).toBeNull();

    const settingsButton = findByLabel(container, "Settings");
    expect(settingsButton).toBeTruthy();

    await click(settingsButton);

    // Settings panel should now be visible
    expect(container.querySelector("input[type=password]")).not.toBeNull();
  });

  test("settings panel uses labeled controls for the token field and sample-data switch", async () => {
    await renderAndInit(root);

    await openSettings(container);

    const tokenInput = container.querySelector("#github-token-input");
    expect(tokenInput).toBeTruthy();
    expect(container.textContent).toContain("Optional GitHub token");

    const fixtureSwitch = container.querySelector('[role="switch"][aria-label="Sample data"]');
    expect(fixtureSwitch).toBeTruthy();
    expect(fixtureSwitch.getAttribute("aria-checked")).toBe("false");
  });

  test("settings button exposes expanded state and panel linkage", async () => {
    await renderAndInit(root);

    const settingsButton = findByLabel(container, "Settings");
    expect(settingsButton.getAttribute("aria-expanded")).toBe("false");
    expect(settingsButton.getAttribute("aria-controls")).toBe("tracker-settings-panel");

    await click(settingsButton);

    expect(settingsButton.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#tracker-settings-panel")).toBeTruthy();
  });

  test("settings dialog closes from its own close action", async () => {
    await renderAndInit(root);

    await openSettings(container);
    expect(container.querySelector("input[type=password]")).not.toBeNull();

    await click(findButton(container, "Close settings"));
    expect(container.querySelector("input[type=password]")).toBeNull();
  });

  test("settings dialog closes on Escape and restores focus to its trigger", async () => {
    await renderAndInit(root);

    const settingsButton = findByLabel(container, "Settings");
    // A real pointer click focuses the trigger; jsdom's synthetic dispatch does
    // not, and focus restoration is measured against the previously focused node.
    settingsButton.focus();
    await click(settingsButton);

    const dialog = container.querySelector("#tracker-settings-panel");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(container.querySelector("input[type=password]")).toBeNull();
    expect(document.activeElement).toBe(settingsButton);
  });

  test("settings panel explains the Brave Leo manual workflow", async () => {
    await renderAndInit(root);

    await openSettings(container);

    expect(container.textContent).toContain("Brave Leo workflow");
    expect(container.textContent).toContain("copy actions");
  });

  test("saving a token keeps it out of persistent storage", async () => {
    await renderAndInit(root);

    await openSettings(container);

    const tokenInput = container.querySelector("input[type=password]");
    expect(tokenInput).toBeTruthy();

    await setInputValue(tokenInput, "test-github-token");

    const saveButton = findButton(container, "Save token");
    await act(async () => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    const settingsWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:settings");
    expect(settingsWrites).not.toHaveLength(0);
    expect(settingsWrites.at(-1)[1]).toEqual({ useFixtures: false });
    expect(storageRemove).toHaveBeenCalledWith("brave-nightly-v3:github-token");
  });

  test("saving a token reports partial success when rate-limit refresh fails", async () => {
    await renderAndInit(root);
    fetchGitHubJson.mockClear();

    await openSettings(container);

    const tokenInput = container.querySelector("input[type=password]");
    await setInputValue(tokenInput, "test-github-token");

    fetchGitHubJson.mockRejectedValueOnce(new Error("Network down"));

    const saveButton = findButton(container, "Save token");
    await act(async () => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("GitHub token saved for this tab, but rate limits could not be refreshed.");
    expect(container.textContent).toContain("GitHub rate limits could not be refreshed");
    expect(fetchGitHubJson).toHaveBeenCalledTimes(1);
  });

  test("surfaces the Brave Leo hand-off rather than any model-mode text", async () => {
    await renderAndInit(root);
    await openSettings(container);

    expect(container.textContent).toContain("Brave Leo");
    expect(container.textContent).not.toContain("LLM + heuristics");
  });

  test("shows the latest scheduled scan summary in the health panel", async () => {
    fetchRepoJsonFile.mockResolvedValue(MOCK_SCHEDULED_ARTIFACT);

    await renderAndInit(root);
    await openHealthPanel(container);

    expect(container.textContent).toContain("Scheduled scan");
    expect(container.textContent).toContain("Last run");
    expect(container.textContent).toContain("New in scheduled scan");
    expect(container.textContent).toContain("Coverage saved");
    expect(container.textContent).toContain("2");
    expect(fetchRepoJsonFile).toHaveBeenCalledWith(expect.objectContaining({
      owner: "iAnonymous3000",
      repo: "brave-nightly-tracker",
      path: "data/queue-snapshot.json",
      ref: "scan-data",
    }));
  });

  test("renders scheduled artifact warnings when the checkpoint is held", async () => {
    fetchRepoJsonFile.mockResolvedValue({
      ...MOCK_SCHEDULED_ARTIFACT,
      checkpoint_advanced: false,
      checkpoint_blocked_reasons: ["GitHub search results were truncated."],
      warnings: ["Used cached or partial file signals for 2 PRs because GitHub enrichment failed mid-scan."],
    });

    await renderAndInit(root);
    await openHealthPanel(container);

    expect(container.textContent).toContain("Next scan re-covers this range");
    expect(container.textContent).toContain("GitHub search results were truncated");
    expect(container.textContent).toContain("cached or partial file signals");
    expect(findButton(container, "Import 1 PR")).toBeUndefined();
  });

  test("does not import an artifact from an unexpected repository", async () => {
    fetchRepoJsonFile.mockResolvedValue({
      ...MOCK_SCHEDULED_ARTIFACT,
      owner: "untrusted",
      repo: "fork",
    });

    await renderAndInit(root);
    expect(findButton(container, "Import 1 PR")).toBeUndefined();
    await openHealthPanel(container);
    expect(container.textContent).toContain("Scheduled scan source must be brave/brave-core");
  });

  test("imports scheduled artifact PRs into the local queue idempotently", async () => {
    fetchRepoJsonFile.mockResolvedValue(MOCK_SCHEDULED_ARTIFACT);

    await renderAndInit(root);

    const importButton = findButton(container, "Import 1 PR");
    expect(importButton).toBeTruthy();

    // Two clicks landing in the same tick must still import exactly once.
    await act(async () => {
      importButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      importButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Imported scheduled scan results: 1 new");
    expect(storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v4:scan")).toHaveLength(1);
    expect(container.textContent).toContain("Add wallet network health indicator in panel");
    expect(storageSetJSON).toHaveBeenCalledWith("brave-nightly-v4:scan", expect.objectContaining({
      records: expect.arrayContaining([expect.objectContaining({ pr_number: 86123 })]),
      scanHistory: [expect.objectContaining({ scanned_at: MOCK_SCHEDULED_AT })],
      lastFetch: MOCK_SCHEDULED_AT,
    }));

    // The prompt retires once its artifact is folded in, so a second import is
    // not reachable from the UI at all.
    expect(findButton(container, "Import 1 PR")).toBeUndefined();
    await openHealthPanel(container);
    expect(container.textContent).toContain("Imported into queue");
  });

  test("flags a stale scheduled scan in the health panel", async () => {
    fetchRepoJsonFile.mockResolvedValue({
      ...MOCK_SCHEDULED_ARTIFACT,
      generated_at: "2026-01-01T00:00:00.000Z",
      latest_scan: {
        ...MOCK_SCHEDULED_ARTIFACT.latest_scan,
        scan_at: "2026-01-01T00:00:00.000Z",
      },
    });

    await renderAndInit(root);
    await openHealthPanel(container);

    expect(container.textContent).toContain("more than 36 hours old");
  });

  test("can copy a Leo review prompt for selected PRs", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    const selectButton = findByLabel(container, "Select PR 86123");
    expect(selectButton).toBeTruthy();
    expect(selectButton.getAttribute("role")).toBe("checkbox");

    await click(selectButton);

    const copyButton = findButton(container, "Review prompt");
    expect(copyButton).toBeTruthy();

    await click(copyButton);

    expect(globalThis.navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(String(globalThis.navigator.clipboard.writeText.mock.calls[0][0])).toContain("PR #86123");
    expect(container.textContent).toContain("Copied review prompt");
  });

  test("shows a warning when clipboard access fails in both primary and fallback paths", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    globalThis.navigator.clipboard.writeText.mockRejectedValue(new Error("Denied"));
    const originalExecCommand = document.execCommand;
    document.execCommand = vi.fn(() => false);

    await renderAndInit(root);

    await click(findByLabel(container, "Select PR 86123"));
    await click(findButton(container, "Review prompt"));

    expect(container.textContent).toContain("Couldn\u2019t copy to the clipboard");
    expect(container.textContent).toContain("Manual copy");
    expect(container.querySelector('textarea[aria-label="Manual copy text"]').value).toContain("PR #86123");

    // The failure is spoken (the notices region is not live) and shown in the
    // bar the operator is looking at, not only in a notice at the top.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(container.querySelector('p[role="status"].visually-hidden').textContent)
      .toContain("Couldn\u2019t copy to the clipboard");
    expect(container.querySelector(".selectionbar__status").textContent).toContain("Couldn\u2019t copy");
    expect(container.querySelector('.notice--warn[role="status"]')).toBeTruthy();
    document.execCommand = originalExecCommand;
  });

  test("PR cards are rendered when records are loaded from storage", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    expect(container.textContent).toContain("Add wallet network health indicator in panel");
    expect(container.textContent).not.toContain("Your review queue is empty");
  });

  test("search filters the review queue across PR signals", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });

    await renderAndInit(root);

    const searchInput = container.querySelector("#tracker-queue-search");
    expect(searchInput).toBeTruthy();

    await setInputValue(searchInput, "fingerprinting");

    expect(container.textContent).toContain("Harden fingerprinting protections");
    expect(container.textContent).not.toContain("Add wallet network health indicator");

    await click(findByLabel(container, "Clear search"));

    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).toContain("Harden fingerprinting protections");
  });

  test("copies a visible queue summary for the current filtered view", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });

    await renderAndInit(root);

    const searchInput = container.querySelector("#tracker-queue-search");
    await setInputValue(searchInput, "wallet");

    const copyButton = findButton(container, "Copy visible summary");
    expect(copyButton).toBeTruthy();

    await click(copyButton);

    expect(globalThis.navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    const copied = String(globalThis.navigator.clipboard.writeText.mock.calls[0][0]);
    expect(copied).toContain("#86123");
    expect(copied).not.toContain("#86111");
    expect(container.textContent).toContain("Copied summary of");
  });

  test("noise PRs are hidden by default via the hide noise toggle", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_NOISE_PR];
      return fallback;
    });

    await renderAndInit(root);

    // Feature PR should be visible, noise PR should be hidden (hideNoise defaults to true)
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).not.toContain("Chromium roll to 125");
  });

  test("noise PRs appear after toggling off the hide noise switch", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_NOISE_PR];
      return fallback;
    });

    await renderAndInit(root);

    const toggleButton = container.querySelector('[role="switch"][aria-label="Hide noise"]');
    expect(toggleButton).toBeTruthy();
    expect(toggleButton.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      toggleButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(toggleButton.getAttribute("aria-checked")).toBe("false");
    // Noise PR should now be visible
    expect(container.textContent).toContain("Chromium roll to 125");
  });

  test("features filter pill shows only feature PRs", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_NOISE_PR];
      return fallback;
    });

    await renderAndInit(root);

    // First toggle off hide noise so both PRs are potentially visible
    const toggleButton = container.querySelector('[role="switch"][aria-label="Hide noise"]');
    await act(async () => {
      toggleButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Now click the Features filter pill
    const featuresButton = findButton(container, "Features");
    expect(featuresButton).toBeTruthy();
    expect(featuresButton.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      featuresButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(featuresButton.getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).not.toContain("Chromium roll to 125");
  });

  test("reset seen asks for confirmation before clearing seen PRs", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      if (key === "brave-nightly-v3:seen") return [86123];
      return fallback;
    });

    globalThis.confirm.mockReturnValue(false);
    await renderAndInit(root);
    await openSettings(container);

    const resetButton = findButton(container, "Reset read state");
    expect(resetButton).toBeTruthy();

    await click(resetButton);

    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites).toHaveLength(0);
  });

  test("warnings from a scan are rendered in the DOM", async () => {
    runScan.mockResolvedValue({
      mergedRecords: [],
      nextHistory: [],
      checkpointSafe: true, scanAt: new Date().toISOString(),
      warnings: ["Classifier fell back to heuristics for 2 chunk(s)."],
      incomingCount: 0,
    });

    await renderAndInit(root);

    const scanButton = findButton(container, "Scan brave-core");
    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Classifier fell back to heuristics");
  });

  test("clears stale selections after a scan replaces the selected PRs", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    runScan.mockResolvedValueOnce({
      mergedRecords: [MOCK_NOISE_PR],
      nextHistory: [],
      checkpointSafe: true, scanAt: new Date().toISOString(),
      warnings: [],
      incomingCount: 1,
    });

    await renderAndInit(root);

    await click(findByLabel(container, "Select PR 86123"));
    expect(container.textContent).toContain("1 selected");

    const scanButton = findButton(container, "Scan brave-core");
    await click(scanButton);

    expect(container.textContent).not.toContain("1 selected");
    expect(findButton(container, "Review prompt")).toBeUndefined();
  });

  test("falls back to the all filter when the active category disappears after a scan", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    runScan.mockResolvedValueOnce({
      mergedRecords: [{ ...MOCK_PRIVACY_PR, merged_at_full: new Date().toISOString() }],
      nextHistory: [],
      checkpointSafe: true, scanAt: new Date().toISOString(),
      warnings: [],
      incomingCount: 1,
    });

    await renderAndInit(root);

    const walletFilter = findButton(container, "Wallet");
    expect(walletFilter).toBeTruthy();

    await act(async () => {
      walletFilter.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(walletFilter.getAttribute("aria-pressed")).toBe("true");

    const scanButton = findButton(container, "Scan brave-core");
    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    // The wallet chip is gone with its category, and the view no longer
    // filters on it; the default Unread view is still what is pressed.
    expect(findButton(container, "Wallet")).toBeUndefined();
    expect(findButton(container, "Unread").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Harden fingerprinting protections for referral surfaces");
  });

  test("scan button shows loading text while a scan is in flight", async () => {
    let resolveRun;
    runScan.mockReturnValue(
      new Promise((resolve) => {
        resolveRun = resolve;
      })
    );

    await renderAndInit(root);

    const scanButton = findButton(container, "Scan brave-core");
    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // The scan button should now show a loading message
    expect(container.textContent).toContain("Scanning\u2026");

    // Resolve the scan to avoid hanging
    await act(async () => {
      resolveRun({
        mergedRecords: [],
        nextHistory: [],
        scanAt: new Date().toISOString(),
        warnings: [],
        incomingCount: 0,
      });
      await Promise.resolve();
    });
  });
  test("expanding a row reveals its evidence and marks it as seen", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    // Keep long repository labels and paths inside the detail panel.
    expect(container.textContent).not.toContain("feature/web3/wallet/ui");
    expect(container.textContent).not.toContain("components/brave_wallet_ui/panel/network_health.tsx");

    const disclosure = findByLabel(container, "Details for PR 86123");
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    await click(disclosure);

    expect(container.textContent).toContain("feature/web3/wallet/ui");
    expect(container.textContent).toContain("components/brave_wallet_ui/panel/network_health.tsx");
    expect(container.querySelector("#pr-category-86123").value).toBe("Brave Wallet");
    expect(container.querySelector("#pr-impact-86123").value).toBe("high");

    // Opening a PR is the act of reading it, so it stops counting as unread.
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([86123]);

    await click(findByLabel(container, "Details for PR 86123"));
    expect(container.textContent).not.toContain("components/brave_wallet_ui/panel/network_health.tsx");
  });

  test("changing a category override in the detail panel persists it", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);
    await click(findByLabel(container, "Details for PR 86123"));

    const select = container.querySelector("#pr-category-86123");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        "value"
      ).set;
      setter.call(select, "Brave Shields");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const overrideWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:overrides");
    expect(overrideWrites.at(-1)[1]).toEqual({ 86123: { category: "Brave Shields" } });
    expect(container.querySelector("#pr-category-86123").value).toBe("Brave Shields");
  });

  test("keyboard shortcuts drive selection and starring without the mouse", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });

    await renderAndInit(root);

    const press = (key) => act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await Promise.resolve();
    });

    await press("j");
    await press("x");
    expect(container.textContent).toContain("1 selected");

    await press("s");
    const starWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:starred");
    expect(starWrites.at(-1)[1]).toEqual([86123]);

    await press("j");
    await press("x");
    expect(container.textContent).toContain("2 selected");

    // Escape closes and clears filters; it never throws away a selection.
    await press("Escape");
    expect(container.textContent).toContain("2 selected");
    await click(findByLabel(container, "Clear selection"));
    expect(container.textContent).not.toContain("2 selected");
  });

  test("shortcuts stay inert while the search field has focus", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    const search = container.querySelector("#tracker-queue-search");
    search.focus();

    await act(async () => {
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("1 selected");
  });

  test("sort control regroups the ledger by merge day", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });

    await renderAndInit(root);

    // Priority order explains itself through the classifier's own bands.
    expect(container.textContent).toContain("Feature work");
    expect(container.textContent).toContain("Medium impact");

    await click(findButton(container, "Newest"));

    expect(container.textContent).not.toContain("Feature work");
    expect(container.textContent).toContain("Mar");
    const viewWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(viewWrites.at(-1)[1]).toEqual({ sortMode: "newest", hideNoise: true, statusFilters: ["unread"] });
  });

  test("view preferences never carry the GitHub token payload", async () => {
    await renderAndInit(root);
    await openSettings(container);

    const tokenInput = container.querySelector("input[type=password]");
    await setInputValue(tokenInput, "test-github-token");
    await click(findButton(container, "Save token"));

    for (const [key, value] of storageSetJSON.mock.calls) {
      expect(JSON.stringify(value)).not.toContain("test-github-token");
      expect(key).not.toBe("brave-nightly-v3:github-token");
    }
  });

  test("opening a PR can be undone from its own detail panel", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);
    await click(findByLabel(container, "Details for PR 86123"));

    const unread = findButton(container, "Mark as unread");
    expect(unread).toBeTruthy();
    await click(unread);

    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([]);
    expect(findButton(container, "Mark as unread")).toBeUndefined();
  });

  test("reading a PR under the Unread filter does not make it disappear", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });

    await renderAndInit(root);
    // Unread is the morning default; nothing to click.
    expect(findButton(container, "Unread").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Add wallet network health indicator");

    await click(findByLabel(container, "Details for PR 86123"));

    // Marked read, but the row stays put so the queue does not shift mid-triage.
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(findButton(container, "Mark as unread")).toBeTruthy();

    // The view holds the row on purpose, says so, and offers the control
    // that applies the filters afresh.
    expect(container.textContent).toContain("1 no longer match");
    await click(findButton(container, "no longer match"));
    expect(container.textContent).not.toContain("Add wallet network health indicator");

    // Leaving and returning to the filter also takes a fresh snapshot.
    await click(findButton(container, "All"));
    await click(findByLabel(container, "Details for PR 86111"));
    await click(findButton(container, "Unread"));
    expect(container.textContent).not.toContain("Harden fingerprinting protections");
  });

  test("keyboard shortcut help is reachable from the header", async () => {
    await renderAndInit(root);

    await click(findByLabel(container, "Keyboard shortcuts"));

    expect(container.textContent).toContain("Keyboard shortcuts");
    expect(container.textContent).toContain("Next PR");
    expect(container.textContent).toContain("Copy review prompt");
  });

  /* ---------------------------------------------------------------- *
   * First-principles behaviours: what the morning job actually needs.
   * ---------------------------------------------------------------- */

  const press = (key) => act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await Promise.resolve();
  });
  // Shift is what selects the bulk variant, not the letter case.
  const pressShift = (key) => act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: key.toUpperCase(), shiftKey: true, bubbles: true }));
    await Promise.resolve();
  });

  test("opens on Unread the first time, and respects an explicitly cleared view afterwards", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:seen") return [86111];
      return fallback;
    });
    await renderAndInit(root);
    expect(findButton(container, "Unread").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Add wallet network health indicator");
    expect(container.textContent).not.toContain("Harden fingerprinting protections");

    await act(async () => { root.unmount(); });
    container.remove();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:seen") return [86111];
      if (key === "brave-nightly-v3:ui") return { sortMode: "priority", hideNoise: true, statusFilters: [] };
      return fallback;
    });
    await renderAndInit(root);
    expect(findButton(container, "All").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Harden fingerprinting protections");
  });

  test("a caught-up Unread view says so instead of claiming a filter mismatch", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      if (key === "brave-nightly-v3:seen") return [86123];
      return fallback;
    });
    await renderAndInit(root);
    expect(container.textContent).toContain("You\u2019re caught up");
    expect(container.textContent).toContain("Nothing unread.");
    expect(findButton(container, "Show read PRs")).toBeTruthy();
  });

  test("widening the view from the caught-up state does not overwrite the saved default", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      if (key === "brave-nightly-v3:seen") return [86123];
      return fallback;
    });
    await renderAndInit(root);
    await click(findButton(container, "Show read PRs"));
    expect(container.textContent).toContain("Add wallet network health indicator");
    let uiWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(uiWrites.every(([, value]) => JSON.stringify(value.statusFilters) === JSON.stringify(["unread"]))).toBe(true);

    // Escape widens too, transiently. Pressing "All" in the rail is a choice.
    await click(findButton(container, "Unread"));
    await press("Escape");
    uiWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(uiWrites.every(([, value]) => JSON.stringify(value.statusFilters) === JSON.stringify(["unread"]))).toBe(true);

    await click(findButton(container, "All"));
    uiWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(uiWrites.at(-1)[1].statusFilters).toEqual([]);
  });

  test("undo in the Starred view hits the same PR, because the view holds it", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:starred") return [86123, 86111];
      if (key === "brave-nightly-v3:ui") return { sortMode: "priority", hideNoise: true, statusFilters: ["starred"] };
      return fallback;
    });
    await renderAndInit(root);
    expect(container.querySelectorAll(".row")).toHaveLength(2);

    await press("j");
    await press("s");
    // Unstarred, but still in the Starred view.
    expect(findByLabel(container, "Star PR 86123").getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelectorAll(".row")).toHaveLength(2);
    expect(container.textContent).toContain("1 no longer match");

    // The same key undoes on the same row.
    await press("s");
    expect(findByLabel(container, "Star PR 86123").getAttribute("aria-pressed")).toBe("true");
    const starWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:starred");
    expect(new Set(starWrites.at(-1)[1])).toEqual(new Set([86123, 86111]));
  });

  test("an override that would hide the row leaves it in view with its undo", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    await renderAndInit(root);
    await click(findByLabel(container, "Details for PR 86123"));

    const select = container.querySelector("#pr-impact-86123");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set.call(select, "noise");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Hide noise is on, yet the row and its Reset control are still here.
    expect(container.querySelector("#pr-impact-86123").value).toBe("noise");
    expect(findButton(container, "Reset to auto")).toBeTruthy();
    expect(container.textContent).toContain("Add wallet network health indicator");
  });

  test("Escape closes an open row but never discards the selection", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });
    await renderAndInit(root);
    await click(findByLabel(container, "Select PR 86123"));
    await click(findByLabel(container, "Select PR 86111"));
    await click(findByLabel(container, "Details for PR 86123"));
    expect(container.textContent).toContain("2 selected");

    await press("Escape");
    expect(findByLabel(container, "Details for PR 86123").getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("2 selected");
  });

  test("mutating keys do nothing until the operator places the cursor", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    await renderAndInit(root);
    findByLabel(container, "Settings").focus();
    await press("s");
    await press("e");
    await press("x");
    expect(findByLabel(container, "Star PR 86123").getAttribute("aria-pressed")).toBe("false");
    expect(findByLabel(container, "Mark PR 86123 reviewed").getAttribute("aria-pressed")).toBe("false");
    expect(container.textContent).not.toContain("1 selected");
  });

  test("bulk mark-as-read offers an undo that restores exactly what it changed", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:seen") return [86111];
      if (key === "brave-nightly-v3:ui") return { sortMode: "priority", hideNoise: true, statusFilters: [] };
      return fallback;
    });
    await renderAndInit(root);
    await click(findButton(container, "as read"));
    let seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(new Set(seenWrites.at(-1)[1])).toEqual(new Set([86111, 86123]));
    expect(container.textContent).toContain("Marked 1 as read");

    await click(findButton(container, "Undo"));
    seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([86111]);
  });

  test("bulk-read undo leaves a PR read by hand in the meantime alone, and answers to u", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:ui") return { sortMode: "priority", hideNoise: true, statusFilters: [] };
      return fallback;
    });
    await renderAndInit(root);
    await press("j");
    await pressShift("r");
    expect(container.textContent).toContain("Marked 2 as read");
    const undo = container.querySelector("[data-undo]");
    expect(undo.getAttribute("aria-label")).toBe("Undo marking 2 PRs as read");

    // Toggle one back to unread and read again by hand: that read is the operator's.
    await press("r");
    await press("r");
    await press("u");
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([]);
    expect(container.querySelector("[data-undo]")).toBeNull();
  });

  test("the brand is home: back to the fresh default view without touching the saved one", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:seen") return [86111];
      return fallback;
    });
    await renderAndInit(root);
    // Wander: widen to All transiently (Escape), search, select, open a row.
    await press("Escape");
    const search = container.querySelector("#tracker-queue-search");
    await setInputValue(search, "wallet");
    await click(findByLabel(container, "Select PR 86123"));
    await click(findByLabel(container, "Details for PR 86123"));
    expect(findButton(container, "Unread").getAttribute("aria-pressed")).toBe("false");

    const home = container.querySelector(".brand__home");
    expect(home.getAttribute("href")).toBe("./");
    expect(home.textContent).toContain("Brave Nightly Tracker");
    await click(home);

    expect(search.value).toBe("");
    expect(findButton(container, "Unread").getAttribute("aria-pressed")).toBe("true");
    // A fresh Unread view: the PR read earlier and the one just opened (reading
    // it) are both out; the selection is work and survives, hidden or not.
    expect(container.textContent).not.toContain("Harden fingerprinting protections");
    expect(container.textContent).not.toContain("Add wallet network health indicator");
    expect(container.textContent).toContain("You\u2019re caught up");
    expect(container.textContent).toContain("1 selected");
    expect(container.textContent).toContain("1 hidden by filters, still included");
    // Going home is not a choice of view: the saved default is untouched.
    const uiWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:ui");
    expect(uiWrites.every(([, value]) => JSON.stringify(value.statusFilters) === JSON.stringify(["unread"]))).toBe(true);
  });

  test("home lands on the queue even when the cursor row is evicted by the fresh view", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });
    await renderAndInit(root);
    await press("j");
    await press("Enter"); // opens, and so reads, the first row: the fresh Unread view drops it
    expect(findByLabel(container, "Details for PR 86123").getAttribute("aria-expanded")).toBe("true");
    await click(container.querySelector(".brand__home"));
    // Let any cursor-follow frame run; there must be none.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(document.activeElement?.id).toBe("review-queue");
    expect(container.textContent).not.toContain("Add wallet network health indicator");
    expect(container.textContent).toContain("Harden fingerprinting protections");
  });

  test("Shift+X clears the selection once everything visible is selected", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      return fallback;
    });
    await renderAndInit(root);
    await pressShift("x");
    expect(container.textContent).toContain("2 selected");
    await pressShift("x");
    expect(container.textContent).not.toContain("2 selected");
  });

  test("o marks the PR read like the title link does", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await renderAndInit(root);
    await press("j");
    await press("o");
    expect(open).toHaveBeenCalledWith(MOCK_FEATURE_PR.url, "_blank", "noopener,noreferrer");
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([86123]);
    open.mockRestore();
  });

  test("scan warnings restored on load are marked as carried over, and dismissing one sticks", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      if (key === "brave-nightly-v3:last-scan-warnings") return ["GitHub search returned incomplete results."];
      return fallback;
    });
    await renderAndInit(root);
    expect(container.textContent).toContain("From your last scan: GitHub search returned incomplete results.");
    const dismiss = [...container.querySelectorAll("button")].find((node) => /dismiss/i.test(node.getAttribute("aria-label") || node.textContent));
    await click(dismiss);
    const writes = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v4:scan");
    expect(writes.at(-1)[1].warnings).toEqual([]);
  });

  test("undoing a bulk review keeps a PR that was reviewed earlier", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR, MOCK_PRIVACY_PR];
      if (key === "brave-nightly-v3:reviewed") return { 86111: "2026-09-01T10:00:00.000Z" };
      return fallback;
    });
    await renderAndInit(root);
    await click(findByLabel(container, "Select PR 86123"));
    await click(findByLabel(container, "Select PR 86111"));
    expect(findButton(container, "Mark 1 reviewed")).toBeTruthy();
    await click(findButton(container, "Mark 1 reviewed"));
    expect(container.textContent).toContain("Marked 1 PR reviewed");

    await click(findButton(container, "Undo"));
    const writes = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:reviewed");
    expect(writes.at(-1)[1]).toEqual({ 86111: "2026-09-01T10:00:00.000Z" });
  });

  test("a row whose summary merely echoes its title shows the PR description instead", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [{
        ...MOCK_FEATURE_PR,
        title: "[Wallet] Add network health indicator",
        summary: "Add network health indicator.",
        body_excerpt: "Shows a pill in the wallet panel when the selected chain is degraded. ## Test plan 1. Open wallet",
      }];
      return fallback;
    });
    await renderAndInit(root);
    const summary = container.querySelector(".row__summary");
    expect(summary.textContent).toBe("Shows a pill in the wallet panel when the selected chain is degraded.");
    expect(container.textContent).not.toContain("Test plan");
  });

  test("opening a PR on GitHub counts as reading it", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    await renderAndInit(root);
    const link = container.querySelector(".row__title");
    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites.at(-1)[1]).toEqual([86123]);
  });

  test("importing the scheduled scan dates the queue", async () => {
    fetchRepoJsonFile.mockResolvedValue(MOCK_SCHEDULED_ARTIFACT);
    await renderAndInit(root);
    expect(container.textContent).toContain("not scanned yet");
    await click(findButton(container, "Import 1 PR"));
    expect(container.textContent).toContain("queue as of");
    expect(container.textContent).not.toContain("not scanned yet");
  });
});
