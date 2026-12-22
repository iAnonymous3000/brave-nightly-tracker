import { useId, useState } from "react";
import { runtimeLabels } from "../lib/availability.js";
import { IconChevron, IconExternal } from "./icons.jsx";
import "../styles/availability.css";

const verdicts = {
  default: "By default",
  setting: "Setting off",
  flag: "Flag required",
  inconclusive: "Inconclusive",
};

const filters = [
  ["code", "Code only", "PR metadata suggests a code-only change. This is a source assessment."],
  ["untested", "Untested", "These PRs are in the checked source. This build has no matching test result for them."],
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
        <span>Default profile · {check.baseline}</span>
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

export default function AvailabilityPanel({ report, counts, filter, onFilter }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="availability" aria-labelledby={id}>
      <div className="availability__summary">
        <div>
          <div className="availability__heading">
            <h3 id={id}>Feature availability</h3>
            {report && <span>{report.platform} desktop · {report.version} · fresh profile</span>}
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
          {filters.map(([key, label, hint]) => (
            <button key={key} type="button" aria-pressed={filter === key}
              aria-describedby={id + key} title={hint} onClick={() => onFilter(filter === key ? "" : key)}>
              {label} <span className="mono">{counts[key]}</span> {counts[key] === 1 ? "PR" : "PRs"}
            </button>
          ))}
        </div>
      </div>
      {filters.map(([key, , hint]) => (
        <p key={key} id={id + key} hidden={filter !== key}>{hint}</p>
      ))}
      {report && (
        <div id={id + "-checks"} hidden={!expanded}>
          {expanded && (
            <>
              <ul className="availability__checks">
                {report.checks.map((check) => <FeatureCheck key={check.id} check={check} />)}
              </ul>
              <div className="availability__links">
                <a href={report.runUrl} target="_blank" rel="noreferrer">View test run <IconExternal /></a>
                <span>Official Nightly · {report.platform} x64 · en-US</span>
                <time dateTime={report.checkedAt}>{report.checkedAt.slice(0, 16).replace("T", " ")} UTC</time>
                <code>Package SHA-256 · {report.sha256}</code>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
