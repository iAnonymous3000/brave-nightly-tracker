import { useState } from "react";
import { fetchPublishedReport } from "../lib/published-feed.js";
import { concerns, evidenceLabels, readNativeEvidence } from "../lib/native-evidence.js";
import "../styles/history.css";

const named = (row) => row.observations.some(({ kind }) => ["gtest", "junit", "xctest"].includes(kind));
const sourceOnly = (row) => row.observations.length > 0 && row.observations.every(({ kind }) => kind === "source");
const predicates = {
  "With results": (row) => row.observations.length > 0,
  "Named upstream tests": named,
  "Test names found in the PR": (row) => row.direct > 0,
  "Upstream tests matched only by file": (row) => row.related > 0 && row.related === row.named,
  "Only source or related files": (row) => row.observations.length > 0
    && row.observations.every((obs) => obs.kind === "source" || obs.match === "file"),
  "Source checks only": sourceOnly,
  "Source only with native candidates": (row) => row.candidates > 0 && sourceOnly(row),
  "Additional component checks": (row) => row.observations.some(({ kind }) =>
    !["source", "linux", "gtest", "junit", "xctest"].includes(kind)),
  "Native cases outstanding": (row) => row.candidates > row.named,
  "Browser checks": (row) => row.observations.some(({ kind }) => kind === "linux"),
  "No native candidate": (row) => !row.candidates,
  "Still awaiting evidence": (row) => !row.observations.length,
  "Needs review": (row) => row.issues.length > 0 || row.skipped > 0,
  "All reviewed": () => true,
};

function Results({ report }) {
  const [category, setCategory] = useState("With results");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const term = query.trim().toLowerCase();
  const rows = report.rows.filter((row) => predicates[category](row)
    && ("#" + row.pr + " " + row.title).toLowerCase().includes(term));
  return <>
    <p>These PRs lacked a browser verdict in the main scan. Isolated tests and source checks do not establish a rollout.
      Additional results stay out of sharing drafts.</p>
    {report.unavailable.length > 0 && <p role="status">
      <strong>Partial results.</strong> Checks unavailable for {report.unavailable.join(", ")}. See the test run for details.
    </p>}
    <div className="native-filters">
      <label>Evidence
        <select value={category} onChange={(event) => { setCategory(event.target.value); setLimit(12); }}>
          {Object.entries(predicates).map(([label, match]) =>
            <option key={label} value={label}>{label} ({report.rows.filter(match).length})</option>)}
        </select>
      </label>
      <label>PR number or title
        <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(12); }} />
      </label>
    </div>
    <p><a href={report.runUrl} target="_blank" rel="noreferrer">{report.version} · Test run and named results ↗</a></p>
    <p role="status">{Math.min(limit, rows.length)} of {rows.length} matching PRs</p>
    <ul>{rows.slice(0, limit).map((row) => <li key={row.pr}>
      <a href={"https://github.com/brave/brave-core/pull/" + row.pr} target="_blank" rel="noreferrer">#{row.pr} · {row.title}</a>
      {row.observations.map(({ kind, detail, count }) => <p key={kind + detail}>
        <strong>{evidenceLabels[kind]} · {count} passed</strong> · {detail}
      </p>)}
      {row.issues.map((code) => <p key={code}><strong>Needs review</strong> · {concerns[code]}</p>)}
      {!row.observations.length && <p>No additional passing result for this merge.</p>}
      <p>{row.candidates ? <>{row.named} of {row.candidates} native {row.candidates === 1 ? "candidate" : "candidates"} passed.
        {row.related > 0 && <> {row.related} matched only by file.</>}
        {row.skipped > 0 && <> {row.skipped} skipped.</>}</> : "No native test candidate in the scan."}
        {row.next && !row.observations.some(({ kind }) => kind === "linux") && <> <strong>Suggested check</strong> · {row.next}</>}</p>
    </li>)}</ul>
    {limit < rows.length && <button type="button" onClick={() => setLimit(limit + 12)}>Show more PRs</button>}
  </>;
}

// Keep the on-demand report independent of the main queue and recheck it
// after a refresh, a manual scan or the freshness clock advancing.
export default function NativeEvidence({ proof, runtime, batchId, records, now }) {
  const [result, setResult] = useState();
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setResult(await fetchPublishedReport("native-evidence").catch(() => null));
    setLoading(false);
  }
  const report = readNativeEvidence(result, { proof, runtime, batchId, records }, now);
  return <div className="wrap verification-history native-evidence">
    <details onToggle={(event) => { if (event.currentTarget.open && result === undefined && !loading) load(); }}>
      <summary>Native tests and additional checks</summary>
      {loading ? <p role="status">Checking for results from this scan…</p> : <>
        {report ? <Results report={report} /> : <p>No matching test report is available for this scan.</p>}
        <button type="button" onClick={load}>Reload additional checks</button>
      </>}
    </details>
  </div>;
}
