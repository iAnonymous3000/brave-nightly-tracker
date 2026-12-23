import { useState } from "react";
import { runtimeLabels } from "../lib/availability.js";
import { fetchPublishedReport } from "../lib/published-feed.js";
import { readPlatformReport } from "../lib/platform-report.js";
import { compareScans, readVerificationHistory } from "../lib/verification-history.js";
import "../styles/history.css";

const platforms = ["macOS", "Windows"];
const show = (status) => status === "missing" ? "Missing check" : runtimeLabels[status] || "No previous result";
const stamp = (at) => at.slice(0, 16).replace("T", " ") + " UTC";

function Timeline({ history, runtime }) {
  const [focus, setFocus] = useState("");
  if (!history) return <p>Matching history is unavailable for this scan.</p>;
  const { changes, scans } = history;
  const { comparable, total } = compareScans(scans);
  const names = new Map(runtime.checks.map((check) => [check.platform + "/" + check.id, check.title]));
  for (const scan of scans) for (const check of scan.checks) {
    const key = check.platform + "/" + check.id;
    if (!names.has(key)) names.set(key, check.id);
  }
  return <section>
    <h4>Changes in the latest scan</h4>
    {scans.length < 2 ? <p>Waiting for a second scan to compare.</p> : !comparable
      ? <p>No earlier results match the platform and test revision of any current check.</p>
      : <p>Compared {comparable} of {total} current {total === 1 ? "check" : "checks"} with earlier results.{!changes.length && " Results were unchanged."}</p>}
    {scans.length >= 2 && changes.length > 0 && (
      <ul>{changes.map((item) => <li key={item.platform + item.id} data-loss={item.drop}>
        <strong>{runtime.checks.find((check) => check.id === item.id)?.title ?? item.id}</strong> · {item.platform}
        <div>{show(item.from)} → {show(item.to)}</div>
      </li>)}</ul>
    )}
    <details>
      <summary>Recent runs ({scans.length})</summary>
      <label>Compare a check across builds
        <select value={focus} onChange={(event) => setFocus(event.target.value)}>
          <option value="">All checks</option>
          {[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([key, title]) =>
            <option key={key} value={key}>{title} · {key.split("/")[0]}</option>)}
        </select>
      </label>
      <ol>{[...scans].reverse().map((scan) => {
        const url = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + scan.runId + "/attempts/" + scan.attempt;
        const selected = scan.checks.find((item) => item.platform + "/" + item.id === focus);
        const count = scan.checks.filter((item) => ["default", "flag", "setting", "setup"].includes(item.status)).length;
        return <li key={url}><a href={url} target="_blank" rel="noreferrer">{scan.version} · {stamp(scan.checkedAt)}</a>
          {focus ? <div>{selected
            ? show(selected.status) + (selected.revision ? " · test revision " + selected.revision : " · legacy test")
            : "No observation in this scan"}</div>
            : <div>{count} of {scan.checks.length} checks confirmed a behavior</div>}</li>;
      })}</ol>
    </details>
  </section>;
}

function Platform({ name, report, platformsAtScan }) {
  if (Array.isArray(platformsAtScan) && !platformsAtScan.includes(name)) {
    return <section><h4>{name}</h4><p>No {name} package was listed at scan time.</p></section>;
  }
  if (!report || report.platform !== name) return <section><h4>{name}</h4><p>No matching report for this scan.</p></section>;
  return <section>
    <h4>{name} · {report.arch}</h4>
    <a href={report.runUrl} target="_blank" rel="noreferrer">{report.version} · {stamp(report.checkedAt)}</a>
    <ul>{report.checks.map((check) => <li key={check.id} data-loss={check.status === "inconclusive"}>
      <details><summary>{check.title} · {check.locale}<br />{show(check.status)}</summary>
        <p>{check.description}</p>{check.instruction && <p>{check.instruction}</p>}</details>
    </li>)}</ul>
  </section>;
}

// Load optional artifacts on demand, independently of the primary queue.
// An old response never supplies current evidence after a refresh.
export default function VerificationHistory({ proof, batchId, runtime, prs = [] }) {
  const [response, setResponse] = useState(null);
  const current = response?.batchId === batchId ? response : null;
  if (!proof || !batchId) return null;
  async function load() {
    setResponse({ batchId, pending: true });
    const files = await Promise.all(["verification-history", ...platforms.map((name) => "platforms/" + name)]
      .map((path) => fetchPublishedReport(path).catch(() => null)));
    setResponse((state) => state?.batchId === batchId ? { batchId, files } : state);
  }
  return <div className="wrap verification-history">
    <details key={batchId} onToggle={(event) => { if (event.currentTarget.open && !current) load(); }}>
      <summary>Verification history and other platforms</summary>
      {!current?.files ? <p role="status">Checking for matching reports…</p> : <>
        <div className="verification-history__intro">
          <p>History compares Linux and Android checks. Additional platform results apply only to the profiles shown.</p>
          <button type="button" onClick={load}>Reload reports</button>
        </div>
        <div className="verification-history__grid">
          <Timeline history={readVerificationHistory(current.files[0], runtime ?? null)} runtime={runtime} />
          {platforms.map((name, index) => <Platform key={name} name={name} platformsAtScan={proof.release_platforms}
            report={readPlatformReport(current.files[index + 1], proof, batchId, new Date(), prs)} />)}
        </div>
      </>}
    </details>
  </div>;
}
