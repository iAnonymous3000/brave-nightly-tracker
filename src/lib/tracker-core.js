export const STORAGE_KEYS = {
  cache: "brave-nightly-v3:cache",
  lastFetch: "brave-nightly-v3:last-fetch",
  seen: "brave-nightly-v3:seen",
  starred: "brave-nightly-v3:starred",
  // Legacy migration key only. Tokens now stay in memory for the current tab
  // and callers explicitly remove this storage entry during init/save flows.
  githubToken: "brave-nightly-v3:github-token",
  overrides: "brave-nightly-v3:overrides",
  reviewed: "brave-nightly-v3:reviewed",
  scanHistory: "brave-nightly-v3:scan-history",
  settings: "brave-nightly-v3:settings",
};

export const CATEGORY_META = {
  "Privacy & Security": { color: "#2ecc71", bg: "#0f1f15", icon: "\u{1F6E1}\uFE0F" },
  "Brave Shields": { color: "#e67e22", bg: "#1f150f", icon: "\u26A1" },
  "Brave Wallet": { color: "#9b59b6", bg: "#170f1f", icon: "\u{1F4B0}" },
  "Brave Search": { color: "#1abc9c", bg: "#0f1a1f", icon: "\u{1F50D}" },
  "Leo AI": { color: "#e74c8b", bg: "#1f0f1a", icon: "\u{1F916}" },
  "UI/UX": { color: "#3498db", bg: "#0f131f", icon: "\u{1F3A8}" },
  Performance: { color: "#f1c40f", bg: "#1f1a0f", icon: "\u2699\uFE0F" },
  Networking: { color: "#8e44ad", bg: "#130f1a", icon: "\u{1F310}" },
  "Brave Origin": { color: "#ff6b9d", bg: "#1f0f14", icon: "\u2B50" },
  Infrastructure: { color: "#636e72", bg: "#111214", icon: "\u{1F527}" },
  Other: { color: "#95a5a6", bg: "#0f0f11", icon: "\u{1F4CB}" },
};

export const IMPACT_META = {
  high: { color: "#ff6b6b", bg: "#2a1212", label: "HIGH" },
  medium: { color: "#ffa94d", bg: "#2a1e12", label: "MED" },
  low: { color: "#69db7c", bg: "#122a15", label: "LOW" },
  noise: { color: "#777", bg: "#151515", label: "NOISE" },
};

export const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_META));
export const VALID_IMPACTS = new Set(Object.keys(IMPACT_META));

export const DEFAULT_SETTINGS = {
  githubToken: "",
  useFixtures: false,
};

export const LOW_CONFIDENCE_THRESHOLD = 0.64;
export const CLASSIFICATION_CHUNK_SIZE = 16;
export const MERGE_LOOKBACK_DAYS = 7;
export const MAX_KEY_PATHS = 8;
export const MAX_HISTORY_ENTRIES = 40;
export const CACHE_PRUNE_MAX_AGE_DAYS = 30;
export const CACHE_PRUNE_TARGET_SIZE = 500;

const IGNORED_LABEL_PATTERNS = [
  /^ci\//i,
  /^skip[-/]/i,
  /^pull[-/ ]merge$/i,
  /^merge$/i,
  /^automerge/i,
  /^backport/i,
  /^uplift/i,
  /^release[-/]/i,
];

const LOCALIZATION_TEXT_PATTERNS = [
  /\btranslation(s)?\b/i,
  /\blocali[sz](ation|e|ed|ing)?\b/i,
  /\bi18n\b/i,
  /\bl10n\b/i,
  /\blocale(s)?\b/i,
];

const LOCALIZATION_PATH_PATTERNS = [
  /\.lproj\//i,
  /\.strings$/i,
  /\.grd$/i,
  /\.xtb$/i,
  /(^|\/)locales?\//i,
  /(^|\/)translations?\//i,
  /(^|\/)i18n\//i,
  /(^|\/)l10n\//i,
];

