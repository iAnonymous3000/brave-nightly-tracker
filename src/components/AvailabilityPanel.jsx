import { blockerLabels } from "../lib/blockers.js";
import { useId, useState } from "react";
import { runtimeLabels } from "../lib/availability.js";
import { IconChevron, IconExternal } from "./icons.jsx";
import "../styles/availability.css";

const verdicts = {
  default: "By default",
  setting: "Setting off",
  flag: "Flag required",
  setup: "Needs setup",
  listed: "Flag entry only",
  skipped: "Not seen in setup",
  unobserved: "Effect not observed",
  inconclusive: "Inconclusive",
};

const filters = [
  ["verified", "Verified", "This build passed the specific check shown on each PR. Review its platform, conditions and limits."],
  ["component", "Component tested", "These PRs passed isolated upstream tests. A passing component test cannot establish user availability."],
  ["limited", "Limited evidence", "A version, data sample, flag listing or incomplete browser observation leaves the full behavior unconfirmed."],
  ["code", "Code only", "Source-only assessment based on reviewed merges, complete file lists, maintainer labels or author statements."],
  ["untested", "Untested", "These merges are in the checked source. Open a PR to see what’s missing and the next check."],
];

function FeatureCheck({ check }) {
  return (
    <li>
      <div className="availability__check">
        <h4>{check.title}</h4>
        <strong data-verdict={check.status}>{runtimeLabels[check.status]}</strong>
      </div>
      <p>{check.description}</p>
      {check.instruction && <p>{check.instruction}</p>}
      <div className="availability__evidence">
        <span>{check.platform === "Android" ? "Android 15 emulator" : "Linux x64"}</span>
        {check.generated && <span>Generated test</span>}
        <span>Default flags · {check.baseline}</span>
        {check.enabled != null && <span>Setting started {check.enabled ? "on" : "off"}</span>}
        {check.positive != null && <span>Flag on · {check.positive}</span>}
        {check.negative != null && <span>Flag off · {check.negative}</span>}
      </div>
      <div className="availability__links">
        {check.prNumbers.map((id) => (
          <a key={id} href={`https://github.com/brave/brave-core/pull/${id}`} target="_blank" rel="noreferrer">
            PR #{id}<IconExternal />
          </a>
        ))}
        {check.flag && <code>{check.flag}</code>}
        {check.flagId && !check.instruction && <code>brave://flags/#{check.flagId}</code>}
      </div>
    </li>
  );
}

export default function AvailabilityPanel({ report, upstream, portable, counts, filter, blocker = "", blockerCounts = {}, onFilter }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [device, setDevice] = useState("");
  const hasMobile = report?.checks.some((check) => check.platform === "Android");
  const suites = [...new Map(portable?.results.map((item) => [item.suite, item])).values()];
  const total = suites.reduce((n, item) => n + item.total, 0);
  const passed = suites.reduce((n, item) => n + item.passed, 0);
  const visible = (report?.checks || []).filter((check) =>
    (!outcome || check.status === outcome) && (!hasMobile || !device || check.platform === device));
  return (
    <section className="availability" aria-labelledby={id}>
      <div className="availability__summary">
        <div>
          <div className="availability__heading">
            <h3 id={id}>Feature availability</h3>
            {report && <span>{hasMobile ? "Linux and Android" : "Linux desktop"} · {report.version} · fresh profile</span>}
          </div>
          {!report ? (
            <p className="availability__missing">Linux test report unavailable. Feature availability is unknown.</p>
          ) : report.checks.length === 0 ? (
            <p>No feature checks ran.</p>
          ) : (
            <div className="availability__counts" role="group" aria-label="Feature checks">
              <span>{report.checks.length} checks</span>
              {Object.entries(verdicts).map(([key, label]) => {
                const count = report.checks.filter((check) => check.status === key).length;
                if (!count && ["setup", "listed", "skipped", "unobserved"].includes(key)) return null;
                return <span key={key}>{label} <strong data-verdict={count ? key : undefined}>{count}</strong></span>;
              })}
            </div>
          )}
        </div>
        <div className="availability__actions">
          {report && (
            <button type="button" aria-expanded={expanded} aria-controls={id + "-checks"}
              onClick={() => setExpanded((open) => !open)}>
              Check details <IconChevron />
            </button>
          )}
          {filters.filter(([key]) => filter === key || (["limited", "component"].includes(key) ? counts[key] : key !== "verified" || report)).map(([key, label, hint]) => (
            <button key={key} type="button" aria-pressed={filter === key}
              aria-describedby={id + key} title={hint} onClick={() => onFilter(filter === key ? "" : key)}>
              {label} <span className="mono">{counts[key] ?? 0}</span> {counts[key] === 1 ? "PR" : "PRs"}
            </button>
          ))}
        </div>
      </div>
      {(upstream || total > 0) && (
        <div className="upstream-summary">
          <strong>Upstream evidence</strong>
          {total > 0 && <span>{passed} of {total} component tests passed</span>}
          {upstream && <span>{upstream.matched} PRs with matching test files · {upstream.builds} with build results</span>}
          <a href={upstream?.runUrl || portable?.runUrl} target="_blank" rel="noreferrer">Run details <IconExternal /></a>
        </div>
      )}
      {filters.map(([key, , hint]) => (
        <p key={key} id={id + key} hidden={filter !== key}>{hint}</p>
      ))}
      {filter === "untested" && (
        <div className="availability__choose">
          <label>Verification blocker
            <select value={blocker} onChange={(event) =>
              onFilter(event.target.value ? "untested:" + event.target.value : "untested")}>
              <option value="">All blockers ({counts.untested})</option>
              {Object.entries(blockerLabels).filter(([key]) => blockerCounts[key] || blocker === key)
                .map(([key, label]) => <option key={key} value={key}>{label} ({blockerCounts[key] ?? 0})</option>)}
            </select>
          </label>
        </div>
      )}
      {report && (
        <div id={id + "-checks"} hidden={!expanded}>
          {expanded && (
            <>
              <div className="availability__choose">
                <label>Result
                  <select value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                    <option value="">All results</option>
                    {Object.keys(verdicts).map((key) => <option key={key} value={key}>{runtimeLabels[key]}</option>)}
                  </select>
                </label>
                {hasMobile && <label>Platform
                  <select value={device} onChange={(event) => setDevice(event.target.value)}>
                    <option value="">All platforms</option>
                    <option value="Linux">Linux desktop</option>
                    <option value="Android">Android emulator</option>
                  </select>
                </label>}
                <span role="status">{visible.length} of {report.checks.length} checks</span>
                {report.generatedCount > 0 && <span>{report.generatedCount} generated from merged PRs{report.retainedCount > 0 && ` · ${report.retainedCount} retained from earlier scans`}</span>}
              </div>
              <ul className="availability__checks">
                {visible.map((check) => <FeatureCheck key={check.id} check={check} />)}
              </ul>
              <div className="availability__links">
                <a href={report.runUrl} target="_blank" rel="noreferrer">View test run <IconExternal /></a>
                <span>Official Nightly · en-US · isolated profiles</span>
                <time dateTime={report.checkedAt}>{report.checkedAt.slice(0, 16).replace("T", " ")} UTC</time>
                {report.chromium && <span>Linux Chromium {report.chromium}</span>}
                <code>Linux x64 SHA-256 · {report.sha256}</code>
                {report.android && <code>Android x64 SHA-256 · {report.android.sha256}</code>}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
