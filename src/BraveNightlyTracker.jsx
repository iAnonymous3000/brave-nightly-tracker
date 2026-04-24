import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CATEGORY_META,
  IMPACT_META,
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MERGE_LOOKBACK_DAYS,
  VALID_CATEGORIES,
  VALID_IMPACTS,
  applyOverrides,
  buildLeoPostPrompt,
  buildLeoReviewPrompt,
  sortPRs,
  getLatestScan,
  getPreviousScan,
  isLowConfidence,
  prMatchesQuery,
  shortDate,
} from "./lib/tracker-core.js";
import { sanitizeScheduledScanArtifact } from "./lib/scheduled-scan.js";
import { storageGetJSON, storageRemove, storageSetJSON } from "./lib/storage.js";
import { fetchGitHubJson, fetchRepoJsonFile } from "./lib/github-client.js";
import { runScan } from "./lib/scan-service.js";
import braveNightlyIcon from "./assets/brave-nightly-icon.png";

const GITHUB_OWNER = "brave";
const GITHUB_REPO = "brave-core";
const SCHEDULED_SCAN_BRANCH = "scan-data";
const SCHEDULED_SCAN_ARTIFACT_PATH = "data/latest-scheduled-scan.json";
const TRACKER_STYLE_ELEMENT_ID = "brave-nightly-tracker-styles";
const SETTINGS_PANEL_ID = "tracker-settings-panel";
const CONTROL_RADIUS = 999;
const PANEL_RADIUS = 12;
const CONTROL_PADDING = "8px 12px";
const SMALL_META_TEXT_STYLE = {
  fontSize: 10,
  color: "#7d8390",
  fontFamily: "'JetBrains Mono', monospace",
};
const TRACKER_GLOBAL_STYLES = `
  * { box-sizing: border-box; }
  a:hover { color: #fff !important; }
  button:hover:not(:disabled) { opacity: 0.96; }
  button:disabled { opacity: 1; }
  button:focus-visible,
  a:focus-visible,
  input:focus-visible {
    outline: 2px solid #fb542b;
    outline-offset: 3px;
    box-shadow: 0 0 0 4px rgba(251, 84, 43, 0.16);
  }
  .tracker-shell {
    min-height: 100vh;
    min-height: 100dvh;
    background: #08090c;
    color: #d4d4da;
    font-family: 'Outfit', sans-serif;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .tracker-header {
    background: linear-gradient(180deg, #0f1015 0%, #08090c 100%);
    border-bottom: 1px solid #14151b;
    padding: 22px 24px 18px;
  }
  .tracker-body {
    padding: 18px 24px 40px;
  }
  .tracker-header-top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: start;
  }
  .tracker-header-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tracker-header-identity {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .tracker-header-copy {
    min-width: 0;
  }
  .tracker-header-copy h1,
  .tracker-header-copy p {
    overflow-wrap: anywhere;
  }
  .tracker-stats-strip {
    display: flex;
    gap: 18px;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid #14151b;
    flex-wrap: wrap;
  }
  .tracker-filters-scroll {
    overflow-x: auto;
    padding-bottom: 4px;
    scrollbar-width: thin;
  }
  .tracker-filters-row {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: nowrap;
    width: max-content;
    min-width: 100%;
  }
  .tracker-pr-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tracker-message {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  .tracker-message span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .tracker-message button {
    flex-shrink: 0;
  }
  .tracker-card-footer {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-top: 10px;
    flex-wrap: wrap;
  }
  .tracker-card-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
    flex: 1 1 320px;
  }
  .tracker-card-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-left: auto;
    justify-content: flex-end;
  }
  .tracker-workflow-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .tracker-queue-toolbar {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) auto;
    gap: 10px;
    align-items: end;
    margin-bottom: 12px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid #14151b;
    background: #0b0c11;
  }
  .tracker-search-field {
    min-width: 0;
  }
  .tracker-search-input {
    width: 100%;
    min-height: 42px;
    background: #090a0f;
    border: 1px solid #1d1f28;
    border-radius: 8px;
    padding: 10px 12px;
    color: #d4d4da;
    font-size: 12px;
    font-family: 'JetBrains Mono', monospace;
  }
  .tracker-queue-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  @media (max-width: 768px) {
    .tracker-header {
      padding: 18px 16px 16px;
    }
    .tracker-body {
      padding: 16px 16px 32px;
    }
    .tracker-header-top {
      grid-template-columns: 1fr;
    }
    .tracker-header-actions {
      justify-content: flex-start;
    }
    .tracker-header-actions .tracker-action-button {
      flex: 1 1 160px;
      justify-content: center;
    }
    .tracker-header-identity {
      align-items: flex-start;
    }
    .tracker-stats-strip {
      flex-wrap: nowrap;
      overflow-x: auto;
      padding-bottom: 4px;
      gap: 14px;
    }
    .tracker-stats-strip > * {
      flex: 0 0 auto;
    }
    .tracker-message {
      flex-direction: column;
    }
    .tracker-card-footer {
      flex-direction: column;
      align-items: stretch;
    }
    .tracker-card-meta,
    .tracker-card-actions {
      width: 100%;
    }
    .tracker-card-meta {
      flex: 0 1 auto;
    }
    .tracker-card-actions {
      margin-left: 0;
      justify-content: stretch;
    }
    .tracker-card-actions > button {
      flex: 1 1 140px;
    }
    .tracker-workflow-actions > button {
      flex: 1 1 180px;
    }
    .tracker-workflow-actions > span {
      width: 100%;
    }
    .tracker-queue-toolbar {
      grid-template-columns: 1fr;
    }
    .tracker-queue-actions {
      justify-content: stretch;
    }
    .tracker-queue-actions > button {
      flex: 1 1 140px;
    }
    .tracker-shell button,
    .tracker-shell input,
    .tracker-shell textarea,
    .tracker-shell select {
      min-height: 44px !important;
    }
    .tracker-shell input,
    .tracker-shell textarea,
    .tracker-shell select {
      font-size: 16px !important;
    }
  }
`;

function formatConfidence(confidence) {
  const value = Number(confidence || 0);
  return `${Math.round(value * 100)}%`;
}

function formatReviewDate(reviewedAt) {
  return reviewedAt ? shortDate(reviewedAt) || "reviewed" : null;
}

function buildQueueSnapshot(prs) {
  return sortPRs(prs || []).map((pr) => [
    `#${pr.pr_number} ${pr.title}`,
    `URL: ${pr.url}`,
    `Category: ${pr.category}`,
    `Impact: ${pr.impact}`,
    `Feature: ${pr.is_feature ? "yes" : "no"}`,
    `Confidence: ${formatConfidence(pr.confidence)}`,
    `Merged: ${pr.merged_at || "unknown"}`,
    `Summary: ${pr.summary || "none"}`,
    `Key paths: ${(pr.key_paths || []).join(", ") || "none"}`,
  ].join("\n")).join("\n\n");
}

async function copyToClipboard(text) {
  let clipboardError = null;

  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }

  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    throw clipboardError || new Error("Unable to access clipboard.");
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "absolute";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();

    const copied = document.execCommand("copy");
    if (!copied) {
      throw clipboardError || new Error("Unable to access clipboard.");
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeStoredNumberArray(values) {
  return Array.isArray(values)
    ? values.map((value) => Number(value)).filter((value) => Number.isInteger(value))
    : [];
}

function sanitizeStoredRecords(values) {
  return Array.isArray(values)
    ? values
      .filter((record) => isPlainObject(record) && Number.isInteger(Number(record.pr_number)))
      .map((record) => ({
        ...record,
        pr_number: Number(record.pr_number),
        title: typeof record.title === "string" && record.title.trim()
          ? record.title
          : `PR #${Number(record.pr_number)}`,
        author: typeof record.author === "string" && record.author.trim() ? record.author : "unknown",
        labels: Array.isArray(record.labels) ? record.labels.filter((label) => typeof label === "string" && label) : [],
        key_paths: Array.isArray(record.key_paths) ? record.key_paths.filter((path) => typeof path === "string" && path) : [],
        file_paths: Array.isArray(record.file_paths) ? record.file_paths.filter((path) => typeof path === "string" && path) : [],
        category: VALID_CATEGORIES.has(record.category) ? record.category : "Other",
        impact: VALID_IMPACTS.has(record.impact) ? record.impact : "low",
        summary: typeof record.summary === "string" && record.summary.trim()
          ? record.summary
          : (typeof record.title === "string" && record.title.trim() ? record.title : `PR #${Number(record.pr_number)}`),
        is_feature: Boolean(record.is_feature),
        confidence: Number.isFinite(Number(record.confidence))
          ? Math.min(1, Math.max(0, Number(record.confidence)))
          : 0.5,
      }))
    : [];
}

function sanitizeReviewedMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).filter(([key, reviewedAt]) => {
      if (!/^\d+$/.test(key)) return false;
      return typeof reviewedAt === "string" && !Number.isNaN(new Date(reviewedAt).getTime());
    })
  );
}

function sanitizeOverrideMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, override]) => {
      if (!/^\d+$/.test(key) || !isPlainObject(override)) return [];

      const next = {};
      if (VALID_CATEGORIES.has(override.category)) next.category = override.category;
      if (VALID_IMPACTS.has(override.impact)) next.impact = override.impact;

      return Object.keys(next).length ? [[key, next]] : [];
    })
  );
}

function sanitizeScanHistory(value) {
  return Array.isArray(value)
    ? value
      .filter((entry) => isPlainObject(entry) && typeof entry.scanned_at === "string")
      .map((entry) => ({
        ...entry,
        new_pr_numbers: sanitizeStoredNumberArray(entry.new_pr_numbers),
        updated_pr_numbers: sanitizeStoredNumberArray(entry.updated_pr_numbers),
      }))
    : [];
}

function sanitizeStoredSettings(storedSettings) {
  const safeSettings = isPlainObject(storedSettings) ? storedSettings : {};

  return {
    ...DEFAULT_SETTINGS,
    useFixtures: Boolean(safeSettings.useFixtures),
  };
}