const PATH_CATEGORY_RULES = [
  {
    category: "Brave Wallet",
    weight: 4,
    patterns: [
      /\bbrave[_-]?wallet(?=\b|[A-Z_./-])/i,
      /\bwallet(s)?(?=\b|[A-Z_./-])/i,
      /\bweb3\b/i,
      /\bsolana\b/i,
      /\beth(ereum)?\b/i,
      /\bbitcoin\b/i,
    ],
  },
  {
    category: "Brave Shields",
    weight: 4,
    patterns: [
      /\bshield(s)?\b/i,
      /\bad[-_ ]?block/i,
      /\bcosmetic filtering\b/i,
      /\bfilterlist(s)?\b/i,
      /\bbrave[_-]?shields?(?=\b|[A-Z_./-])/i,
      /\bcontent[-_ ]block/i,
    ],
  },
  {
    category: "Brave Search",
    weight: 4,
    patterns: [
      /\bbrave[_-]?search(?=\b|[A-Z_./-])/i,
      /\bsearchbox\b/i,
      /\bsearch engine\b/i,
      /\bnew tab search\b/i,
      /\barea\/search\b/i,
    ],
  },
  {
    category: "Leo AI",
    weight: 4,
    patterns: [
      /\bleo(?=\b|[A-Z_./-])/i,
      /\bleo[-_ ]?ai(?=\b|[A-Z_./-])/i,
      /\bbrave[-_ ]?ai(?=\b|[A-Z_./-])/i,
      /\bleo assistant\b/i,
      /\bleo summarizer\b/i,
    ],
  },
  {
    category: "Privacy & Security",
    weight: 4,
    patterns: [
      /privacy/i,
      /security/i,
      /\bfingerprint(ing)?\b/i,
      /\bcookie(s)?\b/i,
      /\bpermission(s)?\b/i,
      /\btracking\b/i,
      /\btor\b/i,
      /\bvpn\b/i,
      /\bsafe.?browsing\b/i,
    ],
  },
  {
    category: "UI/UX",
    weight: 3,
    patterns: [
      /\btoolbar\b/i,
      /\bomnibox\b/i,
      /\bsidebar\b/i,
      /\bdialog\b/i,
      /\bwebui\b/i,
      /\bsettings\b/i,
      /\bmenu\b/i,
      /\btab(s|strip|bed)?\b/i,
      /\bpanel\b/i,
      /\btheme(s)?\b/i,
    ],
  },
  {
    category: "Performance",
    weight: 3,
    patterns: [
      /\bperf(ormance)?\b/i,
      /\bspeed\b/i,
      /\blatency\b/i,
      /\boptimi[sz](e|ed|ing|ation)?\b/i,
      /\bmemory\b/i,
    ],
  },
  {
    category: "Networking",
    weight: 3,
    patterns: [
      /\bnetwork(ing)?\b/i,
      /\bproxy\b/i,
      /\bdns\b/i,
      /\bipfs\b/i,
      /\bsocket(s)?\b/i,
      /\bconnect(ion|ivity)?\b/i,
      /\bnet\/\b/i,
    ],
  },
  {
    category: "Brave Origin",
    weight: 4,
    patterns: [
      /\bbrave[-_ ]?origin(?=\b|[A-Z_./-])/i,
      /\borigin premium\b/i,
      /\borigin subscription\b/i,
    ],
  },
  {
    category: "Infrastructure",
    weight: 3,
    patterns: [
      /\bthird_party\b/i,
      /\btoolchain\b/i,
      /\bbuild system\b/i,
      /\bscript(s)?\b/i,
      /\bci\b/i,
      /\bworkflow(s)?\b/i,
      /\btest(s|ing)?\b/i,
      /\bdeps?\b/i,
      /\bdependenc(y|ies)\b/i,
      /\bversion\b/i,
      /\bchromium\b/i,
    ],
  },
];

const NOISE_PATTERNS = [
  /\bdeps?\b/i,
  /\broll\b/i,
  /\bbump\b/i,
  /\brefactor\b/i,
  /\bcleanup\b/i,
  /\bclean up\b/i,
  /\btest(s|ing)?\b/i,
  /\bci\b/i,
  /\bworkflow\b/i,
  /\btoolchain\b/i,
  /\bversion\b/i,
  /\bpin\b/i,
  /\brevert\b/i,
];

const FEATURE_PATTERNS = [
  /\badd(s|ed|ing)?\b/i,
  /\benable(s|d|ing)?\b/i,
  /\bintroduc(es|ed|ing)?\b/i,
  /\bnew\b/i,
  /\bsupport(s|ed|ing)?\b/i,
  /\ballow(s|ed|ing)?\b/i,
  /\bexpose(s|d|ing)?\b/i,
  /\bsetting(s)?\b/i,
  /\boption(s)?\b/i,
  /\bpanel\b/i,
  /\bdialog\b/i,
  /\btoggle(s|d|ing)?\b/i,
];

