import { platforms as buildPlatforms } from "../lib/upstream.js";
import React from "react";
import { runtimeLabels } from "../lib/availability.js";
import { CATEGORY_NAMES, IMPACT_NAMES, categoryStyle, impactStyle } from "../lib/presentation.js";
import { editorialFor, runtimeObservationsFor, verifiedBuildEvidence } from "../lib/editorial.js";
import "../styles/change-row.css";
import {
  IconCheck,
  IconCheckCircle,
  IconChevron,
  IconExternal,
  IconStar,
} from "./icons.jsx";

// Date-only records have no local time to convert. Use noon on the recorded day.
function readDate(value) {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value || "");
}

function formatDay(value) {
  const date = readDate(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function formatStamp(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortDate(value) {
  const date = readDate(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * The heuristic classifier's summary is the title re-punctuated, so on live
 * data the second line of every row said nothing. The PR description is the
 * one free text that actually says what changed.
 *
 * What arrives here is excerpt() output: ONE line, whitespace collapsed, inline
 * code already replaced by spaces (leaving holes), HTML comments gone, other
 * markdown and HTML intact, cut at 320 chars. Nothing below may assume a
 * newline exists.
 */
function normalizeForCompare(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/^(?:\[[^\]]+\]\s*)+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(text) {
  return new Set(normalizeForCompare(text).split(" ").filter(Boolean));
}

// A summary that adds at most one word to the title is an echo, not information.
function echoesTitle(summary, title) {
  if (!summary) return true;
  const a = normalizeForCompare(summary);
  const b = normalizeForCompare(title);
  if (a === b) return true;
  const titleWords = tokens(title);
  const extra = [...tokens(summary)].filter((word) => !titleWords.has(word));
  return extra.length <= 1;
}

// Sections of a PR body that are never the description. Unambiguous section
// names cut with or without a leading "##"; words that are also ordinary prose
// ("before", "tests", "results") only cut when headed or followed by a colon.
const STRONG_SECTION = "(?:manual\\s+)?test\\s*plans?|test\\s+steps|steps\\s+to\\s+(?:test|reproduce|verify)|how\\s+to\\s+test|"
  + "checklist|reviewers?|screenshots?|screen\\s*recordings?|pre-approval\\s+checklist|release\\s+notes?|"
  + "uplift(?:\\s+(?:approval|request|checklist))?";
const WEAK_SECTION = "test\\w*|steps|qa|verification|demo|before|after|results?";
const SECTION_CUT = new RegExp(
  "(?:^|\\s)(?:"
  + `#{1,6}\\s*(?:${STRONG_SECTION}|${WEAK_SECTION})\\b\\s*[:\\-\\u2013\\u2014]?`
  + `|(?:${STRONG_SECTION})\\b\\s*[:\\-\\u2013\\u2014]?`
  + `|(?:${WEAK_SECTION})\\b\\s*:`
  + ")(?=\\s|$)",
  "i"
);

const HEADING_WORDS = /^(?:description|summary|overview|context|background|motivation|changes?|what(?: changed)?|why|details?|notes?|problem|solution|rationale|goal|purpose)$/i;

// Marks where a link, image or issue number was removed. Separators and
// reference words are cleaned up only when they sit next to a mark, so a dash
// or "See" in ordinary prose is left alone. Private-use codepoint: never in prose.
const GONE = "\uE000";

const REFERENCE_WORD = /\b(?:uplift\s+of|resolves?|fixes?|fix|closes?|subtask\s+of|part\s+of|related(?:\s+to)?|reported\s+(?:in|by)|see(?:\s+also)?|bug|issue|ref(?:s|erences?)?)\b\s*[:\-–—]?\s*(?=\uE000)/gi;

export function descriptionOnly(excerpt) {
  let text = String(excerpt || "");
  if (!text) return "";

  // 1. Cut at the first non-description section, however it is spelled.
  text = text.split(SECTION_CUT)[0]
    .replace(/#{1,6}\s*user impact\b\s*:?\s*/gi, " ")
    .replace(/:\s*-\s*is now enabled by default\./gi, ".");

  // 2. Markup becomes words; links, images and issue numbers become marks.
  text = text
    .replace(/<img\b[^>]*>/gi, GONE)
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, GONE)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/https?:\/\/\S+/g, GONE)
    .replace(/(?:\b[\w.-]+\/[\w.-]+)?#\d+\b/g, GONE);

  // 3. Heading words, leading or inline: "## Description - ", "Summary:".
  text = text
    .replace(/(?:^|\s)#{1,6}\s*([A-Za-z][A-Za-z ]{0,30}?)\s*[:\-–—]?\s+(?=\S)/g, (match, lead) => (
      HEADING_WORDS.test(lead.trim()) || lead.trim().split(/\s+/).length <= 2 ? " " : match
    ))
    .replace(/(?:^|\s)#{1,6}\s+/g, " ");

  // 4. A reference word is only a reference when it points at something removed.
  text = text
    .replace(REFERENCE_WORD, GONE)
    .replace(/\b(?:resolves?|fixes?|closes?)\b\s*[:\-–—]?\s*no\s+issue\.?/gi, GONE);

  // 5. Separators glued to removed content go with it; sentence punctuation
  //    after it is kept so a stub like "Part of." still ends where it did.
  text = text
    .replace(/\s*[-–—|:]*\s*\uE000+/g, GONE)
    .replace(/\uE000\s*([.,;:])/g, "$1")
    .replace(/\uE000/g, " ")
    // Bullets that never mean prose, and a list marker opening the text.
    .replace(/\s[*+•]\s+/g, " ")
    .replace(/^\s*[-*+•]\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s.,;:)-]+/, "")
    .trim();

  return text;
}

const ABBREVIATION_END = /\b(?:e\.g|i\.e|etc|vs|cf|approx|incl|resp|no|fig|ver|v\d+(?:\.\d+)*)\.?$/i;

function sentences(text) {
  const out = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if ((ch === "." || ch === "!" || ch === "?") && (index + 1 === text.length || /\s/.test(text[index + 1]))) {
      const candidate = text.slice(start, index + 1).trim();
      if (depth === 0 && !ABBREVIATION_END.test(candidate.slice(0, -1))) {
        out.push(candidate);
        start = index + 1;
      }
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

// A sentence worth showing has words in it and no holes where code used to be.
function isUsableSentence(candidate) {
  const words = candidate.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word));
  if (words.length < 3) return false;
  if (/[a-z0-9]\s+[.,;:)]|\(\s*[,;)]/i.test(candidate)) return false;
  if (/^[^A-Za-z0-9"'“(]/.test(candidate)) return false;
  return true;
}

function capAtWord(text, max = 200) {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max - 3);
  return `${text.slice(0, cut > max * 0.6 ? cut : max - 3).trimEnd()}…`;
}

// Heuristic summaries often repeat the title. Prefer the author's description in that case.
export function summaryIsDerived(pr) {
  return echoesTitle(String(pr.summary || "").trim(), pr.title);
}

function rowCopy(pr, expanded) {
  const derived = summaryIsDerived(pr);
  const title = normalizeForCompare(pr.title);
  const body = derived || expanded ? sentences(descriptionOnly(pr.body_excerpt))
    .filter((text) => normalizeForCompare(text) !== title) : [];
  const lead = derived ? body.find(isUsableSentence) || "" : String(pr.summary).trim();
  return {
    summary: expanded ? lead : capAtWord(lead),
    detailExcerpt: expanded ? body.filter((text) => text !== lead).join(" ") : "",
  };
}

export function rowSummary(pr) {
  return rowCopy(pr, false).summary;
}

const CORE_URL = "https://github.com/brave/brave-core";

function fileCountLabel(pr) {
  if (pr.files_truncated && Number.isSafeInteger(pr.observed_files_count) && pr.observed_files_count > 0) {
    return `At least ${pr.observed_files_count}`;
  }
  if (!pr.files_truncated && pr.file_evidence_complete !== false
    && Number.isSafeInteger(pr.changed_files_count) && pr.changed_files_count >= 0) {
    return String(pr.changed_files_count);
  }
  return "Unknown";
}

function SourceEvidence({ build }) {
  const after = build?.status === "after";
  const base = after ? build.tag_sha : build?.merge_sha;
  const head = after ? build.merge_sha : build?.tag_sha;
  return (
    <div className="detail__group">
      <div className="stat__label">Nightly source</div>
      {!build ? <p>Inclusion in a Nightly build is unverified.</p> : (
        <>
          <p>
            {after
              ? `This merge came after the source revision for ${build.version}. Check a newer build.`
              : `The source for ${build.version} contains this merge. Check feature flags and rollout before reporting availability.`}
          </p>
          {build.release_platforms?.length > 0 && (
            <p className="change__asset-note">Release files found for {build.release_platforms.join(", ")}.</p>
          )}
          <div className="change__links">
            <a href={build.release_url} target="_blank" rel="noopener noreferrer">Release {build.version}</a>
            <a href={`https://github.com/brave/brave-browser/blob/${build.browser_sha}/package.json`}
              target="_blank" rel="noopener noreferrer">Build manifest</a>
            {base === head ? (
              <a href={`${CORE_URL}/commit/${head}`} target="_blank" rel="noopener noreferrer">Merge commit</a>
            ) : (
              <a href={`${CORE_URL}/compare/${base}...${head}`} target="_blank" rel="noopener noreferrer">Compare commits</a>
            )}
            <span>Checked {formatStamp(build.checked_at)}</span>
          </div>
        </>
      )}
    </div>
  );
}

function UpstreamChecks({ availability }) {
  const { components, upstream } = availability;
  const jobs = Object.entries(upstream?.jobs || {});
  const samples = upstream?.sources ?? [];
  if (!components && !jobs.length && !upstream?.paths && !samples.length) return null;
  return (
    <div className="detail__group upstream-results">
      <div className="stat__label">Upstream evidence</div>
      {components?.suites.map((suite) => (
        <div key={suite.suite}>
          <strong>{suite.title} · {suite.passed}/{suite.total} passed</strong>
          <p>{suite.description}</p>
          <div className="change__links">
            {suite.testPaths.map((path) => (
              <a key={path} href={`${CORE_URL}/blob/${components.tag}/${path}`} target="_blank" rel="noreferrer">
                {path.split("/").at(-1)}
              </a>
            ))}
            <a href={components.runUrl} target="_blank" rel="noreferrer">View component test run</a>
          </div>
        </div>
      ))}
      {samples.length > 0 && (
        <div>
          <p>Sampled files at the merge and Nightly revision</p>
          {samples.map(({ path, status, tagBlob }) => {
            const check = upstream.dataChecks.find((item) => item.path === path);
            return (
              <div className="change__links" key={path}>
                {tagBlob ? (
                  <a href={`${CORE_URL}/blob/${upstream.tag}/${path}`} title={path} target="_blank" rel="noreferrer">
                    {path.split("/").slice(-2).join("/")}
                  </a>
                ) : <code>{path.split("/").at(-1)}</code>}
                <span>{{ same: "Identical", edited: "Changed since merge", unknown: "Comparison unavailable" }[status]}</span>
                {check && <span>{check.status === "passed" ? (check.entries ? `${check.entries} entries checked` : "Fixture checked") : "Data check unavailable"}</span>}
              </div>
            );
          })}
        </div>
      )}
      {upstream?.paths > 0 && (
        <p>{upstream.matched} of {upstream.paths} changed test {upstream.paths === 1 ? "file matches" : "files match"} the Nightly source byte for byte.
          {upstream.compared < upstream.paths && ` ${upstream.paths - upstream.compared} could not be compared.`}
        </p>
      )}
      {upstream?.added > 0 && <p>Candidate test declarations in matching files · {upstream.added}</p>}
      {upstream?.examples.map((name, index) => <code key={index}>{name}</code>)}
      {upstream?.retained > 0 && (
        <div>
          <p>{upstream.retained} candidate test {upstream.retained === 1 ? "name remains" : "names remain"} in files edited since merge. Assertions may have changed.</p>
          {upstream.retainedExamples.map((name, index) => <code key={index}>{name}</code>)}
        </div>
      )}
      {jobs.length > 0 && (
        <div className="change__links">
          <a href={`${CORE_URL}/commit/${upstream.head}/checks`} target="_blank" rel="noreferrer">
            PR builds · {upstream.head.slice(0, 8)}
          </a>
          {jobs.map(([platform, status]) => <span key={platform}>{buildPlatforms[platform]} · {status}</span>)}
        </div>
      )}
      <p>Matching files and platform builds cannot prove that a specific test ran.</p>
    </div>
  );
}

function RuntimeObservations({ observations }) {
  return (
    <div className="detail__group">
      <div className="stat__label">Browser observations</div>
      <ul className="change__history">
        {observations.map(({ result, platform, version, flag, source_url, checked_at }, index) => (
          <li key={`${source_url}-${index}`}>
            <strong>{result === "observed" ? "Observed" : "Not observed"}</strong>
            <span>{platform} {version}</span>
            <span>{flag}</span>
            <a href={source_url} target="_blank" rel="noopener noreferrer">View test report</a>
            <span>{formatStamp(checked_at)}</span>
          </li>
        ))}
      </ul>
      <p className="detail__note">Each result applies only to the tested setup.</p>
    </div>
  );
}

function RelatedChanges({ changes }) {
  return (
    <div className="detail__group">
      <div className="stat__label">Related changes</div>
      <ul className="change__history">
        {changes.map((other) => {
          const { type, status } = editorialFor(other);
          return (
            <li key={other.pr_number}>
              <span className="change__type" data-type={type}>{type}</span>
              <a href={`${CORE_URL}/pull/${other.pr_number}`} target="_blank" rel="noopener noreferrer">
                <span className="mono">#{other.pr_number}</span> {other.title}
              </a>
              {type !== "revert" && <span>{status}</span>}
              {other.base_branch && <span className="mono">{other.base_branch}</span>}
              <span>{formatShortDate(other.merged_at_full || other.merged_at)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function OverrideSelect({ id, legend, options, value, overridden, onPick, onClear, labelFor }) {
  return (
    <div className="detail__group">
      <label className="field-label" htmlFor={id}>
        {legend}
        {overridden && <span className="detail__overridden"> · edited</span>}
      </label>
      <div className="inputrow" style={{ marginTop: "var(--s-2)" }}>
        <select
          id={id}
          className="field"
          value={value}
          onChange={(event) => onPick(event.target.value)}
        >
          {options.map((option) => (
            <option key={option} value={option}>{labelFor ? labelFor(option) : option}</option>
          ))}
        </select>
        {overridden && (
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              document.getElementById(id)?.focus({ preventScroll: true });
              onClear();
            }}
          >
            Reset to auto
          </button>
        )}
      </div>
    </div>
  );
}

const PRRow = React.memo(function PRRow({
  pr,
  claim,
  unseen,
  starred,
  selected,
  active,
  expanded,
  reviewedAt,
  showChannel,
  showMergeDate,
  showImpact,
  showUnreadTag,
  showReadTag,
  onToggleSelect,
  onToggleExpand,
  onStar,
  onToggleReviewed,
  onCommitOverride,
  onClearOverride,
  onToggleSeen,
  onActivate,
  registerRef,
}) {
  const category = categoryStyle(pr.category);
  const { type, reason, platforms, needsReview, status } = editorialFor(pr);
  const related = pr.related_prs || [];
  const build = verifiedBuildEvidence(pr);
  const prUrl = `${CORE_URL}/pull/${pr.pr_number}`;
  const { summary: originalSummary, detailExcerpt } = rowCopy(pr, expanded);
  const summary = claim ? [claim.description, claim.instruction].filter(Boolean).join(" ")
    : pr.availability?.id === "pinned-tabs" && pr.availability.status === "setting"
    ? "PR #42889 later turned the setting off by default. The switch is available under Appearance → Tabs."
    : originalSummary;
  const observations = runtimeObservationsFor(pr);
  const detailId = `pr-detail-${pr.pr_number}`;
  const mergedDay = formatDay(pr.merged_at_full || pr.merged_at);
  const reviewed = Boolean(reviewedAt);

  const rowStyle = { "--cat-color": category.color };

  return (
    <div className="entry">
      <div className="entry__rail">
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`Select PR ${pr.pr_number}`}
          data-unseen={unseen ? "true" : "false"}
          className="row__node"
          onClick={() => onToggleSelect(pr.pr_number)}
          onFocus={() => onActivate(pr.pr_number)}
        >
          <IconCheck width={10} height={10} style={{ color: "#fff" }} />
        </button>
      </div>

      <div
        className="row change"
        style={rowStyle}
        data-active={active ? "true" : "false"}
        data-selected={selected ? "true" : "false"}
        data-sharing={claim ? "true" : undefined}
        data-unseen={unseen ? "true" : "false"}
        data-expanded={expanded ? "true" : "false"}
        data-reviewed={reviewed ? "true" : "false"}
        ref={registerRef}
        tabIndex={-1}
        role="group"
        aria-label={[
          `PR ${pr.pr_number}: ${claim?.title ?? pr.title}`,
          selected ? "selected" : null,
          starred ? "starred" : null,
          reviewed ? "reviewed" : null,
          unseen ? "unread" : null,
          type,
          status,
          pr.availability && runtimeLabels[pr.availability.status],
          needsReview && !reviewed ? "needs review" : null,
        ].filter(Boolean).join(", ")}
        onFocusCapture={() => onActivate(pr.pr_number)}
        onClick={(event) => {
          if (event.target.closest("a, button, input, textarea, select, label, .detail")) return;
          onToggleExpand(pr.pr_number);
        }}
      >
        <div className="row__main">
          <span className="row__stripe" aria-hidden="true" />

          <div className="row__body">
            <div className="row__titleline">
              <a
                className="row__title"
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  event.stopPropagation();
                  if (unseen) onToggleSeen(pr.pr_number, true);
                }}
              >
                <span className="row__num">#{pr.pr_number}</span>{" "}
                {claim?.title ?? pr.title}
              </a>
              {showUnreadTag && unseen && <span className="tag tag--nightly">Unread</span>}
              {/* In the Unread view a read row is the exception: it is being held. */}
              {showReadTag && !unseen && <span className="tag">Read</span>}
              {pr.has_manual_override && <span className="tag">Edited</span>}
            </div>

            {summary && <p className="row__summary">{summary}</p>}

            {claim ? (
              <div className="row__meta change__links">
                <span className="runtime-result" data-outcome={claim.status}>{runtimeLabels[claim.status]}</span>
                <span>{claim.device} · fresh en-US profile</span>
                <a href={claim.releaseUrl} target="_blank" rel="noreferrer">Nightly {claim.version}</a>
                <a href={claim.runUrl} target="_blank" rel="noreferrer">Test run · {formatStamp(claim.checkedAt)}</a>
                {related.map((other) => <a key={other.pr_number} href={other.url}
                  target="_blank" rel="noreferrer">Also #{other.pr_number}</a>)}
              </div>
            ) : (
              <div className="row__meta">
                <b>{category.short}</b>
                {showChannel && <span>{pr.milestone || "No milestone"}</span>}
                <span className="change__type" data-type={type}>{type}</span>
                {(platforms.length > 0 || !pr.availability?.platform) && (
                  <span title="Inferred from the PR title, labels and paths">{platforms.join(", ") || "Platform unclear"}</span>
                )}
                <span className="change__status" data-status={status}>
                  {status}{build && status !== "Revert reported" && <span className="mono"> {build.version}</span>}
                </span>
                {pr.availability && <span className="runtime-result" data-outcome={pr.availability.status}>
                  {runtimeLabels[pr.availability.status]}{pr.availability.platform && ` · ${pr.availability.platform}`}
                </span>}
                {observations.length > 0 && <span className="change__related">Browser evidence</span>}
                {related.length > 0 && <span className="change__related">{related.length} related</span>}
                {needsReview && !reviewed && <span className="change__review">Needs review</span>}
                {showMergeDate && mergedDay && <span>{mergedDay}</span>}
                {showImpact && !needsReview && type !== "maintenance" && (
                  <span className="row__meta-optional">{impactStyle(pr.impact).label}</span>
                )}
              </div>
            )}
          </div>

          <div className="row__actions">
            <button
              type="button"
              className="iconbtn btn--reveal"
              data-kind="star"
              aria-pressed={starred}
              aria-label={`Star PR ${pr.pr_number}`}
              onClick={() => onStar(pr.pr_number)}
              style={starred ? { opacity: 1 } : undefined}
            >
              <IconStar filled={starred} />
            </button>
            <button
              type="button"
              className="iconbtn btn--reveal"
              data-kind="review"
              aria-pressed={reviewed}
              aria-label={`Mark PR ${pr.pr_number} reviewed`}
              onClick={() => onToggleReviewed(pr.pr_number)}
              style={reviewed ? { opacity: 1 } : undefined}
            >
              <IconCheckCircle filled={reviewed} />
            </button>
            <button
              type="button"
              className="iconbtn"
              aria-expanded={expanded}
              aria-controls={detailId}
              aria-label={`Details for PR ${pr.pr_number}`}
              onClick={() => onToggleExpand(pr.pr_number)}
            >
              <IconChevron />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="detail" id={detailId} role="region" aria-label={`Details for PR ${pr.pr_number}`}>
            {detailExcerpt && <p className="detail__excerpt">{detailExcerpt}</p>}

            <div className="change__analysis">
              <div className="detail__group">
                <div className="stat__label">Assessment</div>
                <p>{reason}</p>
                <div className="change__links">
                  <a href={`${prUrl}/files`} target="_blank" rel="noopener noreferrer">View diff</a>
                  <span>Files changed · {fileCountLabel(pr)}</span>
                </div>
              </div>
              <SourceEvidence build={build} />
            </div>
            {pr.availability && (
              <div className="detail__group">
                <div className="stat__label">{runtimeLabels[pr.availability.status]}</div>
                <p>{pr.availability.description}</p>
                {pr.availability.blocker && (
                  <div>
                    <strong>{pr.availability.blocker.label} · {pr.availability.blocker.reviewed ? "Reviewed merge" : "Suggested from PR metadata"}</strong>
                    {pr.availability.status !== "untested" && <p>{pr.availability.blocker.reason}</p>}
                    <p><strong>Next check</strong> · {pr.availability.blocker.next}</p>
                  </div>
                )}
                {pr.availability.testPaths?.length > 0 && (
                  <div className="runtime-test-files">
                    <p>Test files in the diff{!pr.availability.components && " · execution unverified"}</p>
                    {pr.availability.testPaths.map((path) => <code key={path}>{path}</code>)}
                  </div>
                )}
                {pr.availability.instruction && <p>{pr.availability.instruction}</p>}
                {pr.availability.runUrl && (
                  <div className="change__links">
                    <span>{pr.availability.version} · {pr.availability.platform === "Android" ? "Android 15 emulator" : "Linux x64"} · fresh profile</span>
                    {pr.availability.flagId && !pr.availability.instruction && <code>brave://flags/#{pr.availability.flagId}</code>}
                    <a href={pr.availability.runUrl} target="_blank" rel="noreferrer">View browser test</a>
                  </div>
                )}
              </div>
            )}
            {pr.availability && <UpstreamChecks availability={pr.availability} />}
            {observations.length > 0 && <RuntimeObservations observations={observations} />}
            {related.length > 0 && <RelatedChanges changes={related} />}

            <dl className="detail__grid">
              <div>
                <dt className="stat__label">Merged</dt>
                <dd className="stat__value mono">
                  {formatStamp(pr.merged_at_full) || pr.merged_at || "Unknown"}
                  {pr.base_branch && <span className="stat__note">into {pr.base_branch}</span>}
                </dd>
              </div>
              <div>
                <dt className="stat__label">Added to queue</dt>
                <dd className="stat__value mono">{formatShortDate(pr.first_seen_at) || "Not recorded"}</dd>
              </div>
              <div>
                <dt className="stat__label">Milestone</dt>
                <dd className="stat__value mono">
                  {pr.milestone || "Not recorded"}
                  {/* Intent is the milestone as it stood when first scanned. It only
                      needs saying when the release train has since moved it. */}
                  {pr.nightly_intent_milestone && pr.nightly_intent_milestone !== pr.milestone && (
                    <span className="stat__note">
                      was {pr.nightly_intent_milestone}
                      {formatShortDate(pr.nightly_intent_observed_at) ? ` on ${formatShortDate(pr.nightly_intent_observed_at)}` : ""}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="stat__label">Author</dt>
                <dd className="stat__value mono">{pr.author && pr.author !== "unknown" ? `@${pr.author}` : "Unknown"}</dd>
              </div>
              {reviewedAt && (
                <div>
                  <dt className="stat__label">Reviewed</dt>
                  <dd className="stat__value mono">{formatShortDate(reviewedAt) || "yes"}</dd>
                </div>
              )}
            </dl>

            {(pr.labels || []).length > 0 && (
              <div className="detail__group">
                <div className="stat__label">Labels</div>
                <div className="taglist">
                  {pr.labels.map((label) => (
                    <span className="tag" key={label}>{label}</span>
                  ))}
                </div>
              </div>
            )}

            {(pr.key_paths || []).length > 0 && (
              <div className="detail__group">
                <div className="stat__label">Key paths</div>
                <div className="taglist">
                  {pr.key_paths.map((path) => (
                    <span className="tag tag--info" key={path}>{path}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="detail__grid">
              <OverrideSelect
                id={`pr-category-${pr.pr_number}`}
                legend="Category"
                options={CATEGORY_NAMES}
                value={pr.category}
                overridden={Boolean(pr.manual_override?.category)}
                onPick={(value) => onCommitOverride(pr.pr_number, "category", value)}
                onClear={() => onClearOverride(pr.pr_number, "category")}
              />

              <OverrideSelect
                id={`pr-impact-${pr.pr_number}`}
                legend="Impact"
                options={IMPACT_NAMES}
                value={pr.impact}
                labelFor={(option) => impactStyle(option).short}
                overridden={Boolean(pr.manual_override?.impact)}
                onPick={(value) => onCommitOverride(pr.pr_number, "impact", value)}
                onClear={() => onClearOverride(pr.pr_number, "impact")}
              />
            </div>

            <div className="detail__actions">
              <a
                className="btn btn--quiet"
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  event.stopPropagation();
                  if (unseen) onToggleSeen(pr.pr_number, true);
                }}
              >
                <IconExternal />
                Open on GitHub
              </a>
              {/* Always mounted: activating it must not unmount the control under
                  focus. Opening a PR marks it read; this is the per-PR way back. */}
              <button
                type="button"
                className="btn btn--quiet"
                onClick={() => onToggleSeen(pr.pr_number, unseen)}
              >
                {unseen ? "Mark as read" : "Mark as unread"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default PRRow;