function buildPersistedSettings(settings) {
  // GitHub tokens stay in React state/refs for the current tab only.
  // Any storage write intentionally strips them back out.
  return {
    useFixtures: Boolean(settings?.useFixtures),
  };
}

function parseStoredDate(value) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateTime(dateLike) {
  const date = new Date(dateLike || "");
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function ageInHours(dateLike, now = new Date()) {
  const date = new Date(dateLike || "");
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, (now.getTime() - date.getTime()) / 3_600_000);
}

function formatAge(hours) {
  if (!Number.isFinite(hours)) return "unknown";
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

function buildScheduledArtifactErrorMessage(message, hasToken) {
  const detail = String(message || "");

  if (/not found/i.test(detail)) {
    return hasToken
      ? "Scheduled scan artifact was not found on the scan-data branch yet."
      : "Scheduled scan artifact is unavailable. Add a GitHub token if this repo is private or if scan-data has not been initialized yet.";
  }

  if (/rate limit/i.test(detail)) {
    return `Scheduled scan artifact could not be loaded because ${detail}`;
  }

  return `Scheduled scan artifact could not be loaded: ${detail || "unknown error"}`;
}

function ToggleSwitch({
  checked,
  onClick,
  label,
  describedBy,
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onClick}
      style={{
        width: 64,
        height: 44,
        borderRadius: CONTROL_RADIUS,
        background: checked ? "#fb542b" : "#1a1a20",
        border: checked ? "1px solid #fb542b" : "1px solid #232530",
        cursor: "pointer",
        position: "relative",
        padding: 0,
        flexShrink: 0,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 4,
          left: checked ? 26 : 4,
          width: 34,
          height: 34,
          borderRadius: "50%",
          background: "#fff",
          transition: "left 0.15s ease",
          boxShadow: "0 2px 10px rgba(0, 0, 0, 0.24)",
        }}
      />
    </button>
  );
}

function ScheduledScanCard({
  artifact,
  status,
  errorMessage,
}) {
  const latestRun = artifact?.generated_at || artifact?.latest_scan?.scan_at;
  const latestRunText = formatDateTime(latestRun);
  const mergedSinceText = formatDateTime(artifact?.merged_since);
  const artifactAgeHours = ageInHours(latestRun);
  const artifactStale = Number.isFinite(artifactAgeHours) && artifactAgeHours > 36;
  const newCount = artifact?.latest_scan?.new_pr_numbers?.length || 0;
  const updatedCount = artifact?.latest_scan?.updated_pr_numbers?.length || 0;
  const warningMessages = uniqMessages([
    ...(artifactStale ? [`Scheduled scan artifact is ${formatAge(artifactAgeHours)} old.`] : []),
    ...(artifact?.checkpoint_blocked_reasons || []),
    ...(artifact?.warnings || []),
  ]);

  let body;
  if (status === "loading") {
    body = (
      <div role="status" aria-live="polite" style={{ fontSize: 12, color: "#a0acbd", lineHeight: 1.6 }}>
        Loading the latest scheduled scan artifact from <code>{SCHEDULED_SCAN_BRANCH}</code>...
      </div>
    );
  } else if (status === "error") {
    body = (
      <div role="alert" style={{ fontSize: 12, color: "#ffcf9e", lineHeight: 1.6 }}>
        {errorMessage}
      </div>
    );
  } else if (artifact) {
    body = (
      <>
        <div style={{
          display: "flex",
          gap: 14,
          flexWrap: "wrap",
          marginBottom: 10,
        }}>
          {[
            { label: "Latest scheduled run", value: latestRunText || "unknown" },
            { label: "Artifact age", value: formatAge(artifactAgeHours) },
            { label: "New since last successful scan", value: String(newCount) },
            { label: "Updated PRs", value: String(updatedCount) },
            { label: "Warnings", value: String(warningMessages.length) },
          ].map((stat) => (
            <div key={stat.label} style={{ minWidth: 120 }}>
              <div style={{
                fontSize: 10,
                color: "#93a9c3",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                fontFamily: "'JetBrains Mono', monospace",
                marginBottom: 4,
              }}>
                {stat.label}
              </div>
              <div style={{
                color: "#d3e5ff",
                fontSize: 13,
                fontWeight: 600,
              }}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: warningMessages.length ? 10 : 0 }}>
          <span style={{
            fontSize: 10,
            color: artifact.checkpoint_advanced ? "#bff2cb" : "#ffd8a8",
            background: artifact.checkpoint_advanced ? "#16311f" : "#2a170e",
            border: `1px solid ${artifact.checkpoint_advanced ? "#21432f" : "#4b2f12"}`,
            padding: "4px 8px",
            borderRadius: 999,
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            {artifact.checkpoint_advanced ? "checkpoint advanced" : "checkpoint held"}
          </span>
          {mergedSinceText && (
            <span style={{
              fontSize: 10,
              color: "#7e93ae",
              fontFamily: "'JetBrains Mono', monospace",
            }}>
              merged since {mergedSinceText}
            </span>
          )}
        </div>

        {warningMessages.length > 0 && (
          <div aria-live="polite" style={{
            display: "grid",
            gap: 8,
          }}>
            {warningMessages.map((warning) => (
              <div
                key={warning}
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #4b2f12",
                  background: "#191108",
                  color: "#ffcf9e",
                  fontSize: 11,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {warning}
              </div>
            ))}
          </div>
        )}
      </>
    );
  } else {
    body = (
      <div style={{ fontSize: 12, color: "#8a8b96", lineHeight: 1.6 }}>
        No scheduled scan artifact is available yet.
      </div>
    );
  }

  return (
    <section aria-labelledby="scheduled-scan-artifact-heading" style={{
      marginTop: 14,
      padding: "12px 14px",
      borderRadius: PANEL_RADIUS,
      border: "1px solid #1c3148",
      background: "linear-gradient(180deg, #0d1420 0%, #0a0d12 100%)",
    }}>
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        alignItems: "center",
        flexWrap: "wrap",
        marginBottom: 8,
      }}>
        <div style={{
          fontSize: 11,
          color: "#9db5d9",
          fontFamily: "'JetBrains Mono', monospace",
        }}>
          <h2 id="scheduled-scan-artifact-heading" style={{ margin: 0, fontSize: "inherit", fontWeight: 600 }}>
          Scheduled Scan Artifact
          </h2>
        </div>
        <div style={{
          fontSize: 10,
          color: "#93a9c3",
          fontFamily: "'JetBrains Mono', monospace",
        }}>
          {SCHEDULED_SCAN_BRANCH}/{SCHEDULED_SCAN_ARTIFACT_PATH}
        </div>
      </div>
      {body}
    </section>
  );
}

function RatePill({ label, bucket }) {
  if (!bucket) return null;

  const warning = bucket.remaining <= Math.max(3, Math.round(bucket.limit * 0.15));
  return (
    <div style={{
      padding: "6px 10px",
      borderRadius: 999,
      border: `1px solid ${warning ? "#6d3a24" : "#1a1b22"}`,
      background: warning ? "#20120d" : "#101116",
      color: warning ? "#ffb086" : "#60606d",
      fontSize: 10,
      fontFamily: "'JetBrains Mono', monospace",
      display: "flex",
      alignItems: "center",
      gap: 6,
    }}>
      <span>{label}</span>
      <strong style={{ color: warning ? "#ffcfba" : "#d4d4da" }}>{bucket.remaining}</strong>
      <span>/ {bucket.limit}</span>
    </div>
  );
}

function WorkflowPill() {
  return (
    <div style={{
      padding: "6px 10px",
      borderRadius: 999,
      border: "1px solid #21432f",
      background: "#0f1c15",
      color: "#9be7b2",
      fontSize: 10,
      fontFamily: "'JetBrains Mono', monospace",
      display: "flex",
      alignItems: "center",
      gap: 6,
    }}>
      <span>workflow</span>
      <strong style={{ color: "#d6ffe1" }}>Leo assisted</strong>
    </div>
  );
}

function OverrideChooser({ field, options, selected, onPick, onClear }) {
  return (
    <div role="group" aria-label={`Choose a ${field} override`} style={{
      marginTop: 8,
      padding: 10,
      borderRadius: 8,
      background: "#0a0b10",
      border: "1px solid #171821",
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
    }}>
      {options.map((option) => (
        <button
          type="button"
          key={option}
          onClick={() => onPick(option)}
          aria-pressed={selected === option}
          style={{
            padding: "8px 10px",
            minHeight: 40,
            borderRadius: CONTROL_RADIUS,
            border: selected === option ? "1px solid #fb542b" : "1px solid #20222c",
            background: selected === option ? "#2a150e" : "#101116",
            color: selected === option ? "#ffb086" : "#8e8e98",
            cursor: "pointer",
            fontSize: 10,
            fontFamily: "'JetBrains Mono', monospace",
          }}
        >
          {option}
        </button>
      ))}
      <button
        type="button"
        onClick={onClear}
        style={{
          padding: "8px 10px",
          minHeight: 40,
          borderRadius: CONTROL_RADIUS,
          border: "1px solid #20222c",
          background: "transparent",
          color: "#666",
          cursor: "pointer",
          fontSize: 10,
          fontFamily: "'JetBrains Mono', monospace",
        }}
      >
        clear {field}
      </button>
    </div>
  );
}

function SettingsPanel({
  panelId,
  settings,
  draftToken,
  tokenStatusMessage,
  tokenAction,
  setDraftToken,
  onSaveToken,
  onClearToken,
  onToggleFixtures,
  onClose,
}) {
  const fixtureDescriptionId = "fixture-mode-description";
  const tokenHelpId = "github-token-help";

  return (
    <section id={panelId} aria-labelledby="settings-heading" style={{
      marginTop: 14,
      padding: 14,
      borderRadius: PANEL_RADIUS,
      background: "#0b0c11",
      border: "1px solid #171821",
      display: "grid",
      gap: 12,
    }}>
      <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}>
        <h2 id="settings-heading" style={{ margin: 0, fontSize: 13, color: "#f4f7fb" }}>
          Settings
        </h2>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: CONTROL_PADDING,
            minHeight: 40,
            borderRadius: CONTROL_RADIUS,
            border: "1px solid #1d1f28",
            background: "transparent",
            color: "#a6a7b3",
            cursor: "pointer",
            fontSize: 11,
            fontFamily: "'JetBrains Mono', monospace",
          }}
        >
          close settings
        </button>
      </div>

      <div>
        <label
          htmlFor="github-token-input"
          style={{ display: "block", fontSize: 11, color: "#c8ced8", fontFamily: "'JetBrains Mono', monospace", marginBottom: 6 }}
        >
          Optional GitHub token
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            id="github-token-input"
            type="password"
            autoComplete="off"
            value={draftToken}
            onInput={(event) => setDraftToken(event.currentTarget.value)}
            onChange={(event) => setDraftToken(event.target.value)}
            placeholder="Paste a PAT for higher GitHub limits"
            aria-describedby={tokenHelpId}
            style={{
              flex: "1 1 280px",
              minWidth: 220,
              background: "#090a0f",
              border: "1px solid #1d1f28",
              borderRadius: 8,
              padding: "10px 12px",
              color: "#d4d4da",
              fontSize: 12,
              fontFamily: "'JetBrains Mono', monospace",
            }}
          />
          <button
            type="button"
            onClick={onSaveToken}
            disabled={tokenAction === "saving" || tokenAction === "clearing"}
            style={{
              padding: "10px 12px",
              minHeight: 40,
              borderRadius: 8,
              border: "1px solid #2b1a11",
              background: tokenAction === "saving" ? "#2a150e" : "#fb542b22",
              color: "#ffb086",
              cursor: tokenAction ? "not-allowed" : "pointer",
              fontSize: 11,
              fontFamily: "'JetBrains Mono', monospace",
            }}
          >
            {tokenAction === "saving" ? "saving..." : "save token"}
          </button>
          <button
            type="button"
            onClick={onClearToken}
            disabled={tokenAction === "saving" || tokenAction === "clearing"}
            style={{
              padding: "10px 12px",
              minHeight: 40,
              borderRadius: 8,
              border: "1px solid #1d1f28",
              background: "transparent",
              color: "#a6a7b3",
              cursor: tokenAction ? "not-allowed" : "pointer",
              fontSize: 11,
              fontFamily: "'JetBrains Mono', monospace",
            }}
          >
            {tokenAction === "clearing" ? "clearing..." : "clear"}
          </button>
        </div>
        <p id={tokenHelpId} style={{
          margin: "8px 0 0",
          color: "#a0a7b4",
          fontSize: 11,
          lineHeight: 1.5,
          fontFamily: "'JetBrains Mono', monospace",
        }}>
          Kept only in this tab and sent only to GitHub API requests. It is cleared on reload so tokens are not left behind in browser storage. The same token also lets the app read scheduled scan artifacts from the <code>{SCHEDULED_SCAN_BRANCH}</code> branch when the repo is private.
        </p>
        {tokenStatusMessage && (
          <p
            role="status"
            aria-live="polite"
            style={{
              margin: "8px 0 0",
              color: tokenAction ? "#ffd6ad" : "#bff2cb",
              fontSize: 11,
              lineHeight: 1.5,
              fontFamily: "'JetBrains Mono', monospace",
            }}
          >
            {tokenStatusMessage}
          </p>
        )}
      </div>

      <div>
        <div>
          <div style={{ fontSize: 11, color: "#c8ced8", fontFamily: "'JetBrains Mono', monospace", marginBottom: 6 }}>
            Brave Leo workflow
          </div>
          <div style={{ fontSize: 12, color: "#a0a7b4", lineHeight: 1.6 }}>
            Scan first, select the PRs you care about, use the copy actions, then paste the generated prompt into Brave Leo for review or X-post drafting.
          </div>
        </div>
      </div>

      <div style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        justifyContent: "space-between",
        flexWrap: "wrap",
      }}>
        <div>
          <div style={{ fontSize: 11, color: "#c8ced8", fontFamily: "'JetBrains Mono', monospace" }}>
            Fixture mode
          </div>
          <div id={fixtureDescriptionId} style={{ fontSize: 12, color: "#a0a7b4", marginTop: 4 }}>
            Load bundled GitHub-style responses so we can exercise merge, filters, Leo prompts, and overrides without hitting live APIs.
          </div>
        </div>
        <ToggleSwitch
          checked={settings.useFixtures}
          onClick={onToggleFixtures}
          label="Fixture mode"
          describedBy={fixtureDescriptionId}
        />
      </div>
    </section>
  );
}