const MEDIUM_SIGNAL_PATTERNS = [
  /\bfix(es|ed|ing)?\b/i,
  /\bimprov(es|ed|ing)?\b/i,
  /\bprivacy\b/i,
  /\bsecurity\b/i,
  /\bprotect(ion|s)?\b/i,
  /\boptimi(s|z)e(s|d|ing)?\b/i,
];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function uniqStrings(values) {
  return [...new Set((values || []).filter(Boolean))];
}

function isIgnoredLabel(label) {
  return IGNORED_LABEL_PATTERNS.some((pattern) => pattern.test(label));
}

function looksLikeLocalizationText(text) {
  return LOCALIZATION_TEXT_PATTERNS.some((pattern) => pattern.test(text || ""));
}

function looksLikeLocalizationPath(path) {
  return LOCALIZATION_PATH_PATTERNS.some((pattern) => pattern.test(path || ""));
}

export function normalizeTrackerLabels(values) {
  return uniqStrings(values).filter((label) => !isIgnoredLabel(label));
}

export function chunkArray(values, size) {
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error("chunkArray size must be a positive integer.");
  }

  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

export function startOfUtcDayDaysAgo(days, from = new Date()) {
  const copy = new Date(from);
  copy.setUTCDate(copy.getUTCDate() - days);
  copy.setUTCHours(0, 0, 0, 0);
  return copy;
}

export function isoDate(dateLike) {
  if (!dateLike) return null;
  const date = new Date(dateLike);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function shortDate(dateLike) {
  const iso = isoDate(dateLike);
  return iso ? iso.slice(0, 10) : null;
}

export function cleanPRBody(text) {
  if (!text) return "";
  return String(text)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/\r/g, "")
    .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function excerpt(text, maxLength = 320) {
  const normalized = cleanPRBody(text).replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return normalized.slice(0, Math.max(0, maxLength - 3)).trimEnd() + "...";
}

export function extractJsonArray(raw) {
  const cleaned = String(raw || "").replace(/```json|```/gi, "").trim();
  let foundPrimitiveArray = false;

  for (let start = 0; start < cleaned.length; start += 1) {
    if (cleaned[start] !== "[") continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let end = start; end < cleaned.length; end += 1) {
      const char = cleaned[end];

      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }

      if (char === "\"") {
        inString = true;
        continue;
      }

      if (char === "[") depth += 1;
      if (char === "]") {
        depth -= 1;
        if (depth === 0) {
          const candidate = cleaned.slice(start, end + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (Array.isArray(parsed)) {
              const looksLikeStructuredArray = parsed.length === 0
                || parsed.some((item) => typeof item === "object" && item !== null);
              if (looksLikeStructuredArray) return parsed;
              foundPrimitiveArray = true;
            }
          } catch {
            // Keep scanning; model responses may contain bracketed prose before JSON.
          }
          break;
        }
      }
    }
  }

  if (foundPrimitiveArray) {
    throw new Error("Expected a JSON array of objects in response, but only found primitive values.");
  }

  throw new Error("No valid JSON array found in response.");
}

export function normalizeSearchItem(item) {
  return {
    pr_number: item.number,
    title: item.title || `PR #${item.number}`,
    author: item.user?.login || "unknown",
    // Search results expose closed_at, not merged_at. For is:merged queries this is a safe
    // provisional timestamp until pull request enrichment replaces it with the canonical merged_at.
    merged_at: shortDate(item.closed_at),
    merged_at_full: isoDate(item.closed_at),
    updated_at: isoDate(item.updated_at),
    url: item.html_url,
    labels: normalizeTrackerLabels((item.labels || []).map((label) => (typeof label === "string" ? label : label?.name))),
    milestone: item.milestone?.title || null,
    body_excerpt: excerpt(item.body),
    body: cleanPRBody(item.body),
    api_url: item.pull_request?.url || null,
  };
}

function normalizePathLike(value) {
  return typeof value === "string" ? value : value?.filename || "";
}

