import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MERGE_LOOKBACK_DAYS,
  applyOverrides,
  buildLeoPostPrompt,
  buildLeoReviewPrompt,
  sortPRs,
  getLatestScan,
  isLowConfidence,
  isPlainObject,
  isoDate,
  mergePRRecords,
  mergeScanHistory,
  pruneCachedRecords,
  refreshHeuristicClassification,
  prMatchesQuery,
} from "./lib/tracker-core.js";
import { categoryStyle } from "./lib/presentation.js";
import {
  sanitizeScheduledScanArtifact,
  scheduledArtifactImportBlockers,
} from "./lib/scheduled-scan.js";
import { storageGetJSON, storageRemove, storageSetJSON } from "./lib/storage.js";
import { loadQueueState, queueStorageKey, sanitizeStoredRecords } from "./lib/queue-state.js";
import { fetchGitHubJson, fetchRepoJsonFile } from "./lib/github-client.js";
import { runScan } from "./lib/scan-service.js";
import useQueueKeyboard from "./hooks/useQueueKeyboard.js";
import PRRow from "./components/PRRow.jsx";
import SelectionBar from "./components/SelectionBar.jsx";
import HealthPanel from "./components/HealthPanel.jsx";
import SettingsDialog from "./components/SettingsDialog.jsx";
import ShortcutsDialog from "./components/ShortcutsDialog.jsx";
import ToggleSwitch from "./components/ToggleSwitch.jsx";
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconCopy,
  IconDownload,
  IconEye,
  IconKeyboard,
  IconRefresh,
  IconSearch,
  IconSettings,
} from "./components/icons.jsx";
import braveNightlyIcon from "./assets/brave-nightly-icon.png";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/app.css";

const GITHUB_OWNER = "brave";
const GITHUB_REPO = "brave-core";
const TRACKER_REPO_OWNER = "iAnonymous3000";
const TRACKER_REPO_NAME = "brave-nightly-tracker";
const SCHEDULED_SCAN_BRANCH = "scan-data";
const SCHEDULED_SCAN_ARTIFACT_PATH = "data/latest-scheduled-scan.json";
const SETTINGS_PANEL_ID = "tracker-settings-panel";
const STALE_ARTIFACT_HOURS = 36;
const COPY_FAILED_MESSAGE = "Couldn\u2019t copy to the clipboard. Select the text below and copy it yourself.";

/**
 * Scan failures name the next step. The raw message is kept only where it is
 * the useful part (a rate-limit reset time, an unknown error).
 */
// The prompt builders label every category as heuristic. A reviewer's manual
// correction must not reach Leo dressed as a 93%-confident guess.
function withOverrideProvenance(prompt, prs) {
  const edited = prs.filter((pr) => pr.has_manual_override);
  if (!edited.length) return prompt;
  const lines = edited.map((pr) => {
    const fields = Object.keys(pr.manual_override || {}).filter((key) => key === "category" || key === "impact");
    const values = fields.map((field) => `${field} "${pr[field]}"`).join(" and ");
    // The value in the prompt is the reviewer's, so the classifier's confidence does not apply to it.
    return `- PR #${pr.pr_number}: ${values} was set by the reviewer, not the classifier; it is authoritative and its confidence_percent does not apply.`;
  });
  return `${prompt}\n\nReviewer overrides:\n${lines.join("\n")}`;
}

function describeImportPreview(preview, ageLabel) {
  const head = ageLabel ? `The scheduled scan (${ageLabel} ago) has` : "The scheduled scan has";
  const parts = [];
  if (preview.added > 0) parts.push(`${preview.added} PR${preview.added === 1 ? "" : "s"} your queue doesn\u2019t`);
  if (preview.updated > 0) parts.push(`${preview.updated} with newer details`);
  return `${head} ${parts.join(" and ")}.`;
}

function storageReadWarning(label) {
  return `Saved ${label} couldn\u2019t be read, so defaults are shown. The stored copy was left untouched; `
    + "clear this site\u2019s data in Brave to reset it.";
}

function buildScanErrorMessage(message) {
  const detail = String(message || "").trim();
  if (/rate limit/i.test(detail)) return detail;
  if (/401|credential|bad credentials|unauthori[sz]ed/i.test(detail)) {
    return "GitHub rejected the token. Fix or clear it in Settings, then scan again.";
  }
  if (/timed? ?out|network|failed to fetch|fetch failed|load failed|ECONN|ENOTFOUND/i.test(detail)) {
    return "GitHub didn\u2019t respond. Scan again in a moment.";
  }
  const trimmed = detail.replace(/[.\s]+$/, "");
  return `Scan didn\u2019t finish: ${trimmed || "unknown error"}. Try again, or import the scheduled scan.`;
}

const FIXTURE_RATE_LIMITS = {
  core: { limit: 9999, remaining: 9999, reset_at: null },
  search: { limit: 9999, remaining: 9999, reset_at: null },
};

/*
 * Filters compose. Status chips are independent attributes of a PR, so several
 * at once mean AND ("starred and unread"). Categories partition the queue, so
 * several at once mean OR ("Wallet or Shields"). "All" clears both.
 */
const STATUS_FILTER_IDS = new Set(["unread", "since-scan", "features", "reviewed", "starred", "low-confidence"]);
const LAST_SCAN_WARNINGS_KEY = "brave-nightly-v3:last-scan-warnings";
// Not a queue-state field, so it is not covered by queueStorageKey; the sample
// and live queues must still not share a scan's warnings.
const scanWarningsKey = (useFixtures) => (useFixtures ? `${LAST_SCAN_WARNINGS_KEY}:sample` : LAST_SCAN_WARNINGS_KEY);
const RESTORED_WARNING_PREFIX = "From your last scan: ";

function statusPredicate(id, context) {
  switch (id) {
    case "unread":
      return (pr) => !context.seen.has(pr.pr_number);
    case "since-scan":
      return (pr) => context.latestScanNumbers.has(pr.pr_number);
    case "features":
      return (pr) => pr.is_feature === true;
    case "reviewed":
      return (pr) => Boolean(context.reviewed[String(pr.pr_number)]);
    case "starred":
      return (pr) => context.starred.has(pr.pr_number);
    case "low-confidence":
      return (pr) => isLowConfidence(pr);
    default:
      return () => true;
  }
}