const PRCard = memo(function PRCard({
  pr,
  unread,
  starred,
  selected,
  inLatestScan,
  reviewedAt,
  editingPrNumber,
  editingField,
  onStartOverride,
  onCommitOverride,
  onClearOverride,
  onDismiss,
  onStar,
  onToggleSelect,
  onToggleReviewed,
}) {
  const categoryMeta = CATEGORY_META[pr.category] || CATEGORY_META.Other;
  const impactMeta = IMPACT_META[pr.impact] || IMPACT_META.low;
  const lowConfidence = isLowConfidence(pr);
  const reviewedLabel = formatReviewDate(reviewedAt);
  const isEditingCategory = editingPrNumber === pr.pr_number && editingField === "category";
  const isEditingImpact = editingPrNumber === pr.pr_number && editingField === "impact";
  const activeOverrideField = isEditingCategory ? "category" : isEditingImpact ? "impact" : null;

  return (
    <article style={{
      background: "#0d0e12",
      border: `1px solid ${inLatestScan ? "#fb542b33" : "#15161d"}`,
      borderRadius: PANEL_RADIUS,
      padding: "14px 16px",
      borderLeft: pr.is_feature ? "3px solid #fb542b" : `3px solid ${categoryMeta.color}33`,
    }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{
          width: 30,
          height: 30,
          background: categoryMeta.bg,
          border: `1px solid ${categoryMeta.color}22`,
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 14,
          flexShrink: 0,
        }}>
          {categoryMeta.icon}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
            {inLatestScan && (
              <span style={{
                fontSize: 9,
                fontWeight: 700,
                color: "#111",
                background: "#fb542b",
                padding: "2px 6px",
                borderRadius: 999,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                SINCE LAST SCAN
              </span>
            )}
            {unread && (
              <span style={{
                fontSize: 9,
                fontWeight: 700,
                color: "#07110b",
                background: "#2ecc71",
                padding: "2px 6px",
                borderRadius: 999,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                UNREAD
              </span>
            )}
            {pr.has_manual_override && (
              <span style={{
                fontSize: 9,
                fontWeight: 700,
                color: "#201300",
                background: "#ffa94d",
                padding: "2px 6px",
                borderRadius: 999,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                MANUAL
              </span>
            )}
            {reviewedLabel && (
              <span style={{
                fontSize: 9,
                fontWeight: 700,
                color: "#0d150f",
                background: "#8ce99a",
                padding: "2px 6px",
                borderRadius: 999,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                REVIEWED
              </span>
            )}
            {lowConfidence && (
              <span style={{
                fontSize: 9,
                fontWeight: 700,
                color: "#2a1700",
                background: "#ffd8a8",
                padding: "2px 6px",
                borderRadius: 999,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                LOW CONF
              </span>
            )}
            <button
              type="button"
              aria-label={`Edit category for PR ${pr.pr_number}`}
              title="Edit category override"
              aria-expanded={isEditingCategory}
              onClick={() => onStartOverride(pr.pr_number, "category")}
              style={{
                border: `1px dashed ${categoryMeta.color}66`,
                cursor: "pointer",
                fontSize: 9,
                fontWeight: 700,
                color: categoryMeta.color,
                background: "#0d0f14",
                padding: "6px 9px",
                minHeight: 32,
                borderRadius: CONTROL_RADIUS,
                fontFamily: "'JetBrains Mono', monospace",
                textTransform: "none",
              }}
            >
              category · {pr.category}
            </button>
            <button
              type="button"
              aria-label={`Edit impact for PR ${pr.pr_number}`}
              title="Edit impact override"
              aria-expanded={isEditingImpact}
              onClick={() => onStartOverride(pr.pr_number, "impact")}
              style={{
                border: `1px dashed ${impactMeta.color}66`,
                cursor: "pointer",
                fontSize: 9,
                fontWeight: 700,
                color: impactMeta.color,
                background: "#0d0f14",
                padding: "6px 9px",
                minHeight: 32,
                borderRadius: CONTROL_RADIUS,
                fontFamily: "'JetBrains Mono', monospace",
              }}
            >
              impact · {impactMeta.label}
            </button>
            <span style={{ fontSize: 9, color: lowConfidence ? "#ffd8a8" : "#8f96a4", fontFamily: "'JetBrains Mono', monospace" }}>
              conf {formatConfidence(pr.confidence)}
            </span>
            {pr.milestone && (
              <span style={{ fontSize: 9, color: "#8f96a4", fontFamily: "'JetBrains Mono', monospace" }}>
                {pr.milestone}
              </span>
            )}
          </div>

          <a
            href={pr.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "block",
              fontSize: 14,
              fontWeight: 600,
              color: "#d8d8df",
              textDecoration: "none",
              lineHeight: 1.35,
              marginBottom: 5,
              overflowWrap: "anywhere",
            }}
          >
            <span style={{ color: "#555660", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
              #{pr.pr_number}
            </span>{" "}
            {pr.title}
          </a>

          <p style={{
            margin: 0,
            fontSize: 12,
            color: "#8a8b96",
            lineHeight: 1.55,
          }}>
            {pr.summary}
          </p>

          {(isEditingCategory || isEditingImpact) && (
            <OverrideChooser
              field={activeOverrideField}
              options={activeOverrideField === "category" ? Object.keys(CATEGORY_META) : Object.keys(IMPACT_META)}
              selected={activeOverrideField === "category" ? pr.manual_override?.category || pr.category : pr.manual_override?.impact || pr.impact}
              onPick={(value) => onCommitOverride(pr.pr_number, activeOverrideField, value)}
              onClear={() => onClearOverride(pr.pr_number, activeOverrideField)}
            />
          )}

          <div className="tracker-card-footer">
            <div className="tracker-card-meta">
              <span style={{ ...SMALL_META_TEXT_STYLE, color: "#a0a7b4" }}>
                @{pr.author}
              </span>
              <span style={SMALL_META_TEXT_STYLE}>
                merged {pr.merged_at || "unknown"}
              </span>
              <span style={SMALL_META_TEXT_STYLE}>
                first seen {shortDate(pr.first_seen_at) || pr.merged_at || "unknown"}
              </span>
              {reviewedLabel && (
                <span style={SMALL_META_TEXT_STYLE}>
                  reviewed {reviewedLabel}
                </span>
              )}
              {Number.isFinite(pr.changed_files_count) && (
                <span style={SMALL_META_TEXT_STYLE}>
                  {pr.changed_files_count} files
                </span>
              )}
            </div>
            <div className="tracker-card-actions">
              <button
                type="button"
                onClick={() => onToggleSelect(pr.pr_number)}
                style={{
                  fontSize: 10,
                  color: selected ? "#111" : "#80808c",
                  background: selected ? "#ffd166" : "none",
                  border: selected ? "1px solid #ffd166" : "1px solid #1e1f26",
                  padding: CONTROL_PADDING,
                  minHeight: 40,
                  borderRadius: CONTROL_RADIUS,
                  cursor: "pointer",
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {selected ? "selected" : "select"}
              </button>
              <button
                type="button"
                aria-label={starred ? `Unstar PR ${pr.pr_number}` : `Star PR ${pr.pr_number}`}
                onClick={() => onStar(pr.pr_number)}
                style={{
                  background: "#101116",
                  border: "1px solid #1e1f26",
                  cursor: "pointer",
                  fontSize: 18,
                  width: 40,
                  height: 40,
                  borderRadius: CONTROL_RADIUS,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: starred ? "#fb542b" : "#3a3b45",
                }}
              >
                {starred ? "\u2605" : "\u2606"}
              </button>
              <button
                type="button"
                onClick={() => onToggleReviewed(pr.pr_number)}
                style={{
                  fontSize: 10,
                  color: reviewedLabel ? "#8ce99a" : "#80808c",
                  background: "none",
                  border: "1px solid #1e1f26",
                  padding: CONTROL_PADDING,
                  minHeight: 40,
                  borderRadius: CONTROL_RADIUS,
                  cursor: "pointer",
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {reviewedLabel ? "unreview" : "review"}
              </button>
              {unread && (
                <button
                  type="button"
                  onClick={() => onDismiss(pr.pr_number)}
                  style={{
                    fontSize: 10,
                    color: "#80808c",
                    background: "none",
                    border: "1px solid #1e1f26",
                    padding: CONTROL_PADDING,
                    minHeight: 40,
                    borderRadius: CONTROL_RADIUS,
                    cursor: "pointer",
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  dismiss
                </button>
              )}
            </div>
          </div>

          {((pr.labels || []).length > 0 || (pr.key_paths || []).length > 0) && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 9 }}>
              {(pr.labels || []).slice(0, 3).map((label) => (
                <span
                  key={label}
                  style={{
                    fontSize: 9,
                    color: "#9ca3b0",
                    background: "#111217",
                    padding: "2px 6px",
                    borderRadius: CONTROL_RADIUS,
                    fontFamily: "'JetBrains Mono', monospace",
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                    maxWidth: "100%",
                  }}
                >
                  {label}
                </span>
              ))}
              {(pr.key_paths || []).slice(0, 3).map((path) => (
                <span
                  key={path}
                  style={{
                    fontSize: 9,
                    color: "#9db5d9",
                    background: "#0e1420",
                    padding: "2px 6px",
                    borderRadius: CONTROL_RADIUS,
                    fontFamily: "'JetBrains Mono', monospace",
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                    maxWidth: "100%",
                  }}
                >
                  {path}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
});

function FilterPill({ label, active, color, count, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        padding: CONTROL_PADDING,
        minHeight: 40,
        borderRadius: CONTROL_RADIUS,
        border: active ? `1px solid ${color}` : "1px solid #1b1c23",
        background: active ? `${color}18` : "transparent",
        color: active ? color : "#a0a7b4",
        fontSize: 11,
        cursor: "pointer",
        fontFamily: "'JetBrains Mono', monospace",
        display: "flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <span>{label}</span>
      {count > 0 && (
        <span style={{
          minWidth: 18,
          height: 18,
          borderRadius: 999,
          background: active ? color : "#181920",
          color: active ? "#111" : "#9b9ba7",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 10,
          fontWeight: 700,
        }}>
          {count}
        </span>
      )}
    </button>
  );
}

function uniqMessages(messages) {
  return [...new Set((messages || []).filter(Boolean))];
}

export default function BraveNightlyTracker() {
  const [records, setRecords] = useState([]);
  const [seen, setSeen] = useState(new Set());
  const [starred, setStarred] = useState(new Set());
  const [selected, setSelected] = useState(new Set());
  const [reviewed, setReviewed] = useState({});
  const [overrides, setOverrides] = useState({});
  const [scanHistory, setScanHistory] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [draftToken, setDraftToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [clipboardMessage, setClipboardMessage] = useState("");
  const [manualCopyText, setManualCopyText] = useState("");
  const [tokenStatusMessage, setTokenStatusMessage] = useState("");
  const [tokenAction, setTokenAction] = useState("");
  const [lastFetch, setLastFetch] = useState(null);
  const [scheduledArtifact, setScheduledArtifact] = useState(null);
  const [scheduledArtifactStatus, setScheduledArtifactStatus] = useState("idle");
  const [scheduledArtifactError, setScheduledArtifactError] = useState("");
  const [filter, setFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [hideNoise, setHideNoise] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [editingOverride, setEditingOverride] = useState(null);
  const [rateLimits, setRateLimits] = useState(null);
  const [init, setInit] = useState(false);
  const mountRef = useRef(true);
  const scanInFlightRef = useRef(false);
  const tokenRef = useRef("");
  const recordsRef = useRef(records);
  const seenRef = useRef(seen);
  const starredRef = useRef(starred);
  const reviewedRef = useRef(reviewed);
  const overridesRef = useRef(overrides);
  const scanHistoryRef = useRef(scanHistory);
  const settingsRef = useRef(settings);
  const filteredPRNumbersRef = useRef([]);
  const manualCopyRef = useRef(null);

  const token = settings.githubToken?.trim() || "";

  useEffect(() => { tokenRef.current = token; }, [token]);
  useEffect(() => { recordsRef.current = records; }, [records]);
  useEffect(() => { seenRef.current = seen; }, [seen]);
  useEffect(() => { starredRef.current = starred; }, [starred]);
  useEffect(() => { reviewedRef.current = reviewed; }, [reviewed]);
  useEffect(() => { overridesRef.current = overrides; }, [overrides]);
  useEffect(() => { scanHistoryRef.current = scanHistory; }, [scanHistory]);
  useEffect(() => { settingsRef.current = settings; }, [settings]);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let styleElement = document.getElementById(TRACKER_STYLE_ELEMENT_ID);

    if (!styleElement) {
      styleElement = document.createElement("style");
      styleElement.id = TRACKER_STYLE_ELEMENT_ID;
      styleElement.textContent = TRACKER_GLOBAL_STYLES;
      document.head.appendChild(styleElement);
    }

    return undefined;
  }, []);

  const updateRateLimitBucket = useCallback((bucket) => {
    if (!bucket || !mountRef.current) return;
    setRateLimits((current) => ({
      ...(current || {}),
      [bucket.resource]: {
        ...(current?.[bucket.resource] || {}),
        ...bucket,
      },
    }));
  }, []);

  const pushWarnings = useCallback((messages) => {
    setWarnings((current) => uniqMessages([
      ...current,
      ...(Array.isArray(messages) ? messages : [messages]),
    ]));
  }, []);

  const replaceWarnings = useCallback((messages) => {
    setWarnings(uniqMessages(Array.isArray(messages) ? messages : [messages]));
  }, []);

  const dismissWarning = useCallback((warningToRemove) => {
    setWarnings((current) => current.filter((warning) => warning !== warningToRemove));
  }, []);

  const persistJson = useCallback(async (key, value, failureMessage) => {
    const result = await storageSetJSON(key, value);
    if (!result?.ok && failureMessage) pushWarnings(failureMessage);
    return result;
  }, [pushWarnings]);

  const refreshRateLimits = useCallback(async (
    overrideToken = tokenRef.current,
    useFixturesOverride = settingsRef.current.useFixtures
  ) => {
    if (useFixturesOverride) {
      setRateLimits({
        core: { limit: 9999, remaining: 9999, reset_at: null },
        search: { limit: 9999, remaining: 9999, reset_at: null },
      });
      return { ok: true };
    }

    setRateLimits(null);
    try {
      const payload = await fetchGitHubJson("/rate_limit", {
        token: overrideToken,
        onRateLimit: updateRateLimitBucket,
        explicitResource: "core",
      });
      if (mountRef.current) setRateLimits(payload.resources || null);
      return { ok: true };
    } catch (error) {
      console.warn("Failed to refresh GitHub rate limits:", error?.message || error);
      return { ok: false, error };
    }
  }, [updateRateLimitBucket]);

  useEffect(() => {
    mountRef.current = true;

    (async () => {
      const [
        cachedRecords,
        seenRecords,
        starredRecords,
        reviewedMap,
        overrideMap,
        history,
        storedSettings,
        storedToken,
        lastFetchValue,
      ] = await Promise.all([
        storageGetJSON(STORAGE_KEYS.cache, []),
        storageGetJSON(STORAGE_KEYS.seen, []),
        storageGetJSON(STORAGE_KEYS.starred, []),
        storageGetJSON(STORAGE_KEYS.reviewed, {}),
        storageGetJSON(STORAGE_KEYS.overrides, {}),
        storageGetJSON(STORAGE_KEYS.scanHistory, []),
        storageGetJSON(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
        // Legacy migration only: newer builds scrub this key and keep tokens in-memory.
        storageGetJSON(STORAGE_KEYS.githubToken, ""),
        storageGetJSON(STORAGE_KEYS.lastFetch, null),
      ]);

      const nextSettings = sanitizeStoredSettings(storedSettings);
      const hadLegacyStoredToken = typeof storedToken === "string" && storedToken.trim().length > 0;
      const hadLegacyTokenInSettings = typeof storedSettings?.githubToken === "string"
        && storedSettings.githubToken.trim().length > 0;

      if (!mountRef.current) return;
      setRecords(sanitizeStoredRecords(cachedRecords));
      setSeen(new Set(sanitizeStoredNumberArray(seenRecords)));
      setStarred(new Set(sanitizeStoredNumberArray(starredRecords)));
      setReviewed(sanitizeReviewedMap(reviewedMap));
      setOverrides(sanitizeOverrideMap(overrideMap));
      setScanHistory(sanitizeScanHistory(history));
      setSettings(nextSettings);
      setDraftToken(nextSettings.githubToken || "");
      setLastFetch(parseStoredDate(lastFetchValue));
      setInit(true);

      if (hadLegacyStoredToken || hadLegacyTokenInSettings) {
        const cleanupResults = await Promise.all([
          storageRemove(STORAGE_KEYS.githubToken),
          storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings)),
        ]);

        if (!mountRef.current) return;

        if (!cleanupResults[0]?.ok || !cleanupResults[1]?.ok) {
          pushWarnings("Found a legacy saved GitHub token but could not fully scrub it from browser storage.");
        } else {
          pushWarnings("Removed a previously persisted GitHub token from browser storage. Tokens are now kept only for the current tab session.");
        }
      }
    })();

    return () => { mountRef.current = false; };
  }, [pushWarnings]);

  useEffect(() => {
    if (!init) return;
    void refreshRateLimits(tokenRef.current, settings.useFixtures);
  }, [init, settings.useFixtures, refreshRateLimits]);

  useEffect(() => {
    if (!init) return undefined;

    let cancelled = false;
    setScheduledArtifactStatus("loading");
    setScheduledArtifactError("");

    (async () => {
      try {
        const nextArtifact = settings.useFixtures
          ? await (async () => {
            const { loadMockScheduledScanArtifact } = await import("./lib/mock-data.js");
            return loadMockScheduledScanArtifact();
          })()
          : await fetchRepoJsonFile({
            owner: GITHUB_OWNER,
            repo: GITHUB_REPO,
            path: SCHEDULED_SCAN_ARTIFACT_PATH,
            ref: SCHEDULED_SCAN_BRANCH,
            token,
            onRateLimit: updateRateLimitBucket,
          });

        if (cancelled || !mountRef.current) return;
        setScheduledArtifact(sanitizeScheduledScanArtifact(nextArtifact, {
          owner: GITHUB_OWNER,
          repo: GITHUB_REPO,
        }));
        setScheduledArtifactStatus("ready");
      } catch (artifactError) {
        if (cancelled || !mountRef.current) return;
        setScheduledArtifact(null);
        setScheduledArtifactStatus("error");
        setScheduledArtifactError(buildScheduledArtifactErrorMessage(artifactError?.message, Boolean(token)));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [init, settings.useFixtures, token, updateRateLimitBucket]);

  const effectivePRs = useMemo(
    () => sortPRs(applyOverrides(records, overrides)),
    [records, overrides]
  );

  const latestScan = useMemo(() => getLatestScan(scanHistory), [scanHistory]);
  const previousScan = useMemo(() => getPreviousScan(scanHistory), [scanHistory]);
  const latestScanNumbers = useMemo(() => new Set(latestScan?.new_pr_numbers || []), [latestScan]);

  const categoryNames = useMemo(
    () => [...new Set(effectivePRs.map((pr) => pr.category))].sort(),
    [effectivePRs]
  );

  useEffect(() => {
    const validStaticFilters = new Set([
      "all",
      "unread",
      "since-scan",
      "features",
      "reviewed",
      "starred",
      "low-confidence",
    ]);

    if (validStaticFilters.has(filter) || categoryNames.includes(filter)) return;
    setFilter("all");
  }, [categoryNames, filter]);

  const categoryCountMap = useMemo(() => {
    const counts = {};
    for (const pr of effectivePRs) {
      counts[pr.category] = (counts[pr.category] || 0) + 1;
    }
    return counts;
  }, [effectivePRs]);

  const {
    unreadCount,
    featureCount,
    reviewedCount,
    starredCount,
    sinceScanCount,
    lowConfidenceCount,
  } = useMemo(() => ({
    unreadCount: effectivePRs.filter((pr) => !seen.has(pr.pr_number)).length,
    featureCount: effectivePRs.filter((pr) => pr.is_feature).length,
    reviewedCount: effectivePRs.filter((pr) => Boolean(reviewed[String(pr.pr_number)])).length,
    starredCount: effectivePRs.filter((pr) => starred.has(pr.pr_number)).length,
    sinceScanCount: effectivePRs.filter((pr) => latestScanNumbers.has(pr.pr_number)).length,
    lowConfidenceCount: effectivePRs.filter((pr) => isLowConfidence(pr)).length,
  }), [effectivePRs, latestScanNumbers, reviewed, seen, starred]);

  const filteredPRs = useMemo(() => {
    let next = effectivePRs;
    if (filter === "unread") next = next.filter((pr) => !seen.has(pr.pr_number));
    else if (filter === "since-scan") next = next.filter((pr) => latestScanNumbers.has(pr.pr_number));
    else if (filter === "features") next = next.filter((pr) => pr.is_feature);
    else if (filter === "reviewed") next = next.filter((pr) => Boolean(reviewed[String(pr.pr_number)]));
    else if (filter === "starred") next = next.filter((pr) => starred.has(pr.pr_number));
    else if (filter === "low-confidence") next = next.filter((pr) => isLowConfidence(pr));
    else if (filter !== "all") next = next.filter((pr) => pr.category === filter);
    if (hideNoise) next = next.filter((pr) => pr.impact !== "noise");
    if (searchQuery.trim()) next = next.filter((pr) => prMatchesQuery(pr, searchQuery));
    return next;
  }, [effectivePRs, filter, hideNoise, latestScanNumbers, reviewed, searchQuery, seen, starred]);

  const visibleUnreadCount = useMemo(
    () => filteredPRs.filter((pr) => !seen.has(pr.pr_number)).length,
    [filteredPRs, seen]
  );

  useEffect(() => {
    filteredPRNumbersRef.current = filteredPRs.map((pr) => pr.pr_number);
  }, [filteredPRs]);

  const selectedPRs = useMemo(
    () => effectivePRs.filter((pr) => selected.has(pr.pr_number)),
    [effectivePRs, selected]
  );
  const selectedCount = selectedPRs.length;

  useEffect(() => {
    const availableNumbers = new Set(effectivePRs.map((pr) => pr.pr_number));
    setSelected((current) => {
      if (!current.size) return current;

      let changed = false;
      const next = new Set();

      current.forEach((prNumber) => {
        if (availableNumbers.has(prNumber)) next.add(prNumber);
        else changed = true;
      });

      return changed ? next : current;
    });
  }, [effectivePRs]);

  useEffect(() => {
    if (!clipboardMessage || typeof window === "undefined") return undefined;

    const timer = window.setTimeout(() => {
      if (mountRef.current) setClipboardMessage("");
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [clipboardMessage]);

  useEffect(() => {
    if (!tokenStatusMessage || tokenAction || typeof window === "undefined") return undefined;

    const timer = window.setTimeout(() => {
      if (mountRef.current) setTokenStatusMessage("");
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [tokenAction, tokenStatusMessage]);

  const doFetch = useCallback(async () => {
    if (scanInFlightRef.current) return;
    scanInFlightRef.current = true;
    setLoading(true);
    setError(null);
    replaceWarnings([]);

    try {
      const result = await runScan({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        existingRecords: recordsRef.current,
        scanHistory: scanHistoryRef.current,
        starred: [...starredRef.current],
        token: tokenRef.current,
        useFixtures: settingsRef.current.useFixtures,
        onPhase: (message) => {
          if (mountRef.current) setPhase(message);
        },
        onRateLimit: updateRateLimitBucket,
      });

      if (!mountRef.current) return;
      setRecords(result.mergedRecords);
      recordsRef.current = result.mergedRecords;
      setScanHistory(result.nextHistory);
      scanHistoryRef.current = result.nextHistory;
      setLastFetch(new Date(result.scanAt));

      const persistence = await Promise.all([
        storageSetJSON(STORAGE_KEYS.cache, result.mergedRecords),
        storageSetJSON(STORAGE_KEYS.scanHistory, result.nextHistory),
        storageSetJSON(STORAGE_KEYS.lastFetch, result.scanAt),
      ]);

      const persistenceWarnings = [];
      if (!persistence[0]?.ok) persistenceWarnings.push("Scan completed, but cached PR data may not persist across sessions.");
      if (!persistence[1]?.ok) persistenceWarnings.push("Scan history may not persist across sessions.");
      if (!persistence[2]?.ok) persistenceWarnings.push("Last scan timestamp may not persist across sessions.");
      if (!mountRef.current) return;
      replaceWarnings([...result.warnings, ...persistenceWarnings]);
    } catch (scanError) {
      if (mountRef.current) setError(scanError.message || "Scan failed");
    } finally {
      scanInFlightRef.current = false;
      if (mountRef.current) {
        setLoading(false);
        setPhase("");
      }
    }
  }, [replaceWarnings, updateRateLimitBucket]);

  const dismissOne = useCallback((prNumber) => {
    const next = new Set(seenRef.current);
    next.add(prNumber);
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [...next], "Seen state may not persist across sessions.");
  }, [persistJson]);

  const dismissVisible = useCallback(() => {
    const next = new Set(seenRef.current);
    filteredPRNumbersRef.current.forEach((prNumber) => next.add(prNumber));
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [...next], "Seen state may not persist across sessions.");
  }, [persistJson]);

  const resetSeen = useCallback(() => {
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      const confirmed = window.confirm("Reset seen state for every PR in the tracker?");
      if (!confirmed) return;
    }

    const next = new Set();
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [], "Seen state may not persist across sessions.");
  }, [persistJson]);

  const toggleStar = useCallback((prNumber) => {
    const next = new Set(starredRef.current);
    if (next.has(prNumber)) next.delete(prNumber);
    else next.add(prNumber);
    starredRef.current = next;
    setStarred(next);
    void persistJson(STORAGE_KEYS.starred, [...next], "Starred PRs may not persist across sessions.");
  }, [persistJson]);

  const toggleSelect = useCallback((prNumber) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(prNumber)) next.delete(prNumber);
      else next.add(prNumber);
      return next;
    });
  }, []);

  const selectVisible = useCallback(() => {
    setSelected((current) => {
      const next = new Set(current);
      filteredPRNumbersRef.current.forEach((prNumber) => next.add(prNumber));
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
  }, []);

  const toggleReviewed = useCallback((prNumber) => {
    const key = String(prNumber);
    const current = { ...reviewedRef.current };
    if (current[key]) delete current[key];
    else current[key] = new Date().toISOString();
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
  }, [persistJson]);

  const markSelectedReviewed = useCallback(() => {
    if (!selectedPRs.length) return;
    const current = { ...reviewedRef.current };
    const reviewedAt = new Date().toISOString();
    selectedPRs.forEach((pr) => {
      current[String(pr.pr_number)] = reviewedAt;
    });
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
    setClipboardMessage(`Marked ${selectedPRs.length} PR${selectedPRs.length === 1 ? "" : "s"} as reviewed.`);
  }, [persistJson, selectedPRs]);

  const markSelectedUnreviewed = useCallback(() => {
    if (!selectedPRs.length) return;
    const current = { ...reviewedRef.current };
    selectedPRs.forEach((pr) => {
      delete current[String(pr.pr_number)];
    });
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
    setClipboardMessage(`Cleared reviewed state for ${selectedPRs.length} selected PR${selectedPRs.length === 1 ? "" : "s"}.`);
  }, [persistJson, selectedPRs]);

  const copySelectedLeoPrompt = useCallback(async () => {
    if (!selectedPRs.length) return;
    const prompt = buildLeoReviewPrompt(selectedPRs);
    try {
      await copyToClipboard(prompt);
      setManualCopyText("");
      setClipboardMessage(`Copied Leo review prompt for ${selectedPRs.length} selected PR${selectedPRs.length === 1 ? "" : "s"}.`);
    } catch (error) {
      setManualCopyText(prompt);
      pushWarnings(`Copy failed: ${error?.message || "Unable to access clipboard."} Use the manual copy box below.`);
    }
  }, [pushWarnings, selectedPRs]);

  const copySelectedXPrompt = useCallback(async () => {
    if (!selectedPRs.length) return;
    const prompt = buildLeoPostPrompt(selectedPRs);
    try {
      await copyToClipboard(prompt);
      setManualCopyText("");
      setClipboardMessage(`Copied X-draft prompt for ${selectedPRs.length} selected PR${selectedPRs.length === 1 ? "" : "s"}.`);
    } catch (error) {
      setManualCopyText(prompt);
      pushWarnings(`Copy failed: ${error?.message || "Unable to access clipboard."} Use the manual copy box below.`);
    }
  }, [pushWarnings, selectedPRs]);

  const copyVisibleQueueSnapshot = useCallback(async () => {
    if (!filteredPRs.length) return;
    const snapshot = buildQueueSnapshot(filteredPRs);
    try {
      await copyToClipboard(snapshot);
      setManualCopyText("");
      setClipboardMessage(`Copied queue snapshot for ${filteredPRs.length} visible PR${filteredPRs.length === 1 ? "" : "s"}.`);
    } catch (error) {
      setManualCopyText(snapshot);
      pushWarnings(`Copy failed: ${error?.message || "Unable to access clipboard."} Use the manual copy box below.`);
    }
  }, [filteredPRs, pushWarnings]);

  const startOverride = useCallback((prNumber, field) => {
    setEditingOverride((current) => {
      if (current?.prNumber === prNumber && current?.field === field) return null;
      return { prNumber, field };
    });
  }, []);

  const commitOverride = useCallback((prNumber, field, value) => {
    const key = String(prNumber);
    const current = overridesRef.current[key] || {};
    const next = {
      ...overridesRef.current,
      [key]: { ...current, [field]: value },
    };
    overridesRef.current = next;
    setOverrides(next);
    setEditingOverride(null);
    void persistJson(STORAGE_KEYS.overrides, next, "Manual overrides may not persist across sessions.");
  }, [persistJson]);

  const clearOverride = useCallback((prNumber, field) => {
    const key = String(prNumber);
    const current = { ...(overridesRef.current[key] || {}) };
    delete current[field];
    const next = { ...overridesRef.current };
    if ("category" in current || "impact" in current) next[key] = current;
    else delete next[key];
    overridesRef.current = next;
    setOverrides(next);
    setEditingOverride(null);
    void persistJson(STORAGE_KEYS.overrides, next, "Manual overrides may not persist across sessions.");
  }, [persistJson]);

  const saveToken = useCallback(async () => {
    setTokenAction("saving");
    setTokenStatusMessage("Saving the GitHub token for this tab session...");
    try {
      const nextSettings = {
        ...settingsRef.current,
        githubToken: draftToken.trim(),
      };
      // Keep the token live for this tab session while persistence continues
      // to flow through buildPersistedSettings(), which excludes it on write.
      settingsRef.current = nextSettings;
      tokenRef.current = nextSettings.githubToken;
      setSettings(nextSettings);
      setDraftToken(nextSettings.githubToken);
      const results = await Promise.all([
        storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings)),
        storageRemove(STORAGE_KEYS.githubToken),
      ]);
      if (!results[0]?.ok || !results[1]?.ok) {
        pushWarnings("GitHub token could not be fully removed from persistent browser storage.");
      }
      const refreshResult = await refreshRateLimits(nextSettings.githubToken, nextSettings.useFixtures);
      if (!mountRef.current) return;
      if (refreshResult?.ok === false) {
        pushWarnings(`GitHub rate limits could not be refreshed: ${refreshResult.error?.message || "unknown error"}`);
        setTokenStatusMessage(
          nextSettings.githubToken
            ? "GitHub token saved for this tab, but rate limits could not be refreshed."
            : "GitHub token cleared for this tab, but rate limits could not be refreshed."
        );
      } else {
        setTokenStatusMessage(nextSettings.githubToken ? "GitHub token updated for this tab." : "GitHub token cleared for this tab.");
      }
    } finally {
      if (mountRef.current) setTokenAction("");
    }
  }, [draftToken, pushWarnings, refreshRateLimits]);

  const clearToken = useCallback(async () => {
    setTokenAction("clearing");
    setTokenStatusMessage("Clearing the GitHub token from this tab session...");
    try {
      setDraftToken("");
      const nextSettings = { ...settingsRef.current, githubToken: "" };
      settingsRef.current = nextSettings;
      tokenRef.current = "";
      setSettings(nextSettings);
      const results = await Promise.all([
        storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings)),
        storageRemove(STORAGE_KEYS.githubToken),
      ]);
      if (!results[0]?.ok || !results[1]?.ok) {
        pushWarnings("GitHub token could not be fully removed from persistent browser storage.");
      }
      const refreshResult = await refreshRateLimits("", nextSettings.useFixtures);
      if (!mountRef.current) return;
      if (refreshResult?.ok === false) {
        pushWarnings(`GitHub rate limits could not be refreshed: ${refreshResult.error?.message || "unknown error"}`);
        setTokenStatusMessage("GitHub token cleared for this tab, but rate limits could not be refreshed.");
      } else {
        setTokenStatusMessage("GitHub token cleared for this tab.");
      }
    } finally {
      if (mountRef.current) setTokenAction("");
    }
  }, [pushWarnings, refreshRateLimits]);

  const toggleFixtures = useCallback(async () => {
    setTokenStatusMessage("");
    const nextSettings = { ...settingsRef.current, useFixtures: !settingsRef.current.useFixtures };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    setRateLimits(null);
    const persisted = await storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings));
    if (!persisted?.ok) pushWarnings("Settings may not persist across sessions.");
    if (nextSettings.useFixtures) {
      setRateLimits({
        core: { limit: 9999, remaining: 9999, reset_at: null },
        search: { limit: 9999, remaining: 9999, reset_at: null },
      });
    } else {
      const refreshResult = await refreshRateLimits(nextSettings.githubToken || tokenRef.current, false);
      if (!mountRef.current) return;
      if (refreshResult?.ok === false) {
        pushWarnings(`GitHub rate limits could not be refreshed after leaving fixture mode: ${refreshResult.error?.message || "unknown error"}`);
      }
    }
  }, [pushWarnings, refreshRateLimits]);

  const showRateWarning = useMemo(() => (
    !settings.useFixtures && (
      (rateLimits?.core && rateLimits.core.remaining <= Math.max(10, Math.round(rateLimits.core.limit * 0.15)))
      || (rateLimits?.search && rateLimits.search.remaining <= Math.max(4, Math.round(rateLimits.search.limit * 0.15)))
    )
  ), [rateLimits, settings.useFixtures]);

  const editingPrNumber = editingOverride?.prNumber || null;
  const editingField = editingOverride?.field || null;
  const dismissVisibleLabel = visibleUnreadCount > 0
    ? `mark ${visibleUnreadCount} visible as seen`
    : "mark visible as seen";
  const hideNoiseDescriptionId = "hide-noise-description";

  return (
    <div className="tracker-shell">
      <header className="tracker-header">
        <div className="tracker-header-top">
          <div className="tracker-header-identity">
            <img
              src={braveNightlyIcon}
              alt="Brave Nightly"
              width={44}
              height={44}
              style={{
                display: "block",
                flexShrink: 0,
                filter: "drop-shadow(0 8px 22px rgba(117, 28, 199, 0.28))",
              }}
            />
            <div className="tracker-header-copy">
              <h1 style={{ margin: 0, fontSize: 18, color: "#fff", letterSpacing: "-0.02em" }}>
                brave-core / nightly tracker
              </h1>
              <p style={{
                margin: "2px 0 0",
                fontSize: 11,
                color: "#9097a4",
                fontFamily: "'JetBrains Mono', monospace",
                lineHeight: 1.5,
              }}>
                {lastFetch ? `scanned ${lastFetch.toLocaleString()}` : "not yet scanned"}
                {` · merged last ${MERGE_LOOKBACK_DAYS}d`}
                {latestScan && ` · ${latestScan.new_pr_numbers.length} new vs previous scan`}
              </p>
            </div>
          </div>

          <div className="tracker-header-actions">
            <RatePill label="core" bucket={rateLimits?.core} />
            <RatePill label="search" bucket={rateLimits?.search} />
            <WorkflowPill />
            <button
              type="button"
              onClick={() => setShowSettings((value) => !value)}
              aria-expanded={showSettings}
              aria-controls={SETTINGS_PANEL_ID}
              className="tracker-action-button"
              style={{
                padding: CONTROL_PADDING,
                minHeight: 40,
                borderRadius: CONTROL_RADIUS,
                border: "1px solid #1b1c23",
                background: "transparent",
                color: "#a6a7b3",
                cursor: "pointer",
                fontSize: 11,
                fontFamily: "'JetBrains Mono', monospace",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              settings
            </button>
            {visibleUnreadCount > 0 && (
              <button
                type="button"
                onClick={dismissVisible}
                className="tracker-action-button"
                style={{
                  padding: CONTROL_PADDING,
                  minHeight: 40,
                  borderRadius: CONTROL_RADIUS,
                  border: "1px solid #1b1c23",
                  background: "transparent",
                  color: "#a6a7b3",
                  cursor: "pointer",
                  fontSize: 11,
                  fontFamily: "'JetBrains Mono', monospace",
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                {dismissVisibleLabel}
              </button>
            )}
            {seen.size > 0 && (
              <button
                type="button"
                onClick={resetSeen}
                className="tracker-action-button"
                style={{
                  padding: CONTROL_PADDING,
                  minHeight: 36,
                  borderRadius: CONTROL_RADIUS,
                  border: "1px solid #1b1c23",
                  background: "transparent",
                  color: "#a6a7b3",
                  cursor: "pointer",
                  fontSize: 11,
                  fontFamily: "'JetBrains Mono', monospace",
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                reset seen
              </button>
            )}
            <button
              type="button"
              onClick={doFetch}
              disabled={loading}
              className="tracker-action-button"
              style={{
                padding: "9px 18px",
                minHeight: 40,
                borderRadius: CONTROL_RADIUS,
                border: "none",
                background: loading ? "#1a1a20" : "linear-gradient(135deg, #fb542b, #ff7654)",
                color: "#fff",
                cursor: loading ? "not-allowed" : "pointer",
                fontSize: 12,
                fontWeight: 700,
                boxShadow: loading ? "none" : "0 8px 22px #fb542b24",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {loading ? phase || "Scanning..." : settings.useFixtures ? "Run fixture scan" : "Scan brave-core"}
            </button>
          </div>
        </div>

        {showSettings && (
          <SettingsPanel
            panelId={SETTINGS_PANEL_ID}
            settings={settings}
            draftToken={draftToken}
            tokenStatusMessage={tokenStatusMessage}
            tokenAction={tokenAction}
            setDraftToken={setDraftToken}
            onSaveToken={saveToken}
            onClearToken={clearToken}
            onToggleFixtures={toggleFixtures}
            onClose={() => setShowSettings(false)}
          />
        )}

        {(showRateWarning || latestScan) && (
          <div style={{
            marginTop: 14,
            display: "flex",
            gap: 10,
            flexWrap: "wrap",
          }}>
            {showRateWarning && (
              <div style={{
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #5a2d19",
                background: "#1a100d",
                color: "#ffbb94",
                fontSize: 11,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                GitHub rate limit is getting tight. Adding a PAT will raise the core bucket and make daily scans much more reliable.
              </div>
            )}
            {latestScan && (
              <div style={{
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #181a22",
                background: "#0b0c11",
                color: "#a0a7b4",
                fontSize: 11,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                latest scan: {latestScan.total_results} merged PRs, {latestScan.new_pr_numbers.length} first-seen items
                {previousScan && ` · previous scan was ${new Date(previousScan.scanned_at).toLocaleString()}`}
              </div>
            )}
          </div>
        )}

        {init && (
          <ScheduledScanCard
            artifact={scheduledArtifact}
            status={scheduledArtifactStatus}
            errorMessage={scheduledArtifactError}
          />
        )}

        {effectivePRs.length > 0 && (
          <div className="tracker-stats-strip">
            {[
              { label: "PRs", value: effectivePRs.length, color: "#8f909b" },
              { label: "Unread", value: unreadCount, color: "#2ecc71" },
              { label: "Since Scan", value: sinceScanCount, color: "#fb542b" },
              { label: "Features", value: featureCount, color: "#ff8f6a" },
              { label: "Low Conf", value: lowConfidenceCount, color: "#ffd8a8" },
              { label: "Reviewed", value: reviewedCount, color: "#8ce99a" },
              { label: "Starred", value: starredCount, color: "#ffa94d" },
            ].map((stat) => (
              <div key={stat.label} style={{ display: "flex", alignItems: "baseline", gap: 5 }}>
                <span style={{
                  fontSize: 18,
                  fontWeight: 800,
                  color: stat.color,
                  fontFamily: "'JetBrains Mono', monospace",
                }}>
                  {stat.value}
                </span>
                <span style={{
                  fontSize: 10,
                  color: "#a0a7b4",
                  fontFamily: "'JetBrains Mono', monospace",
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                }}>
                  {stat.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </header>

      <main className="tracker-body">
        {error && (
          <div role="alert" style={{
            background: "#160d0d",
            border: "1px solid #351818",
            borderRadius: 10,
            padding: "12px 14px",
            marginBottom: 14,
            color: "#ff8c8c",
            fontSize: 12,
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            <div className="tracker-message">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                style={{
                  padding: "6px 10px",
                  minHeight: 32,
                  borderRadius: CONTROL_RADIUS,
                  border: "1px solid #4b2222",
                  background: "transparent",
                  color: "#ffb3b3",
                  cursor: "pointer",
                  fontSize: 10,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                dismiss
              </button>
            </div>
          </div>
        )}

        {warnings.length > 0 && (
          <div aria-live="polite" style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            marginBottom: 14,
          }}>
            {warnings.map((warning) => (
              <div
                key={warning}
                style={{
                  background: "#191108",
                  border: "1px solid #4b2f12",
                  borderRadius: 10,
                  padding: "12px 14px",
                  color: "#ffcf9e",
                  fontSize: 12,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                <div className="tracker-message">
                  <span>{warning}</span>
                  <button
                    type="button"
                    onClick={() => dismissWarning(warning)}
                    style={{
                      padding: "6px 10px",
                      minHeight: 32,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #5e3d1d",
                      background: "transparent",
                      color: "#ffd6ad",
                      cursor: "pointer",
                      fontSize: 10,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {clipboardMessage && (
          <div role="status" aria-live="polite" style={{
            background: "#0f1c15",
            border: "1px solid #21432f",
            borderRadius: 10,
            padding: "12px 14px",
            marginBottom: 14,
            color: "#c9f7d6",
            fontSize: 12,
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            <div className="tracker-message">
              <span>{clipboardMessage}</span>
              <button
                type="button"
                onClick={() => setClipboardMessage("")}
                style={{
                  padding: "6px 10px",
                  minHeight: 32,
                  borderRadius: CONTROL_RADIUS,
                  border: "1px solid #2f5a3d",
                  background: "transparent",
                  color: "#d7ffe1",
                  cursor: "pointer",
                  fontSize: 10,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                dismiss
              </button>
            </div>
          </div>
        )}

        {manualCopyText && (
          <section aria-labelledby="manual-copy-heading" style={{
            background: "#0d1118",
            border: "1px solid #1c3148",
            borderRadius: 10,
            padding: "12px 14px",
            marginBottom: 14,
          }}>
            <div className="tracker-message" style={{ marginBottom: 10 }}>
              <h2 id="manual-copy-heading" style={{
                margin: 0,
                color: "#9db5d9",
                fontSize: 12,
                fontFamily: "'JetBrains Mono', monospace",
              }}>
                Manual copy
              </h2>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => {
                    manualCopyRef.current?.focus();
                    manualCopyRef.current?.select();
                  }}
                  style={{
                    padding: "6px 10px",
                    minHeight: 32,
                    borderRadius: CONTROL_RADIUS,
                    border: "1px solid #294661",
                    background: "transparent",
                    color: "#b9d9ff",
                    cursor: "pointer",
                    fontSize: 10,
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  select text
                </button>
                <button
                  type="button"
                  onClick={() => setManualCopyText("")}
                  style={{
                    padding: "6px 10px",
                    minHeight: 32,
                    borderRadius: CONTROL_RADIUS,
                    border: "1px solid #294661",
                    background: "transparent",
                    color: "#b9d9ff",
                    cursor: "pointer",
                    fontSize: 10,
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  dismiss
                </button>
              </div>
            </div>
            <textarea
              ref={manualCopyRef}
              readOnly
              value={manualCopyText}
              aria-label="Manual copy text"
              onFocus={(event) => event.currentTarget.select()}
              style={{
                width: "100%",
                minHeight: 160,
                resize: "vertical",
                background: "#080a0f",
                color: "#d4d4da",
                border: "1px solid #1d1f28",
                borderRadius: 8,
                padding: 10,
                fontSize: 11,
                lineHeight: 1.5,
                fontFamily: "'JetBrains Mono', monospace",
              }}
            />
          </section>
        )}

        {!init ? (
          <div role="status" style={{ textAlign: "center", padding: 70, color: "#6d7380" }}>Loading...</div>
        ) : effectivePRs.length === 0 && !loading ? (
          <section style={{ textAlign: "center", padding: "80px 20px" }}>
            <div style={{ fontSize: 42, marginBottom: 12, opacity: 0.65 }}>{"\u{1F981}"}</div>
            <h2 style={{ margin: "0 0 6px", fontSize: 17, color: "#52535f" }}>
              No Brave PR history yet
            </h2>
            <p style={{
              margin: 0,
              color: "#6d7380",
              fontSize: 12,
              lineHeight: 1.6,
              fontFamily: "'JetBrains Mono', monospace",
              maxWidth: 420,
              marginInline: "auto",
            }}>
              Run a scan to pull recent merged PRs, enrich them with changed-file signals, classify them, and keep building a running Nightly watchlist.
            </p>
          </section>
        ) : (
          <>
            <section aria-label="Queue tools" className="tracker-queue-toolbar">
              <div className="tracker-search-field">
                <label
                  htmlFor="tracker-queue-search"
                  style={{
                    display: "block",
                    fontSize: 11,
                    color: "#c8ced8",
                    fontFamily: "'JetBrains Mono', monospace",
                    marginBottom: 6,
                  }}
                >
                  Search queue
                </label>
                <input
                  id="tracker-queue-search"
                  className="tracker-search-input"
                  type="search"
                  value={searchQuery}
                  onInput={(event) => setSearchQuery(event.currentTarget.value)}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Title, PR number, author, label, or path"
                />
              </div>
              <div className="tracker-queue-actions">
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  disabled={!searchQuery}
                  style={{
                    padding: CONTROL_PADDING,
                    minHeight: 40,
                    borderRadius: CONTROL_RADIUS,
                    border: "1px solid #1b1c23",
                    background: "transparent",
                    color: searchQuery ? "#a6a7b3" : "#4f5059",
                    cursor: searchQuery ? "pointer" : "not-allowed",
                    fontSize: 11,
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  clear search
                </button>
                <button
                  type="button"
                  onClick={() => { void copyVisibleQueueSnapshot(); }}
                  disabled={filteredPRs.length === 0}
                  style={{
                    padding: CONTROL_PADDING,
                    minHeight: 40,
                    borderRadius: CONTROL_RADIUS,
                    border: "1px solid #1c3148",
                    background: filteredPRs.length === 0 ? "#0d1118" : "#0e1420",
                    color: filteredPRs.length === 0 ? "#4f5f73" : "#9db5d9",
                    cursor: filteredPRs.length === 0 ? "not-allowed" : "pointer",
                    fontSize: 11,
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  copy visible summary
                </button>
                <span style={{
                  alignSelf: "center",
                  fontSize: 11,
                  color: "#7d8390",
                  fontFamily: "'JetBrains Mono', monospace",
                }}>
                  {filteredPRs.length} shown
                </span>
              </div>
            </section>

            <nav aria-label="PR filters" className="tracker-filters-scroll" style={{ marginBottom: 12 }}>
              <div className="tracker-filters-row">
                <FilterPill label="All" active={filter === "all"} color="#8f909b" count={effectivePRs.length} onClick={() => setFilter("all")} />
                <FilterPill label="Unread" active={filter === "unread"} color="#2ecc71" count={unreadCount} onClick={() => setFilter("unread")} />
                <FilterPill label="Since Scan" active={filter === "since-scan"} color="#fb542b" count={sinceScanCount} onClick={() => setFilter("since-scan")} />
                <FilterPill label="Features" active={filter === "features"} color="#ff8f6a" count={featureCount} onClick={() => setFilter("features")} />
                <FilterPill label="Reviewed" active={filter === "reviewed"} color="#8ce99a" count={reviewedCount} onClick={() => setFilter("reviewed")} />
                <FilterPill label="Starred" active={filter === "starred"} color="#ffa94d" count={starredCount} onClick={() => setFilter("starred")} />
                <FilterPill label="Low Conf" active={filter === "low-confidence"} color="#ffd8a8" count={lowConfidenceCount} onClick={() => setFilter("low-confidence")} />
                <div aria-hidden="true" style={{ width: 1, height: 16, background: "#15161d", margin: "0 4px" }}/>
                {categoryNames.map((category) => {
                  const meta = CATEGORY_META[category] || CATEGORY_META.Other;
                  return (
                    <FilterPill
                      key={category}
                      label={`${meta.icon} ${category}`}
                      active={filter === category}
                      color={meta.color}
                      count={categoryCountMap[category] || 0}
                      onClick={() => setFilter(category)}
                    />
                  );
                })}
              </div>
            </nav>

            <section aria-labelledby="leo-workflow-heading" style={{
              display: "grid",
              gap: 10,
              marginBottom: 14,
            }}>
              <div style={{
                padding: "12px 14px",
                borderRadius: PANEL_RADIUS,
                border: "1px solid #1a2431",
                background: "linear-gradient(180deg, #0b1017 0%, #0a0c11 100%)",
              }}>
                <h2
                  id="leo-workflow-heading"
                  style={{
                    margin: 0,
                    fontSize: 11,
                    color: "#9db5d9",
                    fontFamily: "'JetBrains Mono', monospace",
                    marginBottom: 8,
                  }}
                >
                  Brave Leo workflow
                </h2>
                <div style={{
                  fontSize: 12,
                  color: "#a0a7b4",
                  lineHeight: 1.6,
                  marginBottom: 10,
                }}>
                  Select the PRs worth reviewing, copy a Leo prompt, paste it into Brave Leo, then mark the reviewed items so you can keep a clean posting queue.
                </div>
                <div className="tracker-workflow-actions">
                  <button
                    type="button"
                    onClick={selectVisible}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #1c3148",
                      background: "#0e1420",
                      color: "#9db5d9",
                      cursor: "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    select visible
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={selectedCount === 0}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #1b1c23",
                      background: "transparent",
                      color: selectedCount === 0 ? "#4f5059" : "#a6a7b3",
                      cursor: selectedCount === 0 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    clear selection
                  </button>
                  <button
                    type="button"
                    onClick={() => { void copySelectedLeoPrompt(); }}
                    disabled={selectedCount === 0}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #21432f",
                      background: selectedCount === 0 ? "#122018" : "#16311f",
                      color: selectedCount === 0 ? "#57715f" : "#bff2cb",
                      cursor: selectedCount === 0 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    copy Leo review prompt
                  </button>
                  <button
                    type="button"
                    onClick={() => { void copySelectedXPrompt(); }}
                    disabled={selectedCount === 0}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #4b2f12",
                      background: selectedCount === 0 ? "#20170f" : "#2a170e",
                      color: selectedCount === 0 ? "#7b6654" : "#ffd6ad",
                      cursor: selectedCount === 0 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    copy X draft prompt
                  </button>
                  <button
                    type="button"
                    onClick={markSelectedReviewed}
                    disabled={selectedCount === 0}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #21432f",
                      background: "transparent",
                      color: selectedCount === 0 ? "#4f5059" : "#8ce99a",
                      cursor: selectedCount === 0 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    mark reviewed
                  </button>
                  <button
                    type="button"
                    onClick={markSelectedUnreviewed}
                    disabled={selectedCount === 0}
                    style={{
                      padding: CONTROL_PADDING,
                      minHeight: 40,
                      borderRadius: CONTROL_RADIUS,
                      border: "1px solid #1b1c23",
                      background: "transparent",
                      color: selectedCount === 0 ? "#4f5059" : "#ffd6ad",
                      cursor: selectedCount === 0 ? "not-allowed" : "pointer",
                      fontSize: 11,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    mark unreviewed
                  </button>
                  <span style={{
                    fontSize: 11,
                    color: "#a0a7b4",
                    fontFamily: "'JetBrains Mono', monospace",
                  }}>
                    {selectedCount ? `${selectedCount} selected` : "no PRs selected"}
                  </span>
                </div>
              </div>

              <div style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                justifyContent: "space-between",
                flexWrap: "wrap",
                padding: "12px 14px",
                borderRadius: PANEL_RADIUS,
                border: "1px solid #14151b",
                background: "#0b0c11",
              }}>
                <div>
                  <div style={{
                    fontSize: 11,
                    color: "#c8ced8",
                    fontFamily: "'JetBrains Mono', monospace",
                  }}>
                    Hide maintenance noise
                  </div>
                  <div id={hideNoiseDescriptionId} style={{
                    fontSize: 12,
                    color: "#a0a7b4",
                    lineHeight: 1.6,
                    marginTop: 4,
                  }}>
                    Keep dependency bumps, CI churn, and other low-signal PRs out of the active review queue.
                  </div>
                </div>
                <ToggleSwitch
                  checked={hideNoise}
                  onClick={() => setHideNoise((value) => !value)}
                  label="Hide maintenance noise"
                  describedBy={hideNoiseDescriptionId}
                />
              </div>
            </section>

            <section aria-label="PR list" className="tracker-pr-list">
              {filteredPRs.map((pr) => (
                <PRCard
                  key={pr.pr_number}
                  pr={pr}
                  unread={!seen.has(pr.pr_number)}
                  starred={starred.has(pr.pr_number)}
                  selected={selected.has(pr.pr_number)}
                  inLatestScan={latestScanNumbers.has(pr.pr_number)}
                  reviewedAt={reviewed[String(pr.pr_number)] || null}
                  editingPrNumber={editingPrNumber}
                  editingField={editingField}
                  onStartOverride={startOverride}
                  onCommitOverride={commitOverride}
                  onClearOverride={clearOverride}
                  onDismiss={dismissOne}
                  onStar={toggleStar}
                  onToggleSelect={toggleSelect}
                  onToggleReviewed={toggleReviewed}
                />
              ))}
              {filteredPRs.length === 0 && (
                <div style={{
                  textAlign: "center",
                  padding: 50,
                  color: "#6d7380",
                  fontSize: 12,
                  fontFamily: "'JetBrains Mono', monospace",
                }}>
                  No PRs match this view.
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