function scorePath(pathLike, record = {}) {
  const path = normalizePathLike(pathLike);
  const lower = path.toLowerCase();
  let score = 0;

  if (!path) return score;
  if (/^components\//.test(lower) || /^browser\//.test(lower) || /^ios\//.test(lower) || /^android\//.test(lower)) score += 4;
  if (/webui|settings|dialog|panel|view|toolbar|omnibox|leo|wallet|search|shields|privacy|origin/.test(lower)) score += 5;
  if (/service|controller|handler|provider|api/.test(lower)) score += 2;
  if (/test|spec|mock|fixture|snapshot|docs?\//.test(lower)) score -= 3;
  if (looksLikeLocalizationPath(path)) score -= 6;
  if (/third_party|node_modules|package-lock|pnpm-lock|yarn.lock/.test(lower)) score -= 4;
  score += Math.min(record.changes || 0, 50) / 10;
  return score;
}

export function pickKeyPaths(files, limit = MAX_KEY_PATHS) {
  return (files || [])
    .map((file) => ({
      filename: normalizePathLike(file),
      changes: file?.changes || 0,
      score: scorePath(file, file),
    }))
    .filter((file) => file.filename)
    .sort((a, b) => b.score - a.score || b.changes - a.changes || a.filename.localeCompare(b.filename))
    .slice(0, limit)
    .map((file) => file.filename);
}

function collectSignals(pr) {
  return [
    pr.title,
    ...(pr.labels || []),
    pr.milestone,
    pr.body_excerpt,
    ...(pr.key_paths || []),
  ].filter(Boolean).join("\n");
}

export function inferCategoryHint(pr) {
  const signals = collectSignals(pr);
  const scores = new Map(Object.keys(CATEGORY_META).map((category) => [category, 0]));

  for (const rule of PATH_CATEGORY_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(signals)) {
        scores.set(rule.category, (scores.get(rule.category) || 0) + rule.weight);
      }
    }
  }

  const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [bestCategory, bestScore] = sorted[0];
  const [, secondScore = 0] = sorted[1] || [];
  if (!bestScore) {
    return { category: "Other", confidence: 0.42 };
  }

  const isTied = bestScore > 0 && bestScore === secondScore;
  const confidence = isTied
    ? clamp(0.35 + bestScore * 0.05, 0.35, 0.6)
    : clamp(0.45 + bestScore * 0.08, 0.45, 0.94);
  return { category: bestCategory, confidence };
}