function toggleInSet(current, value) {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/* ---------------------------------------------------------------- helpers */

function formatConfidence(confidence) {
  return `${Math.round(Number(confidence || 0) * 100)}%`;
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
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();

    const copied = document.execCommand("copy");
    if (!copied) {
      throw clipboardError || new Error("Unable to access clipboard.");
    }
  } finally {
    document.body.removeChild(textarea);
  }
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

// The morning question is "what haven't I dealt with?", so a queue that has
// never chosen a view opens on Unread. A stored choice — including an explicit
// empty set — is respected as is.
function sanitizeStoredView(value) {
  const safe = isPlainObject(value) ? value : {};
  const stored = Array.isArray(safe.statusFilters)
    ? safe.statusFilters.filter((id) => STATUS_FILTER_IDS.has(id))
    : null;
  return {
    sortMode: safe.sortMode === "newest" ? "newest" : "priority",
    hideNoise: safe.hideNoise === false ? false : true,
    statusFilters: stored ?? ["unread"],
  };
}

function formatDateTime(dateLike) {
  const date = new Date(dateLike || "");
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortStamp(dateLike) {
  const date = new Date(dateLike || "");
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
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

  // Two different situations look identical from here, so each gets exactly one
  // next step rather than one sentence offering both.
  if (/not found/i.test(detail)) {
    return hasToken
      ? "Could not read the latest scan on scan-data. Check your token’s repository access or run a scan here."
      : "Scheduled scan results could not be read. Add a GitHub token in settings if this repo is private.";
  }

  if (/rate limit/i.test(detail)) {
    return `Scheduled scan results could not be loaded because ${detail}`;
  }

  return `Scheduled scan results could not be loaded: ${detail || "unknown error"}`;
}

function uniqMessages(messages) {
  return [...new Set((messages || []).filter(Boolean))];
}

const DAY_MS = 86_400_000;

// Local, not UTC: the rows print their merge date in local time, so a UTC key
// would file a PR merged late in the evening under the following day's header.
function dayKey(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "unknown";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(key, now = new Date()) {
  if (key === "unknown") return "Merge date unknown";
  const date = new Date(`${key}T00:00:00`);
  if (Number.isNaN(date.getTime())) return key;

  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getTime() - DAY_MS));
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";

  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

const PRIORITY_BANDS = [
  { key: "features", label: "Feature work", match: (pr) => pr.is_feature },
  { key: "high", label: "High impact", match: (pr) => pr.impact === "high" },
  { key: "medium", label: "Medium impact", match: (pr) => pr.impact === "medium" },
  { key: "low", label: "Low impact", match: (pr) => pr.impact === "low" },
  { key: "noise", label: "Maintenance noise", match: (pr) => pr.impact === "noise" },
];

/**
 * Turns the flat queue into the ledger's sections. Both modes group on
 * something the data actually says: the classifier's priority bands, or the
 * merge day. Priority bands are read in `sortPRs` order, so grouping never
 * reorders the list — it only makes the existing order legible.
 */
function buildGroups(prs, sortMode, now = new Date()) {
  if (!prs.length) return [];

  if (sortMode === "newest") {
    const groups = [];
    let current = null;

    for (const pr of prs) {
      const key = dayKey(pr.merged_at_full || pr.merged_at);
      if (!current || current.key !== key) {
        current = { key, label: dayLabel(key, now), isToday: key === dayKey(now), prs: [] };
        groups.push(current);
      }
      current.prs.push(pr);
    }

    return groups;
  }

  const remaining = new Set(prs);
  const groups = [];

  for (const band of PRIORITY_BANDS) {
    const members = prs.filter((pr) => remaining.has(pr) && band.match(pr));
    if (!members.length) continue;
    members.forEach((pr) => remaining.delete(pr));
    groups.push({ key: band.key, label: band.label, isToday: false, prs: members });
  }

  const leftovers = prs.filter((pr) => remaining.has(pr));
  if (leftovers.length) {
    groups.push({ key: "other", label: "Everything else", isToday: false, prs: leftovers });
  }

  return groups;
}

/* -------------------------------------------------------------- component */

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
  const [statusFilters, setStatusFilters] = useState(() => new Set());
  const [categoryFilters, setCategoryFilters] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [hideNoise, setHideNoise] = useState(true);
  const [sortMode, setSortMode] = useState("priority");
  const [showSettings, setShowSettings] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [expandedPR, setExpandedPR] = useState(null);
  const [activePR, setActivePR] = useState(null);
  // Rows that were in the view when it was entered stay until the view changes,
  // so acting on a row (read it, star it, override it) never makes it vanish
  // under the cursor. Null until the first snapshot is taken.
  const [viewSnapshot, setViewSnapshot] = useState(null);
  // The last bulk action and, while it can still be reversed, its Undo. Shown
  // in the selection bar when there is one, otherwise in its own strip at the
  // bottom of the viewport — where the eye is, not 2000px up the page.
  const [actionStatus, setActionStatus] = useState(null);
  const bulkSeenUndoRef = useRef(null);
  const bulkReviewUndoRef = useRef(null);
  const focusUndoRef = useRef(false);
  const focusAfterUndoRef = useRef(false);
  const markReadButtonRef = useRef(null);
  // Filters persist only when chosen in the rail; Escape, "Show read PRs" and
  // a sample-data switch are transient and must not overwrite the default view.
  const viewChosenRef = useRef(false);
  // Bumped by "home" so the view re-snapshots even when the filters are unchanged.
  const [viewEpoch, setViewEpoch] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [rateLimits, setRateLimits] = useState(null);
  const [init, setInit] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [artifactRefresh, setArtifactRefresh] = useState(0);
  const [currentTime, setCurrentTime] = useState(() => new Date());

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
  const searchRef = useRef(null);
  const rowRefs = useRef(new Map());
  const activePRRef = useRef(null);
  const hydratedViewRef = useRef(null);
  const modeSwitchRef = useRef(false);
  const shellRef = useRef(null);

  const applyQueueState = useCallback((queue) => {
    recordsRef.current = queue.records;
    seenRef.current = queue.seen;
    starredRef.current = queue.starred;
    reviewedRef.current = queue.reviewed;
    overridesRef.current = queue.overrides;
    scanHistoryRef.current = queue.scanHistory;
    setRecords(queue.records);
    setSeen(queue.seen);
    setStarred(queue.starred);
    setReviewed(queue.reviewed);
    setOverrides(queue.overrides);
    setScanHistory(queue.scanHistory);
    setLastFetch(queue.lastFetch);
    setSelected(new Set());
    setExpandedPR(null);
    setActivePR(null);
    activePRRef.current = null;
    setViewSnapshot(null);
    setActionStatus(null);
    setManualCopyText("");
  }, []);

  const token = settings.githubToken?.trim() || "";

  useEffect(() => { tokenRef.current = token; }, [token]);
  useEffect(() => { recordsRef.current = records; }, [records]);
  useEffect(() => { seenRef.current = seen; }, [seen]);
  useEffect(() => { starredRef.current = starred; }, [starred]);
  useEffect(() => { reviewedRef.current = reviewed; }, [reviewed]);
  useEffect(() => { overridesRef.current = overrides; }, [overrides]);
  useEffect(() => { scanHistoryRef.current = scanHistory; }, [scanHistory]);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  useEffect(() => { activePRRef.current = activePR; }, [activePR]);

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

  // Polite live-region announcement for actions with no visual anchor.
  const announce = useCallback((message) => {
    setAnnouncement("");
    if (typeof window === "undefined") {
      setAnnouncement(message);
      return;
    }
    window.setTimeout(() => {
      if (mountRef.current) setAnnouncement(message);
    }, 30);
  }, []);

  const pushWarnings = useCallback((messages) => {
    const list = Array.isArray(messages) ? messages : [messages];
    setWarnings((current) => uniqMessages([...current, ...list]));
    // The notices region is not live; each new warning is spoken once here.
    const spoken = list.filter(Boolean);
    if (spoken.length) announce(spoken.join(" "));
  }, [announce]);

  const replaceWarnings = useCallback((messages) => {
    setWarnings(uniqMessages(Array.isArray(messages) ? messages : [messages]));
  }, []);

  const dismissWarning = useCallback((warningToRemove) => {
    setWarnings((current) => current.filter((warning) => warning !== warningToRemove));
    if (typeof warningToRemove !== "string" || !warningToRemove.startsWith(RESTORED_WARNING_PREFIX)) return;
    const original = warningToRemove.slice(RESTORED_WARNING_PREFIX.length);
    const key = scanWarningsKey(settingsRef.current.useFixtures);
    void (async () => {
      const stored = await storageGetJSON(key, []);
      if (!Array.isArray(stored)) return;
      await storageSetJSON(key, stored.filter((warning) => warning !== original));
    })();
  }, []);

  const persistJson = useCallback(async (key, value, failureMessage) => {
    const result = await storageSetJSON(queueStorageKey(key, settingsRef.current.useFixtures), value);
    if (!result?.ok && failureMessage) pushWarnings(failureMessage);
    return result;
  }, [pushWarnings]);

  const refreshRateLimits = useCallback(async (
    overrideToken = tokenRef.current,
    useFixturesOverride = settingsRef.current.useFixtures
  ) => {
    if (useFixturesOverride) {
      setRateLimits(FIXTURE_RATE_LIMITS);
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
    } catch (rateError) {
      console.warn("Failed to refresh GitHub rate limits:", rateError?.message || rateError);
      return { ok: false, error: rateError };
    }
  }, [updateRateLimitBucket]);

  useEffect(() => {
    mountRef.current = true;

    (async () => {
      const storageReadWarnings = [];
      const storageReadFailures = new Set();
      const readStored = (key, fallback, label) => storageGetJSON(key, fallback, {
        onError: () => {
          storageReadFailures.add(key);
          storageReadWarnings.push(storageReadWarning(label));
        },
      });
      const [
        storedSettings,
        storedToken,
        storedView,
      ] = await Promise.all([
        readStored(STORAGE_KEYS.settings, DEFAULT_SETTINGS, "settings"),
        // Legacy migration only: newer builds scrub this key and keep tokens in-memory.
        readStored(STORAGE_KEYS.githubToken, "", "GitHub token"),
        readStored(STORAGE_KEYS.ui, null, "queue view"),
      ]);
      const storedScanWarnings = await readStored(
        scanWarningsKey(sanitizeStoredSettings(storedSettings).useFixtures), [], "scan warnings"
      );

      const nextSettings = sanitizeStoredSettings(storedSettings);
      const queue = await loadQueueState(nextSettings.useFixtures, { onError: ({ label }) => {
        storageReadWarnings.push(storageReadWarning(label));
      } });
      const nextView = sanitizeStoredView(storedView);
      const hadLegacyStoredToken = typeof storedToken === "string" && storedToken.trim().length > 0;
      const hadLegacyTokenInSettings = typeof storedSettings?.githubToken === "string"
        && storedSettings.githubToken.trim().length > 0;

      if (!mountRef.current) return;
      hydratedViewRef.current = nextView;
      applyQueueState(queue);
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      setDraftToken(nextSettings.githubToken || "");
      setSortMode(nextView.sortMode);
      setHideNoise(nextView.hideNoise);
      setStatusFilters(new Set(nextView.statusFilters));
      setInit(true);
      if (storageReadWarnings.length) pushWarnings(storageReadWarnings);
      // A scan that GitHub said was incomplete stays flagged until a clean one
      // replaces it; the data it produced is still on screen.
      if (Array.isArray(storedScanWarnings) && storedScanWarnings.length) {
        const restored = storedScanWarnings
          .filter((warning) => typeof warning === "string" && warning)
          .map((warning) => `${RESTORED_WARNING_PREFIX}${warning}`);
        // Already heard when the scan ran; the notice is enough the second time.
        setWarnings((current) => uniqMessages([...current, ...restored]));
      }

      if (hadLegacyStoredToken || hadLegacyTokenInSettings) {
        const cleanupResults = await Promise.all([
          storageReadFailures.has(STORAGE_KEYS.githubToken)
            ? Promise.resolve({ ok: false, skipped: true })
            : storageRemove(STORAGE_KEYS.githubToken),
          storageReadFailures.has(STORAGE_KEYS.settings)
            ? Promise.resolve({ ok: false, skipped: true })
            : storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings)),
        ]);

        if (!mountRef.current) return;

        if (!cleanupResults[0]?.ok || !cleanupResults[1]?.ok) {
          pushWarnings("An old saved GitHub token couldn\u2019t be removed from browser storage. Clear this site\u2019s data in Brave before relying on token removal.");
        } else {
          pushWarnings("Removed a previously persisted GitHub token from browser storage. Tokens are now kept only for the current tab session.");
        }
      }
    })();

    return () => { mountRef.current = false; };
  }, [pushWarnings, applyQueueState]);

  useEffect(() => {
    const refreshTime = () => setCurrentTime(new Date());
    const timer = window.setInterval(refreshTime, 60_000);
    window.addEventListener("focus", refreshTime);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refreshTime); };
  }, []);

  useEffect(() => {
    if (!init) return;
    void refreshRateLimits(tokenRef.current, settings.useFixtures);
  }, [init, settings.useFixtures, refreshRateLimits]);

  useEffect(() => {
    if (!init) return;
    const previous = hydratedViewRef.current;
    const chosen = viewChosenRef.current;
    viewChosenRef.current = false;
    const nextView = {
      sortMode,
      hideNoise,
      statusFilters: chosen ? [...statusFilters].sort() : [...(previous?.statusFilters || [])].sort(),
    };
    if (previous?.sortMode === nextView.sortMode
      && previous?.hideNoise === nextView.hideNoise
      && JSON.stringify([...(previous?.statusFilters || [])].sort()) === JSON.stringify(nextView.statusFilters)) return;
    hydratedViewRef.current = nextView;
    void storageSetJSON(STORAGE_KEYS.ui, nextView);
  }, [init, sortMode, hideNoise, statusFilters]);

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
            owner: TRACKER_REPO_OWNER,
            repo: TRACKER_REPO_NAME,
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
  }, [init, settings.useFixtures, token, updateRateLimitBucket, artifactRefresh]);

  /* --------------------------------------------------------- derived data */

  const effectivePRs = useMemo(
    () => sortPRs(applyOverrides(records.map(refreshHeuristicClassification), overrides)),
    [records, overrides]
  );

  const latestScan = useMemo(() => getLatestScan(scanHistory), [scanHistory]);
  const latestScanNumbers = useMemo(() => new Set(latestScan?.new_pr_numbers || []), [latestScan]);

  const categoryNames = useMemo(
    () => [...new Set(effectivePRs.map((pr) => pr.category))].sort(),
    [effectivePRs]
  );

  // A category that left the queue drops out of the active filter set instead
  // of leaving an empty view with no visible cause. Keyed on the records: an
  // override moving the last PR out of a category must not re-snapshot the
  // view and evict the row that was just overridden — its chip stays pressed.
  const recordCategoryKey = useMemo(
    () => [...new Set(records.map((pr) => refreshHeuristicClassification(pr).category))].sort().join("\u0000"),
    [records]
  );
  useEffect(() => {
    const names = new Set(recordCategoryKey ? recordCategoryKey.split("\u0000") : []);
    setCategoryFilters((current) => {
      if (![...current].some((name) => !names.has(name))) return current;
      return new Set([...current].filter((name) => names.has(name)));
    });
  }, [recordCategoryKey]);
  const railCategories = useMemo(
    () => [...new Set([...categoryNames, ...categoryFilters])].sort(),
    [categoryFilters, categoryNames]
  );

  const unreadFilterActive = statusFilters.has("unread");
  const hasActiveFilters = statusFilters.size > 0 || categoryFilters.size > 0;
  const caughtUp = unreadFilterActive && statusFilters.size === 1 && categoryFilters.size === 0 && !searchQuery;

  // Filters define the view; search is a lens laid over it. Narrowing by search
  // and clearing it must give back exactly what was there, so search never
  // re-snapshots and never counts as "no longer matching".
  const liveMatch = useCallback((pr) => {
    const context = { seen: seenRef.current, latestScanNumbers, reviewed: reviewedRef.current, starred: starredRef.current };
    for (const id of statusFilters) if (!statusPredicate(id, context)(pr)) return false;
    if (categoryFilters.size && !categoryFilters.has(pr.category)) return false;
    if (hideNoise && pr.impact === "noise") return false;
    return true;
  }, [categoryFilters, hideNoise, latestScanNumbers, statusFilters]);

  const effectivePRsRef = useRef(effectivePRs);
  // Layout effect: it must be current before any passive effect (the snapshot
  // below) reads it, regardless of declaration order.
  useLayoutEffect(() => { effectivePRsRef.current = effectivePRs; }, [effectivePRs]);

  // Re-snapshot when the view is chosen or the queue is refetched — never when
  // read/star/review/override state moves, which is exactly what must not evict.
  const viewKey = useMemo(() => JSON.stringify([
    [...statusFilters].sort(), [...categoryFilters].sort(), hideNoise,
  ]), [categoryFilters, hideNoise, statusFilters]);
  const refreshViewSnapshot = useCallback(() => {
    const matching = new Set(effectivePRsRef.current.filter(liveMatch).map((pr) => pr.pr_number));
    setViewSnapshot(matching);
    // An open row that the filters would now drop closes with the refresh.
    setExpandedPR((current) => (current != null && !matching.has(current) ? null : current));
    // The cursor moves to the nearest surviving row instead of resetting to the top.
    const numbers = filteredPRNumbersRef.current;
    const index = numbers.indexOf(activePRRef.current);
    if (index !== -1 && !matching.has(activePRRef.current)) {
      const after = numbers.slice(index + 1).find((prNumber) => matching.has(prNumber));
      const before = [...numbers.slice(0, index)].reverse().find((prNumber) => matching.has(prNumber));
      const next = after ?? before ?? null;
      activePRRef.current = next;
      setActivePR(next);
      if (next != null && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          const node = rowRefs.current.get(next);
          node?.focus?.({ preventScroll: true });
          if (typeof node?.scrollIntoView === "function") node.scrollIntoView({ block: "nearest" });
        });
      }
    }
  }, [liveMatch]);
  useEffect(() => { refreshViewSnapshot(); }, [viewKey, records, viewEpoch, refreshViewSnapshot]);

  // A row that starts matching after the snapshot (a scan, an override, an
  // Undo) joins the held set, so it does not vanish on the next keystroke.
  useEffect(() => {
    setViewSnapshot((current) => {
      if (!current) return current;
      let next = null;
      for (const pr of effectivePRs) {
        if (!current.has(pr.pr_number) && liveMatch(pr)) {
          next ??= new Set(current);
          next.add(pr.pr_number);
        }
      }
      return next || current;
    });
    // liveMatch reads read/review/star state through refs; these deps re-run it
    // when that state moves.
  }, [effectivePRs, liveMatch, reviewed, seen, starred]);

  // Chip counts are contextual: each says how many rows would remain if that
  // chip joined the filters already pressed. A status chip's count applies the
  // OTHER status chips plus the category set; a category chip's count applies
  // the status chips only, since categories OR together.
  const chipCounts = useMemo(() => {
    const context = { seen, latestScanNumbers, reviewed, starred };
    const base = effectivePRs
      .filter((pr) => !hideNoise || pr.impact !== "noise")
      .filter((pr) => !searchQuery.trim() || prMatchesQuery(pr, searchQuery));
    const withCategories = categoryFilters.size
      ? base.filter((pr) => categoryFilters.has(pr.category))
      : base;
    const applyStatus = (rows, except) => {
      let next = rows;
      for (const id of statusFilters) {
        if (id === except) continue;
        next = next.filter(statusPredicate(id, context));
      }
      return next;
    };

    const status = {};
    for (const id of ["unread", "since-scan", "features", "reviewed", "starred", "low-confidence"]) {
      status[id] = applyStatus(withCategories, id).filter(statusPredicate(id, context)).length;
    }

    const withStatus = applyStatus(base, null);
    const category = {};
    for (const pr of withStatus) {
      category[pr.category] = (category[pr.category] || 0) + 1;
    }

    return { all: base.length, status, category };
  }, [categoryFilters, effectivePRs, hideNoise, latestScanNumbers, reviewed, searchQuery, seen, starred, statusFilters]);

  const unreadCount = chipCounts.status.unread;
  const featureCount = chipCounts.status.features;
  const reviewedCount = chipCounts.status.reviewed;
  const starredCount = chipCounts.status.starred;
  const sinceScanCount = chipCounts.status["since-scan"];
  const lowConfidenceCount = chipCounts.status["low-confidence"];
  const categoryCountMap = chipCounts.category;

  const filteredPRs = useMemo(() => {
    const context = { seen, latestScanNumbers, reviewed, starred };
    const matches = (pr) => {
      for (const id of statusFilters) if (!statusPredicate(id, context)(pr)) return false;
      if (categoryFilters.size && !categoryFilters.has(pr.category)) return false;
      if (hideNoise && pr.impact === "noise") return false;
      return true;
    };
    const query = searchQuery.trim();
    // In the view (live, held by the snapshot, or open) and, on top, matching
    // whatever is typed in search.
    let next = effectivePRs
      .filter((pr) => matches(pr) || Boolean(viewSnapshot?.has(pr.pr_number)) || pr.pr_number === expandedPR)
      .filter((pr) => !query || prMatchesQuery(pr, searchQuery));

    if (sortMode === "newest") {
      next = [...next].sort((left, right) => (
        new Date(right.merged_at_full || right.merged_at || 0).getTime()
        - new Date(left.merged_at_full || left.merged_at || 0).getTime()
      ));
    }

    return next;
  }, [categoryFilters, effectivePRs, expandedPR, hideNoise, latestScanNumbers, reviewed, searchQuery, seen, sortMode, starred, statusFilters, viewSnapshot]);

  // "Today" must roll over at midnight in a tab left open.
  const groups = useMemo(() => buildGroups(filteredPRs, sortMode, currentTime), [currentTime, filteredPRs, sortMode]);

  // One flat keyed list rather than a keyed fragment per group: an impact
  // override that moves a PR into another band would otherwise remount its row
  // and drop keyboard focus to <body>.
  const ledgerItems = useMemo(() => groups.flatMap((group) => [
    { kind: "head", key: `head-${group.key}`, group },
    ...group.prs.map((pr) => ({ kind: "pr", key: `pr-${pr.pr_number}`, pr })),
  ]), [groups]);

  const visibleUnreadCount = useMemo(
    () => filteredPRs.filter((pr) => !seen.has(pr.pr_number)).length,
    [filteredPRs, seen]
  );

  // Rows the view is holding that no longer match it.
  const heldCount = useMemo(() => (
    hasActiveFilters || hideNoise
      ? filteredPRs.filter((pr) => !liveMatch(pr)).length
      : 0
  ), [filteredPRs, hasActiveFilters, hideNoise, liveMatch]);

  const toggleStatusFilter = useCallback((id) => {
    viewChosenRef.current = true;
    setStatusFilters((current) => toggleInSet(current, id));
  }, []);

  // The brand is home: the fresh default view, as if the tab had just been
  // opened — without a reload, which would drop the in-memory token. Selection
  // survives, as it does Escape; preferences (sort, noise) are not navigation.
  const goHome = useCallback((event) => {
    // A modifier or middle click keeps the anchor's own meaning: a new tab at the root.
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1)) return;
    event?.preventDefault();
    setSearchQuery("");
    setExpandedPR(null);
    setShowSettings(false);
    setShowHealth(false);
    setShowShortcuts(false);
    setStatusFilters(new Set(hydratedViewRef.current?.statusFilters ?? ["unread"]));
    setCategoryFilters(new Set());
    // A fresh tab has no cursor. Clearing it first also means the re-snapshot
    // below has no cursor to follow, so nothing scrolls back down after this.
    activePRRef.current = null;
    setActivePR(null);
    // Same filters or not, home means a fresh look: held rows are released.
    // The snapshot is taken after this commit, against the restored filters.
    setViewEpoch((epoch) => epoch + 1);
    if (typeof window !== "undefined") window.scrollTo?.({ top: 0 });
    if (typeof document !== "undefined") document.getElementById("review-queue")?.focus?.({ preventScroll: true });
    announce("Back to the queue.");
  }, [announce]);
  const toggleCategoryFilter = useCallback((name) => setCategoryFilters((current) => toggleInSet(current, name)), []);
  // Transient: Escape and the empty-state button widen the view for now.
  const clearFilters = useCallback(() => {
    setStatusFilters(new Set());
    setCategoryFilters(new Set());
  }, []);
  // The rail's "All" is a choice, and is remembered like any other chip.
  const chooseAll = useCallback(() => {
    viewChosenRef.current = true;
    clearFilters();
  }, [clearFilters]);

  useEffect(() => {
    filteredPRNumbersRef.current = filteredPRs.map((pr) => pr.pr_number);
  }, [filteredPRs]);

  useEffect(() => {
    if (activePR == null) return;
    if (filteredPRs.some((pr) => pr.pr_number === activePR)) return;
    setActivePR(null);
  }, [activePR, filteredPRs]);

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

  // Selection feedback belongs to that selection; an Undo outlives it.
  useEffect(() => {
    setActionStatus((current) => (current && current.scope === "selection" && !current.undo ? null : current));
  }, [selected]);

  useEffect(() => {
    if (!manualCopyText) return;
    const node = manualCopyRef.current;
    if (!node) return;
    if (typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "center" });
    node.focus?.({ preventScroll: true });
    node.select?.();
  }, [manualCopyText]);

  useEffect(() => {
    if (!actionStatus || typeof window === "undefined") return undefined;
    // An Undo needs time to be noticed and reached; a confirmation does not.
    const timer = window.setTimeout(() => {
      if (mountRef.current) setActionStatus(null);
    }, actionStatus.undo ? 12000 : 4000);
    return () => window.clearTimeout(timer);
  }, [actionStatus]);

  // Focus follows the operator through Mark-as-read → Undo and back rather than
  // dropping to <body> each time the button they were on unmounts.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (actionStatus?.undo && focusUndoRef.current) {
      focusUndoRef.current = false;
      const undoButton = document.querySelector("[data-undo]");
      undoButton?.focus?.({ preventScroll: true });
      return;
    }
    if (!actionStatus && focusAfterUndoRef.current) {
      focusAfterUndoRef.current = false;
      const target = markReadButtonRef.current
        || rowRefs.current.get(activePRRef.current)
        || document.getElementById("review-queue");
      target?.focus?.({ preventScroll: true });
    }
  }, [actionStatus]);

  useEffect(() => {
    if (!tokenStatusMessage || tokenAction || typeof window === "undefined") return undefined;

    const timer = window.setTimeout(() => {
      if (mountRef.current) setTokenStatusMessage("");
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [tokenAction, tokenStatusMessage]);

  /* -------------------------------------------------------------- actions */

  const doFetch = useCallback(async () => {
    if (!init || scanInFlightRef.current || modeSwitchRef.current) return;
    scanInFlightRef.current = true;
    const useFixtures = settingsRef.current.useFixtures;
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
        useFixtures,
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
        storageSetJSON(queueStorageKey(STORAGE_KEYS.cache, useFixtures), result.mergedRecords),
        storageSetJSON(queueStorageKey(STORAGE_KEYS.scanHistory, useFixtures), result.nextHistory),
        storageSetJSON(queueStorageKey(STORAGE_KEYS.lastFetch, useFixtures), result.scanAt),
        storageSetJSON(scanWarningsKey(useFixtures), result.warnings),
      ]);

      const persistenceWarnings = [];
      if (!persistence[0]?.ok) persistenceWarnings.push("Scan completed, but cached PR data may not persist across sessions.");
      if (!persistence[1]?.ok) persistenceWarnings.push("Scan history may not persist across sessions.");
      if (!persistence[2]?.ok) persistenceWarnings.push("Last scan timestamp may not persist across sessions.");
      if (!mountRef.current) return;
      replaceWarnings([...result.warnings, ...persistenceWarnings]);
    } catch (scanError) {
      if (mountRef.current) setError(buildScanErrorMessage(scanError?.message));
    } finally {
      scanInFlightRef.current = false;
      if (mountRef.current) {
        setLoading(false);
        setPhase("");
      }
    }
  }, [init, replaceWarnings, updateRateLimitBucket]);

  const importScheduledArtifact = useCallback(async () => {
    if (scanInFlightRef.current || modeSwitchRef.current) return;
    const importBlockers = scheduledArtifactImportBlockers(scheduledArtifact, {
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      maxAgeHours: STALE_ARTIFACT_HOURS,
    });
    if (importBlockers.length) {
      pushWarnings(`Scheduled scan can\u2019t be imported. ${importBlockers.join(" ")}`);
      return;
    }
    const artifactPRs = sanitizeStoredRecords(scheduledArtifact?.prs);
    if (!artifactPRs.length) {
      setClipboardMessage("The latest scheduled scan has no PRs to import.");
      return;
    }

    const importStamp = isoDate(scheduledArtifact?.generated_at) || new Date().toISOString();
    if (scanHistoryRef.current.some((entry) => entry.scanned_at === importStamp)) {
      setClipboardMessage("This scheduled scan was already imported into the local queue.");
      return;
    }

    const existing = recordsRef.current;
    const merged = mergePRRecords(existing, artifactPRs, importStamp);
    const pruned = pruneCachedRecords(merged, [...starredRef.current]);
    const nextHistory = mergeScanHistory(scanHistoryRef.current, artifactPRs, importStamp, existing);

    recordsRef.current = pruned;
    scanHistoryRef.current = nextHistory;
    setRecords(pruned);
    setScanHistory(nextHistory);
    setLastFetch(new Date(importStamp));

    const imported = nextHistory.find((entry) => entry.scanned_at === importStamp)
      || { new_pr_numbers: [], updated_pr_numbers: [] };
    setClipboardMessage(`Imported scheduled scan results: ${imported.new_pr_numbers.length} new, ${imported.updated_pr_numbers.length} updated.`);

    setWarnings((current) => current.filter((warning) => !warning.startsWith(RESTORED_WARNING_PREFIX)));
    await Promise.all([
      persistJson(STORAGE_KEYS.cache, pruned, "Imported PR data may not persist across sessions."),
      persistJson(STORAGE_KEYS.scanHistory, nextHistory, "Scan history may not persist across sessions."),
      storageRemove(scanWarningsKey(settingsRef.current.useFixtures)),
    ]);
  }, [persistJson, scheduledArtifact]);

  const markSeen = useCallback((prNumbers) => {
    const next = new Set(seenRef.current);
    let changed = false;
    prNumbers.forEach((prNumber) => {
      if (!next.has(prNumber)) {
        next.add(prNumber);
        changed = true;
      }
    });
    if (!changed) return;
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [...next], "Read state may not persist across sessions.");
  }, [persistJson]);

  const dismissVisible = useCallback(() => {
    const targets = filteredPRNumbersRef.current.filter((prNumber) => !seenRef.current.has(prNumber));
    if (!targets.length) return;
    markSeen(targets);
    // Remember what was marked, not the whole prior set: a row read by hand in
    // the meantime must stay read when this is undone.
    bulkSeenUndoRef.current = targets;
    const n = targets.length;
    const plural = n === 1 ? "" : "s";
    if (typeof document !== "undefined" && document.activeElement === markReadButtonRef.current) {
      focusUndoRef.current = true;
    }
    announce(`Marked ${n} PR${plural} as read. Press u to undo.`);
    setActionStatus({
      kind: "read",
      scope: "queue",
      message: `Marked ${n} as read`,
      undoLabel: `Undo marking ${n} PR${plural} as read`,
      undo: () => {
        const marked = bulkSeenUndoRef.current;
        if (!marked) return;
        bulkSeenUndoRef.current = null;
        const restore = new Set(seenRef.current);
        marked.forEach((prNumber) => restore.delete(prNumber));
        seenRef.current = restore;
        setSeen(restore);
        void persistJson(STORAGE_KEYS.seen, [...restore], "Read state may not persist across sessions.");
        if (typeof document !== "undefined" && document.activeElement?.hasAttribute?.("data-undo")) {
          focusAfterUndoRef.current = true;
        }
        setActionStatus(null);
        announce(`Restored ${n} PR${plural} to unread`);
      },
    });
  }, [announce, markSeen, persistJson]);

  // One control toggles read state in both directions so it never has to
  // unmount under the operator's focus.
  const markUnseen = useCallback((prNumber, currentlyUnseen = false) => {
    if (currentlyUnseen) {
      markSeen([prNumber]);
      return;
    }
    if (!seenRef.current.has(prNumber)) return;
    const next = new Set(seenRef.current);
    next.delete(prNumber);
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [...next], "Read state may not persist across sessions.");
  }, [markSeen, persistJson]);

  const resetSeen = useCallback(() => {
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      const confirmed = window.confirm("Mark every PR in the queue as unread?");
      if (!confirmed) return;
    }

    const next = new Set();
    seenRef.current = next;
    setSeen(next);
    void persistJson(STORAGE_KEYS.seen, [], "Read state may not persist across sessions.");
  }, [persistJson]);

  const toggleStar = useCallback((prNumber) => {
    const next = new Set(starredRef.current);
    if (next.has(prNumber)) next.delete(prNumber);
    else next.add(prNumber);
    starredRef.current = next;
    setStarred(next);
    void persistJson(STORAGE_KEYS.starred, [...next], "Starred PRs may not persist across sessions.");
  }, [persistJson]);

  const activatePR = useCallback((prNumber) => {
    activePRRef.current = prNumber;
    setActivePR(prNumber);
  }, []);

  const toggleSelect = useCallback((prNumber) => {
    activatePR(prNumber);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(prNumber)) next.delete(prNumber);
      else next.add(prNumber);
      return next;
    });
  }, [activatePR]);

  const selectVisible = useCallback(() => {
    setSelected((current) => {
      const next = new Set(current);
      filteredPRNumbersRef.current.forEach((prNumber) => next.add(prNumber));
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    if (typeof document === "undefined") return;
    // The bar unmounts with the selection. Only move focus when it was in the
    // bar (or nowhere); a keyboard user mid-list keeps their place.
    const active = document.activeElement;
    const bar = document.getElementById("selection-actions");
    if (active && active !== document.body && !bar?.contains(active)) return;
    const row = rowRefs.current.get(activePRRef.current);
    const target = row && typeof row.focus === "function" ? row : document.getElementById("review-queue");
    if (!target) return;
    target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "nearest" });
  }, []);

  const toggleExpand = useCallback((prNumber) => {
    activatePR(prNumber);
    const opening = expandedPR !== prNumber;
    if (opening) markSeen([prNumber]);
    setExpandedPR((current) => current === prNumber ? null : prNumber);
    // A row expanded from the lower half of the screen otherwise opens its
    // detail entirely below the fold.
    if (opening && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        const row = rowRefs.current.get(prNumber);
        if (typeof row?.scrollIntoView !== "function") return;
        // The title first: its scroll margin clears the sticky stack. Then pull
        // the detail up, but only as far as the title's clearance allows.
        row.scrollIntoView({ block: "nearest" });
        const detail = row.querySelector(".detail");
        if (!detail || typeof window.scrollBy !== "function") return;
        const styles = window.getComputedStyle(row);
        const marginTop = parseFloat(styles.scrollMarginTop) || 0;
        const marginBottom = parseFloat(styles.scrollMarginBottom) || 0;
        const overflow = detail.getBoundingClientRect().bottom + marginBottom - window.innerHeight;
        if (overflow <= 0) return;
        const room = Math.max(0, row.getBoundingClientRect().top - marginTop);
        const distance = Math.min(overflow, room);
        if (distance > 0) window.scrollBy({ top: distance });
      });
    }
  }, [activatePR, expandedPR, markSeen]);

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
    const stamped = [];
    selectedPRs.forEach((pr) => {
      // Keep an earlier review timestamp; only newly reviewed PRs get stamped.
      if (!current[String(pr.pr_number)]) {
        current[String(pr.pr_number)] = reviewedAt;
        stamped.push(String(pr.pr_number));
      }
    });
    if (!stamped.length) return;
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
    bulkReviewUndoRef.current = { stamp: reviewedAt, keys: stamped };
    const n = stamped.length;
    const plural = n === 1 ? "" : "s";
    setActionStatus({
      kind: "reviewed",
      scope: "selection",
      message: `Marked ${n} PR${plural} reviewed`,
      undoLabel: `Undo marking ${n} PR${plural} reviewed`,
      undo: () => undoBulkReviewedRef.current?.(),
    });
    announce(`Marked ${n} PR${plural} reviewed. Press u to undo.`);
  }, [announce, persistJson, selectedPRs]);

  // Reverses only the last bulk mark, leaving PRs reviewed earlier untouched.
  const undoBulkReviewed = useCallback(() => {
    const last = bulkReviewUndoRef.current;
    if (!last) return;
    bulkReviewUndoRef.current = null;
    const current = { ...reviewedRef.current };
    let n = 0;
    for (const key of last.keys) {
      if (current[key] === last.stamp) { delete current[key]; n += 1; }
    }
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
    setActionStatus(null);
    announce(`Restored ${n} PR${n === 1 ? "" : "s"} to unreviewed`);
  }, [announce, persistJson]);
  // The status closes over a stable ref so it never captures a stale undo.
  const undoBulkReviewedRef = useRef(undoBulkReviewed);
  useLayoutEffect(() => { undoBulkReviewedRef.current = undoBulkReviewed; }, [undoBulkReviewed]);

  const markSelectedUnreviewed = useCallback(() => {
    if (!selectedPRs.length) return;
    const current = { ...reviewedRef.current };
    selectedPRs.forEach((pr) => {
      delete current[String(pr.pr_number)];
    });
    reviewedRef.current = current;
    setReviewed(current);
    void persistJson(STORAGE_KEYS.reviewed, current, "Reviewed state may not persist across sessions.");
    const n = selectedPRs.length;
    setActionStatus({ kind: "unreviewed", scope: "selection", message: `Marked ${n} PR${n === 1 ? "" : "s"} unreviewed` });
    announce(`Marked ${n} PR${n === 1 ? "" : "s"} unreviewed`);
  }, [announce, persistJson, selectedPRs]);

  const copySelectedLeoPrompt = useCallback(async () => {
    if (!selectedPRs.length) return;
    const prompt = withOverrideProvenance(buildLeoReviewPrompt(selectedPRs), selectedPRs);
    try {
      await copyToClipboard(prompt);
      setManualCopyText("");
      dismissWarning(COPY_FAILED_MESSAGE);
      setActionStatus({ kind: "copied", scope: "selection", which: "review", message: "Copied review prompt \u00b7 paste it into Brave Leo" });
      announce(`Copied review prompt for ${selectedPRs.length} PR${selectedPRs.length === 1 ? "" : "s"}`);
    } catch {
      setManualCopyText(prompt);
      setActionStatus({ kind: "failed", scope: "selection", message: "Couldn\u2019t copy \u00b7 use the Manual copy box above" });
      pushWarnings(COPY_FAILED_MESSAGE);
    }
  }, [announce, dismissWarning, pushWarnings, selectedPRs]);

  const copySelectedXPrompt = useCallback(async () => {
    if (!selectedPRs.length) return;
    const prompt = withOverrideProvenance(buildLeoPostPrompt(selectedPRs), selectedPRs);
    try {
      await copyToClipboard(prompt);
      setManualCopyText("");
      dismissWarning(COPY_FAILED_MESSAGE);
      setActionStatus({ kind: "copied", scope: "selection", which: "post", message: "Copied post prompt \u00b7 paste it into Brave Leo" });
      announce(`Copied post prompt for ${selectedPRs.length} PR${selectedPRs.length === 1 ? "" : "s"}`);
    } catch {
      setManualCopyText(prompt);
      setActionStatus({ kind: "failed", scope: "selection", message: "Couldn\u2019t copy \u00b7 use the Manual copy box above" });
      pushWarnings(COPY_FAILED_MESSAGE);
    }
  }, [announce, dismissWarning, pushWarnings, selectedPRs]);

  const copyVisibleQueueSnapshot = useCallback(async () => {
    if (!filteredPRs.length) return;
    const snapshot = buildQueueSnapshot(filteredPRs);
    try {
      await copyToClipboard(snapshot);
      setManualCopyText("");
      dismissWarning(COPY_FAILED_MESSAGE);
      const n = filteredPRs.length;
      setClipboardMessage(`Copied summary of ${n} visible PR${n === 1 ? "" : "s"}.`);
      announce(`Copied summary of ${n} visible PR${n === 1 ? "" : "s"}`);
    } catch {
      setManualCopyText(snapshot);
      pushWarnings(COPY_FAILED_MESSAGE);
    }
  }, [announce, dismissWarning, filteredPRs, pushWarnings]);

  const commitOverride = useCallback((prNumber, field, value) => {
    const key = String(prNumber);
    const current = overridesRef.current[key] || {};
    const next = {
      ...overridesRef.current,
      [key]: { ...current, [field]: value },
    };
    overridesRef.current = next;
    setOverrides(next);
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
    void persistJson(STORAGE_KEYS.overrides, next, "Manual overrides may not persist across sessions.");
  }, [persistJson]);

  const applyTokenValue = useCallback(async (nextToken, action) => {
    setTokenAction(action);
    setTokenStatusMessage(action === "clearing"
      ? "Clearing the GitHub token from this tab session\u2026"
      : "Saving the GitHub token for this tab session\u2026");
    try {
      const nextSettings = { ...settingsRef.current, githubToken: nextToken };
      // Keep the token live for this tab session while persistence continues
      // to flow through buildPersistedSettings(), which excludes it on write.
      settingsRef.current = nextSettings;
      tokenRef.current = nextToken;
      setSettings(nextSettings);
      setDraftToken(nextToken);
      const results = await Promise.all([
        storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings)),
        storageRemove(STORAGE_KEYS.githubToken),
      ]);
      if (!results[0]?.ok || !results[1]?.ok) {
        pushWarnings("GitHub token could not be fully removed from persistent browser storage.");
      }
      const refreshResult = await refreshRateLimits(nextToken, nextSettings.useFixtures);
      if (!mountRef.current) return;
      if (refreshResult?.ok === false) {
        pushWarnings(`GitHub rate limits could not be refreshed: ${refreshResult.error?.message || "unknown error"}`);
        setTokenStatusMessage(nextToken
          ? "GitHub token saved for this tab, but rate limits could not be refreshed."
          : "GitHub token cleared for this tab, but rate limits could not be refreshed.");
      } else {
        setTokenStatusMessage(nextToken ? "GitHub token updated for this tab." : "GitHub token cleared for this tab.");
      }
    } finally {
      if (mountRef.current) setTokenAction("");
    }
  }, [pushWarnings, refreshRateLimits]);

  const saveToken = useCallback(() => applyTokenValue(draftToken.trim(), "saving"), [applyTokenValue, draftToken]);
  const clearToken = useCallback(() => applyTokenValue("", "clearing"), [applyTokenValue]);

  const toggleFixtures = useCallback(async () => {
    if (scanInFlightRef.current || modeSwitchRef.current) return;
    modeSwitchRef.current = true;
    setSwitchingMode(true);
    setTokenStatusMessage("");
    const nextSettings = { ...settingsRef.current, useFixtures: !settingsRef.current.useFixtures };
    try {
      const queue = await loadQueueState(nextSettings.useFixtures, { onError: ({ label }) => {
        pushWarnings(storageReadWarning(label));
      } });
      if (!mountRef.current) return;
      applyQueueState(queue);
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      setSearchQuery("");
      setCategoryFilters(new Set());
      setScheduledArtifact(null);
      setRateLimits(null);
      setError(null);
      const persisted = await storageSetJSON(STORAGE_KEYS.settings, buildPersistedSettings(nextSettings));
      if (!persisted?.ok) pushWarnings("Settings may not persist across sessions.");
    } finally {
      modeSwitchRef.current = false;
      if (mountRef.current) setSwitchingMode(false);
    }
  }, [pushWarnings, applyQueueState]);

  const startFixtureDemo = useCallback(async () => {
    if (!settingsRef.current.useFixtures) await toggleFixtures();
    await doFetch();
  }, [doFetch, toggleFixtures]);

  /* ------------------------------------------------------------- keyboard */

  const moveActive = useCallback((delta) => {
    const numbers = filteredPRNumbersRef.current;
    if (!numbers.length) return;

    const index = numbers.indexOf(activePRRef.current);
    const nextIndex = index === -1
      ? (delta > 0 ? 0 : numbers.length - 1)
      : Math.min(numbers.length - 1, Math.max(0, index + delta));
    const nextNumber = numbers[nextIndex];

    activatePR(nextNumber);

    // Keyboard navigation is the only thing that moves the viewport; clicking a
    // row must not yank the page around under the pointer.
    const node = rowRefs.current.get(nextNumber);
    node?.focus({ preventScroll: true });
    if (typeof node?.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [activatePR]);

  // Resolve through the visible queue: filtering or searching can hide the row
  // the cursor was on, and acting on an invisible PR is a silent mutation.
  // A mutating key acts only on a row the operator has put the cursor on. With
  // no cursor it does nothing except say so, so a stray keypress from a button
  // or switch cannot star, read, or open the first row by accident.
  const withActive = useCallback((action) => () => {
    const numbers = filteredPRNumbersRef.current;
    if (!numbers.length) {
      announce("No PRs in this view.");
      return;
    }
    const current = numbers.includes(activePRRef.current) ? activePRRef.current : null;
    if (current == null) {
      announce("No PR is focused. Press j to move to the first one.");
      return;
    }
    action(current);
  }, [announce]);

  const keyboardHandlers = useMemo(() => ({
    onNext: () => moveActive(1),
    onPrev: () => moveActive(-1),
    onToggleSelect: withActive((prNumber) => {
      toggleSelect(prNumber);
      announce(`PR ${prNumber} ${selected.has(prNumber) ? "deselected" : "selected"}`);
    }),
    onStar: withActive((prNumber) => {
      toggleStar(prNumber);
      announce(`PR ${prNumber} ${starred.has(prNumber) ? "unstarred" : "starred"}`);
    }),
    onToggleReviewed: withActive((prNumber) => {
      toggleReviewed(prNumber);
      announce(`PR ${prNumber} marked ${reviewed[String(prNumber)] ? "unreviewed" : "reviewed"}`);
    }),
    onToggleExpand: withActive((prNumber) => {
      const opening = expandedPR !== prNumber;
      toggleExpand(prNumber);
      announce(`PR ${prNumber} details ${opening ? "shown" : "hidden"}`);
    }),
    onOpen: withActive((prNumber) => {
      const pr = filteredPRs.find((candidate) => candidate.pr_number === prNumber);
      if (!pr?.url || typeof window === "undefined") return;
      // Opening the PR is reading it, the same as following the title link.
      markSeen([prNumber]);
      window.open(pr.url, "_blank", "noopener,noreferrer");
    }),
    onCopyPrompt: () => { void copySelectedLeoPrompt(); },
    onCopyPostPrompt: () => { void copySelectedXPrompt(); },
    onToggleSelectionReviewed: () => {
      if (!selectedPRs.length) return;
      const unreviewed = selectedPRs.filter((pr) => !reviewed[String(pr.pr_number)]).length;
      if (unreviewed > 0) markSelectedReviewed();
      else markSelectedUnreviewed();
    },
    onToggleRead: withActive((prNumber) => {
      const wasUnread = !seenRef.current.has(prNumber);
      markUnseen(prNumber, wasUnread);
      announce(`PR ${prNumber} marked ${wasUnread ? "read" : "unread"}`);
    }),
    onMarkVisibleRead: () => dismissVisible(),
    onUndo: () => {
      if (!actionStatus?.undo) {
        announce("Nothing to undo.");
        return;
      }
      actionStatus.undo();
    },
    // Toggles: when every visible row is already selected, the same key
    // clears, so a keyboard user can always get out of a selection.
    onSelectVisible: () => {
      const numbers = filteredPRNumbersRef.current;
      if (numbers.length && numbers.every((prNumber) => selected.has(prNumber))) {
        clearSelection();
        announce("Selection cleared");
        return;
      }
      selectVisible();
      const n = numbers.length;
      announce(`Selected ${n} visible PR${n === 1 ? "" : "s"}`);
    },
    onFocusSearch: () => searchRef.current?.focus(),
    onShowShortcuts: () => setShowShortcuts(true),
    // Escape closes things; it never destroys work. Order is the most recent
    // narrowing first: the search being typed, an open row, a leftover query,
    // then stacked filters. A selection is cleared only by its own button.
    onEscape: (typing, target) => {
      if (typing) {
        if (target !== searchRef.current) return false;
        if (searchQuery) {
          setSearchQuery("");
          return true;
        }
        searchRef.current?.blur();
        return true;
      }
      // An open row that search has hidden is not on top of anything.
      if (expandedPR != null && filteredPRNumbersRef.current.includes(expandedPR)) {
        setExpandedPR(null);
        return true;
      }
      if (searchQuery) {
        setSearchQuery("");
        return true;
      }
      if (hasActiveFilters) {
        clearFilters();
        return true;
      }
      return false;
    },
  }), [
    actionStatus, announce, clearFilters, clearSelection, copySelectedLeoPrompt, copySelectedXPrompt, dismissVisible,
    expandedPR, markSeen, markUnseen, filteredPRs, hasActiveFilters, markSelectedReviewed, markSelectedUnreviewed,
    moveActive, reviewed, searchQuery, selectVisible, selected, selectedPRs, starred, toggleExpand, toggleReviewed,
    toggleSelect, toggleStar, withActive,
  ]);

  useQueueKeyboard({
    enabled: init && !switchingMode && !showSettings && !showShortcuts,
    handlers: keyboardHandlers,
  });

  /* ---------------------------------------------------------- health data */

  const artifactSummary = useMemo(() => {
    if (!scheduledArtifact) return null;
    const latestRun = scheduledArtifact.generated_at || scheduledArtifact.latest_scan?.scan_at;
    return {
      latestRun,
      newCount: scheduledArtifact.latest_scan?.new_pr_numbers?.length || 0,
      updatedCount: scheduledArtifact.latest_scan?.updated_pr_numbers?.length || 0,
      checkpointAdvanced: Boolean(scheduledArtifact.checkpoint_advanced),
      prCount: (scheduledArtifact.prs || []).length,
    };
  }, [scheduledArtifact]);

  const artifactAgeHours = artifactSummary ? ageInHours(artifactSummary.latestRun, currentTime) : null;
  const artifactStale = Number.isFinite(artifactAgeHours) && artifactAgeHours > STALE_ARTIFACT_HOURS;

  // The library states blockers in pipeline terms; the operator reads them in
  // terms of what it means for today's queue.
  const artifactImportBlockers = useMemo(() => {
    if (!scheduledArtifact) return [];
    const raw = scheduledArtifactImportBlockers(scheduledArtifact, {
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      maxAgeHours: STALE_ARTIFACT_HOURS,
      now: currentTime,
    });
    const translated = raw.map((reason) => {
      if (/older than/i.test(reason)) {
        return `The scheduled scan is more than ${STALE_ARTIFACT_HOURS} hours old, so it can\u2019t be imported. Scan brave-core for today instead.`;
      }
      if (/checkpoint/i.test(reason)) {
        return "The scheduled scan didn\u2019t finish cleanly, so its results can\u2019t be trusted yet.";
      }
      if (/schema|structure|evidence|owner|repo/i.test(reason)) {
        return "The scheduled scan file isn\u2019t in a form this app can read.";
      }
      return reason;
    });
    return uniqMessages(translated);
  }, [scheduledArtifact, currentTime]);

  // Blockers are what stops an import; warnings are everything else the scan
  // reported. The chip counts both; the panel shows them apart.
  const artifactWarnings = useMemo(() => uniqMessages([
    ...(scheduledArtifact?.checkpoint_blocked_reasons || []),
    ...(scheduledArtifact?.warnings || []),
  ]).filter((message) => !artifactImportBlockers.includes(message)), [artifactImportBlockers, scheduledArtifact]);
  const artifactIssueCount = artifactImportBlockers.length + artifactWarnings.length;

  const artifactImportStamp = useMemo(
    () => (scheduledArtifact ? isoDate(scheduledArtifact.generated_at) : null),
    [scheduledArtifact]
  );

  const artifactAlreadyImported = useMemo(
    () => Boolean(artifactImportStamp) && scanHistory.some((entry) => entry.scanned_at === artifactImportStamp),
    [artifactImportStamp, scanHistory]
  );

  // What importing would actually change, measured against the queue as it is
  // now, so a manual scan that already caught most of it is not re-offered.
  const importPreview = useMemo(() => {
    if (!scheduledArtifact || artifactAlreadyImported || artifactImportBlockers.length) return null;
    const artifactPRs = sanitizeStoredRecords(scheduledArtifact.prs);
    if (!artifactPRs.length) return null;
    const [entry] = mergeScanHistory([], artifactPRs, artifactImportStamp || new Date().toISOString(), records);
    const added = entry?.new_pr_numbers?.length || 0;
    const updated = entry?.updated_pr_numbers?.length || 0;
    return added + updated > 0 ? { added, updated, total: artifactPRs.length } : null;
  }, [artifactAlreadyImported, artifactImportBlockers.length, artifactImportStamp, records, scheduledArtifact]);

  const pendingImportCount = importPreview ? importPreview.added + importPreview.updated : 0;

  const rateWarning = useMemo(() => (
    !settings.useFixtures && (
      (rateLimits?.core && rateLimits.core.remaining <= Math.max(10, Math.round(rateLimits.core.limit * 0.15)))
      || (rateLimits?.search && rateLimits.search.remaining <= Math.max(4, Math.round(rateLimits.search.limit * 0.15)))
    )
  ), [rateLimits, settings.useFixtures]);

  // Every shortLabel is a substring of its label, so the aria-label built from
  // the long form contains whatever is visible at any breakpoint (WCAG 2.5.3).
  const health = useMemo(() => {
    if (settings.useFixtures) return { tone: "warn", label: "Sample data", shortLabel: "Sample", detail: "Sample queue; GitHub is not contacted" };
    if (rateWarning) {
      return { tone: "warn", label: "GitHub budget low", shortLabel: "Budget", detail: "GitHub rate limit is nearly exhausted" };
    }
    if (scheduledArtifactStatus === "error") {
      return { tone: "", label: "Scheduled scan unreadable", shortLabel: "Unreadable", detail: "The latest scheduled scan could not be read; a token may be needed" };
    }
    if (scheduledArtifactStatus === "loading") {
      return { tone: "", label: "Checking\u2026", shortLabel: "\u2026", detail: "Reading the latest scheduled scan" };
    }
    if (artifactStale) {
      const age = formatAge(artifactAgeHours);
      return { tone: "warn", label: `Scheduled scan stale ${age}`, shortLabel: age, detail: "The daily scheduled scan has not run recently" };
    }
    if (artifactIssueCount) {
      const n = artifactIssueCount;
      return { tone: "warn", label: `${n} scan warning${n === 1 ? "" : "s"}`, shortLabel: String(n), detail: "The scheduled scan reported warnings" };
    }
    if (artifactSummary) {
      const age = formatAge(artifactAgeHours);
      return { tone: "", ok: true, label: `Scheduled scan ${age} ago`, shortLabel: age, detail: "The scheduled scan is healthy; import status is shown separately" };
    }
    return { tone: "", label: "No scan published", shortLabel: "No scan", detail: "No scheduled scan published yet" };
  }, [artifactAgeHours, artifactIssueCount, artifactStale, artifactSummary, rateWarning, scheduledArtifactStatus, settings.useFixtures]);

  /* ------------------------------------------------------------- rendering */

  const hasRecords = effectivePRs.length > 0;

  // Section headers stick beneath whatever is already sticky above them. That
  // height depends on viewport and text size, so it is measured, not assumed;
  // a static (mobile) header contributes nothing.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const shell = shellRef.current;
    if (!shell) return undefined;

    const measure = () => {
      let total = 0;
      for (const selector of [".topbar", ".subbar"]) {
        const node = shell.querySelector(selector);
        if (node && window.getComputedStyle(node).position === "sticky") {
          total += node.getBoundingClientRect().height;
        }
      }
      shell.style.setProperty("--stack-h", `${Math.round(total)}px`);

      // Section heads scale with text size; the scroll margin must clear the
      // tallest one, not a guessed constant.
      const headHeights = [...shell.querySelectorAll(".entry--head")].map((node) => node.getBoundingClientRect().height);
      shell.style.setProperty("--head-h", `${Math.round(headHeights.length ? Math.max(...headHeights) : 0)}px`);

      // The selection bar is sticky at the bottom; j/k must not park a row under it.
      const bar = shell.querySelector(".selectionbar");
      shell.style.setProperty("--bar-h", `${Math.round(bar ? bar.getBoundingClientRect().height : 0)}px`);
    };

    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(shell);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [hasRecords, selectedCount, ledgerItems.length]);

  const scanLabel = loading
    ? (phase || "Scanning\u2026")
    : settings.useFixtures ? "Run sample scan" : "Scan brave-core";

  const brandSubtitle = [
    lastFetch ? `queue as of ${formatShortStamp(lastFetch)}` : "not scanned yet",
    `${MERGE_LOOKBACK_DAYS}d window`,
    latestScan ? `${latestScan.new_pr_numbers.length} from latest scan` : null,
  ].filter(Boolean).join(" · ");

  const rowRefCallbacks = useRef(new Map());
  const registerRow = useCallback((prNumber) => {
    let callback = rowRefCallbacks.current.get(prNumber);
    if (!callback) {
      callback = (node) => {
        if (node) rowRefs.current.set(prNumber, node);
        else rowRefs.current.delete(prNumber);
      };
      rowRefCallbacks.current.set(prNumber, callback);
    }
    return callback;
  }, []);

  const statusChips = [
    { id: "unread", label: "Unread", count: unreadCount, color: "var(--nightly)" },
    // "New" would promise "since I last looked"; this chip is exactly what the
    // most recent scan or import brought in, and says so.
    { id: "since-scan", label: "Latest scan", count: sinceScanCount, color: "var(--text-2)" },
    { id: "features", label: "Features", count: featureCount, color: "var(--text-2)" },
    { id: "starred", label: "Starred", count: starredCount, color: "var(--warn)" },
    { id: "reviewed", label: "Reviewed", count: reviewedCount, color: "var(--ok)" },
    { id: "low-confidence", label: "Low confidence", count: lowConfidenceCount, color: "var(--text-3)" },
  ];

  return (
    <div className="shell" ref={shellRef}>
      <a className="skip-link" href="#review-queue">Skip to review queue</a>
      <p className="visually-hidden" role="status" aria-live="polite">{announcement}</p>

      <header className="topbar">
        <div className="wrap topbar__inner">
          <div className="brand">
            <a className="brand__home" href="./" onClick={goHome} title="Home: back to the queue">
              <img className="brand__mark" src={braveNightlyIcon} alt="" width={30} height={30} />
              <h1 className="brand__title">brave-core / nightly tracker</h1>
            </a>
            <p className="brand__sub" title={brandSubtitle}>{brandSubtitle}</p>
          </div>

          <div className="topbar__actions">
            <button
              type="button"
              className="healthchip"
              data-tone={health.tone || undefined}
              aria-expanded={showHealth}
              aria-controls="tracker-health-panel"
              onClick={() => setShowHealth((value) => !value)}
              title={health.detail}
              aria-label={health.label}
            >
              <span
                className={loading ? "dot dot--pulse" : "dot"}
                style={{ background: health.tone ? "currentColor" : health.ok ? "var(--ok)" : "var(--text-3)" }}
                aria-hidden="true"
              />
              <span className="healthchip__long">{health.label}</span>
              <span className="healthchip__short">{health.shortLabel}</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon topbar__kbd"
              onClick={() => setShowShortcuts(true)}
              aria-label="Keyboard shortcuts"
            >
              <IconKeyboard />
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              onClick={() => setShowSettings(true)}
              aria-expanded={showSettings}
              aria-controls={SETTINGS_PANEL_ID}
              aria-label="Settings"
              title="Settings"
            >
              <IconSettings />
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={doFetch}
              disabled={!init || loading || switchingMode}
            >
              <IconRefresh />
              {scanLabel}
            </button>
          </div>
        </div>
        {loading && <div className="scanbar" aria-hidden="true" />}
      </header>

      {hasRecords && (
        <div className="subbar">
          <div className="wrap">
            <div className="subbar__row">
              <div className="search">
                <span className="search__icon"><IconSearch /></span>
                <input
                  id="tracker-queue-search"
                  ref={searchRef}
                  className="field"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search PRs, authors, labels, paths"
                  aria-label="Search queue"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="iconbtn search__clear"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                  >
                    <IconClose />
                  </button>
                ) : (
                  <span className="search__hint" aria-hidden="true">/</span>
                )}
              </div>

              <div className="segmented" role="group" aria-label="Sort order">
                <button
                  type="button"
                  className="segmented__btn"
                  aria-pressed={sortMode === "priority"}
                  onClick={() => setSortMode("priority")}
                >
                  Priority
                </button>
                <button
                  type="button"
                  className="segmented__btn"
                  aria-pressed={sortMode === "newest"}
                  onClick={() => setSortMode("newest")}
                >
                  Newest
                </button>
              </div>

              <div className="noisetoggle">
                <span aria-hidden="true">Hide noise</span>
                <ToggleSwitch
                  size="sm"
                  checked={hideNoise}
                  onClick={() => setHideNoise((value) => !value)}
                  label="Hide noise"
                  describedBy="hide-noise-description"
                />
                <span id="hide-noise-description" className="visually-hidden">
                  Keeps dependency bumps, CI churn, and other maintenance PRs out of the review queue.
                </span>
              </div>
            </div>

            <nav aria-label="Queue filters" className="railscroll">
              <div className="rail">
                <button
                  type="button"
                  className="chip"
                  style={{ "--chip-color": "var(--text-1)" }}
                  aria-pressed={!hasActiveFilters}
                  onClick={chooseAll}
                  title={hasActiveFilters ? "Clear filters" : undefined}
                >
                  <span>All</span>
                  <span className="chip__count">{chipCounts.all}</span>
                </button>

                {statusChips.map((chip) => (
                  <button
                    type="button"
                    key={chip.id}
                    className="chip"
                    style={{ "--chip-color": chip.color }}
                    aria-pressed={statusFilters.has(chip.id)}
                    data-empty={chip.count === 0 ? "true" : undefined}
                    onClick={() => toggleStatusFilter(chip.id)}
                  >
                    <span>{chip.label}</span>
                    <span className="chip__count">{chip.count}</span>
                  </button>
                ))}

                {railCategories.length > 0 && <span className="rail__sep" aria-hidden="true" />}

                {railCategories.map((category) => {
                  const meta = categoryStyle(category);
                  return (
                    <button
                      type="button"
                      key={category}
                      className="chip"
                      style={{ "--chip-color": meta.color }}
                      aria-pressed={categoryFilters.has(category)}
                      data-empty={(categoryCountMap[category] || 0) === 0 ? "true" : undefined}
                      onClick={() => toggleCategoryFilter(category)}
                      title={meta.short !== category ? category : undefined}
                    >
                      <span className="chip__swatch" aria-hidden="true" />
                      <span>{meta.short}</span>
                      <span className="chip__count">{categoryCountMap[category] || 0}</span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>
        </div>
      )}

      <main className="wrap" id="review-queue" tabIndex={-1}>
        {showHealth && (
          <div id="tracker-health-panel">
            <HealthPanel
              artifact={artifactSummary}
              status={scheduledArtifactStatus}
              errorMessage={scheduledArtifactError}
              ageHours={artifactAgeHours}
              ageLabel={formatAge(artifactAgeHours)}
              warnings={artifactWarnings}
              blockers={artifactImportBlockers}
              rateLimits={rateLimits}
              useFixtures={settings.useFixtures}
              imported={artifactAlreadyImported}
              latestRunLabel={formatDateTime(artifactSummary?.latestRun)}
              mergedSinceLabel={formatDateTime(scheduledArtifact?.merged_since)}
              sourcePath={`${SCHEDULED_SCAN_BRANCH}/${SCHEDULED_SCAN_ARTIFACT_PATH}`}
              trusted={artifactImportBlockers.length === 0 && !artifactStale}
              onRefresh={() => setArtifactRefresh((value) => value + 1)}
            />
          </div>
        )}

        <div className="notices">
          {settings.useFixtures && (
            <div className="notice notice--warn">
              <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="notice__body">
                Sample data &mdash; a demo queue kept apart from your live queue. Nothing here comes from brave-core.
              </div>
              <button type="button" className="btn" disabled={loading || switchingMode} onClick={() => { void toggleFixtures(); }}>Return to live queue</button>
            </div>
          )}
          {/* The empty state carries its own import call to action; this notice
              is for a queue that already exists. */}
          {hasRecords && importPreview && (
            <div className="notice notice--info">
              <IconDownload style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="notice__body">
                {describeImportPreview(importPreview, artifactSummary ? formatAge(artifactAgeHours) : null)}{" "}
                Importing costs no GitHub requests.
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => { void importScheduledArtifact(); }}
                disabled={loading}
              >
                Import {pendingImportCount} PR{pendingImportCount === 1 ? "" : "s"}
              </button>
            </div>
          )}

          {error && (
            <div className="notice notice--danger" role="alert">
              <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="notice__body">{error}</div>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}

          {warnings.map((warning) => (
            <div className="notice notice--warn" role="status" key={warning}>
              <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="notice__body">{warning}</div>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => dismissWarning(warning)}>
                Dismiss
              </button>
            </div>
          ))}

          {clipboardMessage && (
            <div className="notice notice--ok" role="status">
              <IconCheck style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="notice__body">{clipboardMessage}</div>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setClipboardMessage("")}>
                Dismiss
              </button>
            </div>
          )}
        </div>

        {manualCopyText && (
          <section className="panel" aria-labelledby="manual-copy-heading">
            <div className="panel__head">
              <h2 id="manual-copy-heading" className="panel__title">Manual copy</h2>
              <div style={{ display: "flex", gap: "var(--s-2)" }}>
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={() => {
                    manualCopyRef.current?.focus();
                    manualCopyRef.current?.select();
                  }}
                >
                  Select text
                </button>
                <button type="button" className="btn btn--quiet" onClick={() => setManualCopyText("")}>
                  Dismiss
                </button>
              </div>
            </div>
            <div className="panel__body">
              <textarea
                ref={manualCopyRef}
                className="field"
                readOnly
                value={manualCopyText}
                aria-label="Manual copy text"
                onFocus={(event) => event.currentTarget.select()}
                style={{ minHeight: 180 }}
              />
            </div>
          </section>
        )}

        {!init ? (
          <div role="status" className="empty">
            <p className="empty__body">Loading your queue…</p>
          </div>
        ) : !hasRecords && !loading ? (
          <section className="empty">
            <img className="empty__mark" src={braveNightlyIcon} alt="" width={46} height={46} />
            <h2 className="empty__title">Your review queue is empty</h2>
            <p className="empty__body">
              {settings.useFixtures
                ? "Sample data is on. Run a sample scan to explore the queue without touching GitHub."
                : pendingImportCount > 0
                  ? `${describeImportPreview(importPreview, null)} Importing costs no GitHub requests.`
                  : `Scan brave-core to pull the last ${MERGE_LOOKBACK_DAYS} days of merged PRs, sorted by likely impact, so you can pick what\u2019s worth covering.`}
            </p>
            <div className="empty__actions">
              {/* One flame per screen: the free import when it exists, else the scan. */}
              <button
                type="button"
                className={pendingImportCount > 0 ? "btn" : "btn btn--primary"}
                onClick={doFetch}
                disabled={loading}
              >
                <IconRefresh />
                {scanLabel}
              </button>
              {pendingImportCount > 0 ? (
                <button type="button" className="btn btn--primary" onClick={() => { void importScheduledArtifact(); }}>
                  <IconDownload />
                  Import {pendingImportCount} PR{pendingImportCount === 1 ? "" : "s"}
                </button>
              ) : !settings.useFixtures && (
                <button type="button" className="btn btn--quiet" onClick={() => { void startFixtureDemo(); }}>
                  Explore with sample data
                </button>
              )}
            </div>
          </section>
        ) : (
          <>
            {selectedCount > 0 && (
              <a className="skip-link" href="#selection-actions">
                Skip to selection actions ({selectedCount} selected)
              </a>
            )}
            <div className="ledger">
              {ledgerItems.map((item) => (item.kind === "head" ? (
                <div className="entry entry--head" key={item.key}>
                  <div className="entry__rail">
                    <span
                      className={item.group.isToday ? "daymark daymark--today" : "daymark"}
                      aria-hidden="true"
                    />
                  </div>
                  <div className={item.group.isToday ? "dayhead dayhead--today" : "dayhead"}>
                    <h2 className="dayhead__date">{item.group.label}</h2>
                    <span className="dayhead__count">{item.group.prs.length}</span>
                    <span className="dayhead__rule" aria-hidden="true" />
                  </div>
                </div>
              ) : (
                <PRRow
                  key={item.key}
                  pr={item.pr}
                  unseen={!seen.has(item.pr.pr_number)}
                  starred={starred.has(item.pr.pr_number)}
                  selected={selected.has(item.pr.pr_number)}
                  showUnreadTag={!unreadFilterActive}
                  showReadTag={unreadFilterActive}
                  active={activePR === item.pr.pr_number}
                  expanded={expandedPR === item.pr.pr_number}
                  reviewedAt={reviewed[String(item.pr.pr_number)] || null}
                  // Grouping by day already states the date; repeating it in
                  // every row is noise.
                  showMergeDate={sortMode !== "newest"}
                  // Priority bands below "Feature work" are pure impact
                  // partitions, so the header already said this.
                  showImpact={sortMode === "newest" || item.pr.is_feature}
                  onToggleSelect={toggleSelect}
                  onToggleExpand={toggleExpand}
                  onStar={toggleStar}
                  onToggleReviewed={toggleReviewed}
                  onCommitOverride={commitOverride}
                  onClearOverride={clearOverride}
                  onToggleSeen={markUnseen}
                  onActivate={activatePR}
                  registerRef={registerRow(item.pr.pr_number)}
                />
              )))}
            </div>

            {filteredPRs.length === 0 && !loading && (
              <section className="empty empty--inline">
                <h2 className="empty__title">{caughtUp ? "You\u2019re caught up" : "No PRs match this view"}</h2>
                <p className="empty__body">
                  {searchQuery
                    ? `Nothing in the queue matches "${searchQuery}".`
                    : caughtUp
                      ? "Nothing unread. Read PRs stay in the queue for reference."
                    : hasActiveFilters
                      ? "No PRs match every active filter. Remove one, or clear them all."
                    : hideNoise
                      ? "Everything here is currently classed as maintenance noise."
                      : "Try another filter."}
                </p>
                {(searchQuery || hasActiveFilters || hideNoise) && (
                  <div className="empty__actions">
                    {searchQuery && (
                      <button type="button" className="btn" onClick={() => setSearchQuery("")}>
                        Clear search
                      </button>
                    )}
                    {hasActiveFilters && (
                      <button type="button" className="btn" onClick={clearFilters}>
                        {caughtUp ? "Show read PRs" : "Clear filters"}
                      </button>
                    )}
                    {hideNoise && !searchQuery && !hasActiveFilters && (
                      <button type="button" className="btn" onClick={() => setHideNoise(false)}>
                        Show maintenance PRs
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {filteredPRs.length > 0 && (
              <div
                style={{
                  display: "flex",
                  gap: "var(--s-2)",
                  flexWrap: "wrap",
                  alignItems: "center",
                  marginTop: "var(--s-6)",
                  paddingTop: "var(--s-4)",
                  borderTop: "1px solid var(--line)",
                }}
              >
                <span className="eyebrow">
                  {filteredPRs.length} shown{heldCount > 0 ? ` \u00b7 ${heldCount} held` : ""}
                </span>
                {heldCount > 0 && (
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    onClick={refreshViewSnapshot}
                    title="These rows stayed put while you worked; refresh to apply the current filters"
                  >
                    {heldCount} no longer match — refresh view
                  </button>
                )}
                <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap", marginLeft: "auto" }}>
                  <button type="button" className="btn btn--quiet" onClick={selectVisible}>
                    Select visible
                  </button>
                  {visibleUnreadCount > 0 && (
                    <button type="button" className="btn btn--quiet" ref={markReadButtonRef} onClick={dismissVisible}>
                      <IconEye />
                      Mark {visibleUnreadCount} as read
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--quiet"
                    onClick={() => { void copyVisibleQueueSnapshot(); }}
                  >
                    <IconCopy />
                    Copy visible summary
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {selectedCount === 0 && actionStatus && (
          <div className="statusbar" role="region" aria-label="Last action">
            <span className="statusbar__message" data-kind={actionStatus.kind}>{actionStatus.message}</span>
            {actionStatus.undo && (
              <button
                type="button"
                className="btn btn--sm"
                data-undo="true"
                aria-label={actionStatus.undoLabel}
                onClick={actionStatus.undo}
              >
                Undo
              </button>
            )}
          </div>
        )}

        <SelectionBar
          count={selectedCount}
          hiddenCount={selectedCount - filteredPRs.filter((pr) => selected.has(pr.pr_number)).length}
          unreviewedCount={selectedPRs.filter((pr) => !reviewed[String(pr.pr_number)]).length}
          status={actionStatus}
          onUndo={actionStatus?.undo}
          undoLabel={actionStatus?.undoLabel}
          onCopyReviewPrompt={() => { void copySelectedLeoPrompt(); }}
          onCopyXPrompt={() => { void copySelectedXPrompt(); }}
          onMarkReviewed={markSelectedReviewed}
          onMarkUnreviewed={markSelectedUnreviewed}
          onClear={clearSelection}
        />
      </main>

      {showSettings && (
        <SettingsDialog
          panelId={SETTINGS_PANEL_ID}
          settings={settings}
          draftToken={draftToken}
          tokenStatusMessage={tokenStatusMessage}
          tokenAction={tokenAction}
          scanBusy={loading || switchingMode}
          setDraftToken={setDraftToken}
          onSaveToken={saveToken}
          onClearToken={clearToken}
          onToggleFixtures={toggleFixtures}
          onResetSeen={resetSeen}
          seenCount={seen.size}
          scheduledScanBranch={SCHEDULED_SCAN_BRANCH}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
    </div>
  );
}
