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
    warnings: [],
    prs: [],
  })),
}));

vi.mock("./lib/scan-service.js", () => ({
  runScan: vi.fn(async () => ({
    mergedRecords: [],
    nextHistory: [],
    scanAt: "2026-03-24T12:00:00.000Z",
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

const MOCK_SCHEDULED_ARTIFACT = {
  generated_at: "2026-03-27T16:00:00.000Z",
  merged_since: "2026-03-20T00:00:00.000Z",
  latest_scan: {
    scan_at: "2026-03-27T16:00:00.000Z",
    total_results: 4,
    new_pr_numbers: [86123, 86111],
    updated_pr_numbers: [86088],
  },
  checkpoint_safe: true,
  checkpoint_advanced: true,
  checkpoint_blocked_reasons: [],
  warnings: [],
  prs: [MOCK_FEATURE_PR],
};

function findButton(container, textMatch) {
  return [...container.querySelectorAll("button")].find((btn) =>
    btn.textContent.includes(textMatch)
  );
}

async function setInputValue(input, value) {
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function renderAndInit(root) {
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

  test("shows empty-state message when no PRs have been scanned", async () => {
    await renderAndInit(root);
    expect(container.textContent).toContain("No Brave PR history yet");
  });

  test("settings panel is hidden by default and appears after clicking the settings button", async () => {
    await renderAndInit(root);

    // Settings panel should not be visible initially
    expect(container.querySelector("input[type=password]")).toBeNull();

    const settingsButton = findButton(container, "settings");
    expect(settingsButton).toBeTruthy();

    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Settings panel should now be visible
    expect(container.querySelector("input[type=password]")).not.toBeNull();
  });

  test("settings panel uses labeled controls for the token field and fixture switch", async () => {
    await renderAndInit(root);

    const settingsButton = findButton(container, "settings");
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const tokenInput = container.querySelector("#github-token-input");
    expect(tokenInput).toBeTruthy();
    expect(container.textContent).toContain("Optional GitHub token");

    const fixtureSwitch = container.querySelector('[role="switch"][aria-label="Fixture mode"]');
    expect(fixtureSwitch).toBeTruthy();
    expect(fixtureSwitch.getAttribute("aria-checked")).toBe("false");
  });

  test("settings button exposes expanded state and panel linkage", async () => {
    await renderAndInit(root);

    const settingsButton = findButton(container, "settings");
    expect(settingsButton.getAttribute("aria-expanded")).toBe("false");
    expect(settingsButton.getAttribute("aria-controls")).toBe("tracker-settings-panel");

    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(settingsButton.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#tracker-settings-panel")).toBeTruthy();
  });

  test("settings panel disappears when clicking settings button a second time", async () => {
    await renderAndInit(root);

    const settingsButton = findButton(container, "settings");

    // Open settings
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector("input[type=password]")).not.toBeNull();

    // Close settings
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector("input[type=password]")).toBeNull();
  });

  test("settings panel explains the Brave Leo manual workflow", async () => {
    await renderAndInit(root);

    const settingsButton = findButton(container, "settings");
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Brave Leo workflow");
    expect(container.textContent).toContain("copy actions");
  });

  test("saving a token keeps it out of persistent storage", async () => {
    await renderAndInit(root);

    const settingsButton = findButton(container, "settings");
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const tokenInput = container.querySelector("input[type=password]");
    expect(tokenInput).toBeTruthy();

    await setInputValue(tokenInput, "ghp_session_only");

    const saveButton = findButton(container, "save token");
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

    const settingsButton = findButton(container, "settings");
    await act(async () => {
      settingsButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const tokenInput = container.querySelector("input[type=password]");
    await setInputValue(tokenInput, "ghp_session_only");

    fetchGitHubJson.mockRejectedValueOnce(new Error("Network down"));

    const saveButton = findButton(container, "save token");
    await act(async () => {
      saveButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("GitHub token saved for this tab, but rate limits could not be refreshed.");
    expect(container.textContent).toContain("GitHub rate limits could not be refreshed");
    expect(fetchGitHubJson).toHaveBeenCalledTimes(1);
  });

  test("shows Leo-assisted workflow pill instead of model mode text", async () => {
    await renderAndInit(root);

    expect(container.textContent).toContain("Leo assisted");
    expect(container.textContent).not.toContain("LLM + heuristics");
  });

  test("shows the latest scheduled scan artifact summary in the app shell", async () => {
    fetchRepoJsonFile.mockResolvedValue(MOCK_SCHEDULED_ARTIFACT);

    await renderAndInit(root);

    expect(container.textContent).toContain("Scheduled Scan Artifact");
    expect(container.textContent).toContain("Latest scheduled run");
    expect(container.textContent).toContain("New since last successful scan");
    expect(container.textContent).toContain("checkpoint advanced");
    expect(container.textContent).toContain("2");
  });

  test("renders scheduled artifact warnings when the checkpoint is held", async () => {
    fetchRepoJsonFile.mockResolvedValue({
      ...MOCK_SCHEDULED_ARTIFACT,
      checkpoint_advanced: false,
      checkpoint_blocked_reasons: ["GitHub search results were truncated."],
      warnings: ["Used cached or partial file signals for 2 PRs because GitHub enrichment failed mid-scan."],
    });

    await renderAndInit(root);

    expect(container.textContent).toContain("checkpoint held");
    expect(container.textContent).toContain("GitHub search results were truncated");
    expect(container.textContent).toContain("cached or partial file signals");
  });

  test("can copy a Leo review prompt for selected PRs", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    const selectButton = findButton(container, "select");
    expect(selectButton).toBeTruthy();

    await act(async () => {
      selectButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const copyButton = findButton(container, "copy Leo review prompt");
    expect(copyButton).toBeTruthy();

    await act(async () => {
      copyButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(globalThis.navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(String(globalThis.navigator.clipboard.writeText.mock.calls[0][0])).toContain("PR #86123");
    expect(container.textContent).toContain("Copied Leo review prompt");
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

    const selectButton = findButton(container, "select");
    await act(async () => {
      selectButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const copyButton = findButton(container, "copy Leo review prompt");
    await act(async () => {
      copyButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Copy failed");
    expect(container.textContent).toContain("Manual copy");
    expect(container.querySelector('textarea[aria-label="Manual copy text"]').value).toContain("PR #86123");
    document.execCommand = originalExecCommand;
  });

  test("PR cards are rendered when records are loaded from storage", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });

    await renderAndInit(root);

    expect(container.textContent).toContain("Add wallet network health indicator in panel");
    expect(container.textContent).not.toContain("No Brave PR history yet");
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

    const clearButton = findButton(container, "clear search");
    await act(async () => {
      clearButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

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

    const copyButton = findButton(container, "copy visible summary");
    expect(copyButton).toBeTruthy();

    await act(async () => {
      copyButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(globalThis.navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    const copied = String(globalThis.navigator.clipboard.writeText.mock.calls[0][0]);
    expect(copied).toContain("#86123");
    expect(copied).not.toContain("#86111");
    expect(container.textContent).toContain("Copied queue snapshot");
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

    const toggleButton = container.querySelector('[role="switch"][aria-label="Hide maintenance noise"]');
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
    const toggleButton = container.querySelector('[role="switch"][aria-label="Hide maintenance noise"]');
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

    const resetButton = findButton(container, "reset seen");
    expect(resetButton).toBeTruthy();

    await act(async () => {
      resetButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    const seenWrites = storageSetJSON.mock.calls.filter(([key]) => key === "brave-nightly-v3:seen");
    expect(seenWrites).toHaveLength(0);
  });

  test("warnings from a scan are rendered in the DOM", async () => {
    runScan.mockResolvedValue({
      mergedRecords: [],
      nextHistory: [],
      scanAt: "2026-03-24T12:00:00.000Z",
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
      scanAt: "2026-03-25T12:00:00.000Z",
      warnings: [],
      incomingCount: 1,
    });

    await renderAndInit(root);

    const selectButton = findButton(container, "select");
    await act(async () => {
      selectButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("1 selected");

    const scanButton = findButton(container, "Scan brave-core");
    await act(async () => {
      scanButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("no PRs selected");
    expect(findButton(container, "copy Leo review prompt").disabled).toBe(true);
  });

  test("falls back to the all filter when the active category disappears after a scan", async () => {
    storageGetJSON.mockImplementation(async (key, fallback) => {
      if (key === "brave-nightly-v3:cache") return [MOCK_FEATURE_PR];
      return fallback;
    });
    runScan.mockResolvedValueOnce({
      mergedRecords: [MOCK_PRIVACY_PR],
      nextHistory: [],
      scanAt: "2026-03-25T12:00:00.000Z",
      warnings: [],
      incomingCount: 1,
    });

    await renderAndInit(root);

    const walletFilter = findButton(container, "Brave Wallet");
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

    const allFilter = findButton(container, "All");
    expect(allFilter.getAttribute("aria-pressed")).toBe("true");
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
    expect(container.textContent).toContain("Scanning...");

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
});