function normalizeTitleForSummary(title) {
  return String(title || "")
    .replace(/^\[[^\]]+\]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sentence(text) {
  if (!text) return "";
  const trimmed = text.trim();
  const normalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
}

function looksLikeNoise(pr) {
  const textSignals = [
    pr.title,
    pr.body_excerpt,
    ...(pr.labels || []),
  ].filter(Boolean).join(" ");
  const keyPaths = pr.key_paths || [];
  const signals = [textSignals, ...keyPaths].filter(Boolean).join(" ");
  const allPathsLocalization = keyPaths.length > 0 && keyPaths.every((path) => looksLikeLocalizationPath(path));

  if (NOISE_PATTERNS.some((pattern) => pattern.test(signals))) {
    return !FEATURE_PATTERNS.some((pattern) => pattern.test(signals));
  }

  if (allPathsLocalization) {
    return true;
  }

  if (looksLikeLocalizationText(textSignals) && (keyPaths.length === 0 || keyPaths.every((path) => looksLikeLocalizationPath(path) || /resources?/i.test(path)))) {
    return true;
  }

  if (keyPaths.length > 0 && keyPaths.every((path) => /test|spec|mock|fixture|docs|third_party|build|script|workflow/i.test(path))) {
    return true;
  }

  return false;
}

function inferFeature(pr) {
  const signals = [
    pr.title,
    pr.body_excerpt,
    ...(pr.labels || []),
    ...(pr.key_paths || []),
  ].filter(Boolean).join(" ");

  if (looksLikeNoise(pr)) return false;

  const featureHits = FEATURE_PATTERNS.filter((pattern) => pattern.test(signals)).length;
  const productSurfaceHit = (pr.key_paths || []).some((path) => /wallet|shields|search|leo|settings|dialog|panel|toolbar|sidebar/i.test(path));
  const milestoneSignal = /nightly/i.test(pr.milestone || "");

  return featureHits >= 2 || (featureHits >= 1 && productSurfaceHit && milestoneSignal);
}

export function buildHeuristicClassification(pr) {
  const categoryHint = inferCategoryHint(pr);
  const title = normalizeTitleForSummary(pr.title);
  const noise = looksLikeNoise(pr);
  const isFeature = inferFeature(pr);

  let impact = "low";
  if (noise) {
    impact = "noise";
  } else if (isFeature) {
    impact = "high";
  } else if (MEDIUM_SIGNAL_PATTERNS.some((pattern) => pattern.test(collectSignals(pr))) || /nightly/i.test(pr.milestone || "")) {
    impact = "medium";
  }

  const summary = title
    ? sentence(title)
    : sentence(`Updates ${categoryHint.category === "Other" ? "Brave" : categoryHint.category} code.`);

  const confidenceBoost = noise ? 0.12 : isFeature ? 0.08 : 0;
  return {
    pr_number: pr.pr_number,
    category: categoryHint.category,
    impact,
    summary,
    is_feature: isFeature,
    confidence: clamp(categoryHint.confidence + confidenceBoost, 0.4, 0.93),
    classifier_source: "heuristic",
  };
}

export function normalizeClassification(raw, pr) {
  const fallback = buildHeuristicClassification(pr);
  const confidenceRaw = Number(raw?.confidence);
  const confidence = Number.isFinite(confidenceRaw)
    ? clamp(confidenceRaw, 0, 1)
    : fallback.confidence;

  return {
    pr_number: pr.pr_number,
    category: VALID_CATEGORIES.has(raw?.category) ? raw.category : fallback.category,
    impact: VALID_IMPACTS.has(raw?.impact) ? raw.impact : fallback.impact,
    summary: typeof raw?.summary === "string" && raw.summary.trim() ? sentence(raw.summary.trim()) : fallback.summary,
    is_feature: typeof raw?.is_feature === "boolean" ? raw.is_feature : fallback.is_feature,
    confidence,
    classifier_source: raw?.classifier_source || (raw ? "llm" : fallback.classifier_source),
  };
}

export function buildClassificationInputHash(pr) {
  return [
    pr.title,
    ...(pr.labels || []),
    pr.milestone,
    pr.body_excerpt,
    String(pr.changed_files_count ?? ""),
    ...(pr.key_paths || []),
  ].filter(Boolean).join("|");
}

function bulletList(values, fallback = "none") {
  return values && values.length ? values.map((value) => `- ${value}`).join("\n") : `- ${fallback}`;
}

function formatPromptPR(pr, {
  includeBodyExcerpt = false,
  includeChangedFilesCount = false,
} = {}) {
  const lines = [
    `PR #${pr.pr_number}: ${pr.title}`,
    `URL: ${pr.url}`,
    `Author: @${pr.author}`,
    `Merged: ${pr.merged_at || "unknown"}`,
    `Milestone: ${pr.milestone || "none"}`,
    `Heuristic category: ${pr.category}`,
    `Impact: ${pr.impact}`,
    `Feature: ${pr.is_feature ? "yes" : "no"}`,
    `Confidence: ${Math.round(Number(pr.confidence || 0) * 100)}%`,
    `Summary: ${pr.summary || "none"}`,
    `Labels:\n${bulletList(pr.labels || [])}`,
    `Key paths:\n${bulletList(pr.key_paths || [])}`,
  ];

  if (includeChangedFilesCount) {
    lines.splice(8, 0, `Changed files: ${Number.isFinite(pr.changed_files_count) ? pr.changed_files_count : "unknown"}`);
  }

  if (includeBodyExcerpt) {
    lines.push(`Body excerpt: ${pr.body_excerpt || "none"}`);
  }

  return lines.join("\n");
}

export function buildLeoReviewPrompt(prs) {
  const records = sortPRs(prs || []);
  return `You are helping review merged pull requests from brave/brave-core for a Brave Nightly change tracker.

Goal:
- identify what is genuinely user-facing or strategically meaningful
- call out maintenance or localization noise
- highlight what is worth watching for Brave Nightly coverage

Instructions:
- use only the evidence below
- do not invent product behavior that is not supported by the PR title, labels, milestone, or file paths
- when uncertain, say that you are uncertain
- if multiple PRs are related, group them together

Return your answer in this format:
1. Top 3 most noteworthy changes
2. PR-by-PR review with:
   - why it matters
   - whether it looks user-facing
   - whether it seems post-worthy for X
   - a sharper plain-English summary if the current one is weak
3. Anything that looks like maintenance noise and should probably be ignored

PRs:

${records.map((pr) => formatPromptPR(pr)).join("\n\n")}`;
}

export function buildLeoPostPrompt(prs) {
  const records = sortPRs(prs || []);
  return `You are drafting final-ready Brave Nightly coverage for X based on merged brave/brave-core pull requests.

Goal:
- turn these PRs into accurate, specific post ideas
- emphasize what users would notice or why the change matters
- avoid hype, filler, and claims beyond the evidence

Editorial bar:
- write like a sharp product editor, not a release note generator
- lead with the concrete user-visible change, not the PR mechanics
- prefer plain English over internal jargon
- if the evidence is too thin for a good post, say so plainly

Instructions:
- use only the evidence below
- if a PR looks like maintenance noise, say so instead of forcing a post
- prefer shipping signals, new settings, UI changes, privacy improvements, wallet/search/leo/origin features
- do not claim general release availability unless the evidence clearly supports it; Nightly is the safe default when the milestone points there
- do not mention PR numbers, file paths, labels, or internal implementation details in the draft itself
- avoid emojis, hashtags, rhetorical questions, all caps, and vague phrasing like "more improvements"
- do not write three near-duplicate drafts; each draft should take a meaningfully different angle
- use stronger verbs like "adds", "shows", "clarifies", or "improves" only when the evidence supports them
- if a change looks more like a refactor, prep step, or maintenance task, say "not post-worthy yet"

Return:
1. Best angle
   - a one-sentence headline for the strongest update
   - one sentence on why it matters to users
   - whether it is strong enough for a standalone X post: yes or no
2. Candidate X posts
   - provide 1 to 3 posts under 240 characters each
   - make each one materially different in angle or framing
   - if nothing here is strong enough, write "No post recommended"
3. Optional thread outline
   - only include this if 2 or more PRs clearly belong together
   - opener plus 2 to 4 follow-up bullets
4. Claims to verify before posting
   - list any claims that are uncertain, inferred, or should be checked in product before posting

PRs:

${records.map((pr) => formatPromptPR(pr, {
    includeBodyExcerpt: true,
    includeChangedFilesCount: true,
  })).join("\n\n")}`;
}

export function buildClassificationPrompt(prs) {
  const formatted = prs.map((pr) => {
    const hint = inferCategoryHint(pr);
    return [
      `#${pr.pr_number}: "${pr.title}" by @${pr.author}`,
      `labels: ${(pr.labels || []).join(", ") || "none"}`,
      `milestone: ${pr.milestone || "none"}`,
      `merged_at: ${pr.merged_at || "unknown"}`,
      `changed_files_count: ${pr.changed_files_count ?? "unknown"}`,
      `key_paths: ${(pr.key_paths || []).join(", ") || "none"}`,
      `body_excerpt: ${pr.body_excerpt || "none"}`,
      `heuristic_guess (may be wrong): ${hint.category} (${hint.confidence.toFixed(2)})`,
    ].join("\n");
  }).join("\n\n");

  return `You are classifying merged PRs from brave/brave-core for a Brave Nightly change tracker. Focus on user-facing changes, privacy/security improvements, settings changes, new UI, and signals of Brave's roadmap.

Use the title, labels, milestone, changed_files_count, key_paths, and body excerpt as the source material. Key paths are especially important: if a PR touches wallet-specific paths like components/brave_wallet/, that is strong evidence for Brave Wallet even if the title is vague.

Return ONLY a JSON array where each object has:
- "pr_number": integer matching the input
- "category": one of "Privacy & Security", "Brave Shields", "Brave Wallet", "Brave Search", "Leo AI", "UI/UX", "Performance", "Networking", "Brave Origin", "Infrastructure", "Other"
- "impact": "high", "medium", "low", or "noise"
- "summary": 1 concise sentence in plain English explaining what changed
- "is_feature": boolean, true only for genuinely new functionality, new settings, new UI, or early feature exposure
- "confidence": number between 0 and 1 representing how confident you are in the classification

Be aggressive about marking dependency rolls, CI changes, test-only changes, boilerplate, and routine refactors as "noise". Milestones like "1.89.x - Nightly" are strong evidence that a change is actively shipping into Nightly.

PRs to classify:
${formatted}

JSON array only. No markdown, no backticks, no prose.`;
}

export function applyOverrides(prs, overrides = {}) {
  return prs.map((pr) => {
    const override = overrides[String(pr.pr_number)] || {};
    return {
      ...pr,
      category: VALID_CATEGORIES.has(override.category) ? override.category : pr.category,
      impact: VALID_IMPACTS.has(override.impact) ? override.impact : pr.impact,
      manual_override: override,
      has_manual_override: "category" in override || "impact" in override,
    };
  });
}

export function mergePRRecords(existingRecords, incomingRecords, scannedAt) {
  const byNumber = new Map((existingRecords || []).map((record) => [record.pr_number, record]));

  for (const incoming of incomingRecords) {
    const previous = byNumber.get(incoming.pr_number) || {};
    const cleanedIncoming = Object.fromEntries(
      Object.entries(incoming).filter(([, value]) => value !== undefined)
    );
    byNumber.set(incoming.pr_number, {
      ...previous,
      ...cleanedIncoming,
      first_seen_at: previous.first_seen_at || scannedAt,
      last_scanned_at: scannedAt,
    });
  }

  return [...byNumber.values()];
}

export function mergeScanHistory(history, incomingRecords, scannedAt, existingRecords) {
  const previous = new Map((existingRecords || []).map((record) => [record.pr_number, record]));
  const entry = {
    id: scannedAt,
    scanned_at: scannedAt,
    total_results: incomingRecords.length,
    new_pr_numbers: incomingRecords
      .filter((record) => !previous.has(record.pr_number))
      .map((record) => record.pr_number),
    updated_pr_numbers: incomingRecords
      .filter((record) => {
        const before = previous.get(record.pr_number);
        return before && before.updated_at !== record.updated_at;
      })
      .map((record) => record.pr_number),
  };

  return [...(history || []), entry].slice(-MAX_HISTORY_ENTRIES);
}

export function pruneCachedRecords(records, starredValues = [], options = {}) {
  const {
    maxAgeDays = CACHE_PRUNE_MAX_AGE_DAYS,
    targetSize = CACHE_PRUNE_TARGET_SIZE,
    now = new Date(),
  } = options;

  if (!Array.isArray(records) || records.length <= targetSize) return records || [];

  const starred = starredValues instanceof Set ? starredValues : new Set(starredValues || []);
  const cutoff = startOfUtcDayDaysAgo(maxAgeDays, now).getTime();
  const sorted = sortPRs(records);
  const kept = [];
  const overflow = [];

  for (const record of sorted) {
    const age = [
      record.first_seen_at,
      record.last_scanned_at,
      record.updated_at,
      record.merged_at_full,
      record.merged_at,
    ]
      .map((value) => new Date(value || 0).getTime())
      .filter(Number.isFinite)
      .reduce((latest, value) => Math.max(latest, value), 0);
    const isPinned = starred.has(record.pr_number);
    const isRecent = age >= cutoff;
    if (isPinned || isRecent) kept.push(record);
    else overflow.push(record);
  }

  const available = targetSize - kept.length;
  // Never truncate starred/recent items even if they exceed targetSize.
  if (available <= 0) return kept;
  return [...kept, ...overflow.slice(0, available)];
}

export function sortPRs(prs) {
  const impactOrder = { high: 0, medium: 1, low: 2, noise: 3 };
  return [...prs].sort((left, right) => {
    if (Boolean(left.is_feature) !== Boolean(right.is_feature)) {
      return left.is_feature ? -1 : 1;
    }

    const leftImpact = impactOrder[left.impact] ?? 9;
    const rightImpact = impactOrder[right.impact] ?? 9;
    if (leftImpact !== rightImpact) {
      return leftImpact - rightImpact;
    }

    const rightMerged = new Date(right.merged_at_full || right.merged_at || 0).getTime();
    const leftMerged = new Date(left.merged_at_full || left.merged_at || 0).getTime();
    return rightMerged - leftMerged;
  });
}

export function getLatestScan(history) {
  return (history || []).length ? history[history.length - 1] : null;
}

export function getPreviousScan(history) {
  return (history || []).length > 1 ? history[history.length - 2] : null;
}

export function isLowConfidence(pr) {
  return Number(pr.confidence || 0) < LOW_CONFIDENCE_THRESHOLD;
}

export function prMatchesQuery(pr, query) {
  const terms = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (!terms.length) return true;

  const searchable = [
    pr.pr_number,
    pr.title,
    pr.author,
    pr.category,
    pr.impact,
    pr.summary,
    pr.milestone,
    pr.merged_at,
    pr.merged_at_full,
    ...(pr.labels || []),
    ...(pr.key_paths || []),
  ].filter(Boolean).join(" ").toLowerCase();

  return terms.every((term) => searchable.includes(term));
}
