import { IconAlert } from "./icons.jsx";

function Stat({ label, value, big }) {
  return (
    <div>
      <div className="stat__label">{label}</div>
      <div className={big ? "stat__value stat__value--num" : "stat__value"}>{value}</div>
    </div>
  );
}

function RateMeter({ label, bucket }) {
  if (!bucket || !Number.isFinite(Number(bucket.limit)) || Number(bucket.limit) <= 0) return null;

  const remaining = Number(bucket.remaining) || 0;
  const limit = Number(bucket.limit);
  const pct = Math.max(0, Math.min(100, (remaining / limit) * 100));
  const tone = pct <= 10 ? "danger" : pct <= 25 ? "warn" : "ok";

  return (
    <div>
      <div className="meter__top">
        <span>{label}</span>
        <span>{remaining} / {limit}</span>
      </div>
      <div
        className="meter__track"
        role="meter"
        aria-label={`GitHub ${label} rate limit remaining`}
        aria-valuenow={remaining}
        aria-valuemin={0}
        aria-valuemax={limit}
      >
        <div className="meter__fill" data-tone={tone} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * The daily-health surface: what the scheduled GitHub Action last managed to
 * do, and how much GitHub budget a live scan still has. Collapsed behind a
 * single chip in the top bar, because on a healthy day none of it needs acting on.
 */
export default function HealthPanel({
  artifact,
  status,
  errorMessage,
  ageLabel,
  warnings,
  blockers = [],
  rateLimits,
  useFixtures,
  imported,
  latestRunLabel,
  mergedSinceLabel,
  sourcePath,
  trusted,
  onRefresh,
  manualScan,
  scanLabel,
  busy,
}) {
  return (
    <section className="panel" aria-labelledby="health-heading">
      <div className="panel__head">
        <h2 id="health-heading" className="panel__title">Scheduled scan</h2>
        {useFixtures
          ? <span className="tag tag--warn">Sample data</span>
          : <span className="panel__source mono">{sourcePath}</span>}
        <button type="button" className="btn btn--quiet" disabled={status === "loading"} onClick={onRefresh}>Refresh scan status</button>
      </div>

      <div className="panel__body">
        {status === "loading" && (
          <p role="status" className="setting__desc">
            Reading the latest scheduled scan…
          </p>
        )}

        {status === "error" && (
          <div className="notice notice--warn" role="alert">
            <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="notice__body">{errorMessage}</div>
          </div>
        )}

        {status === "ready" && !artifact && (
          <p className="setting__desc">
            No scheduled scan has been published yet. Run a live scan instead, or wait for the
            daily job to commit its first result.
          </p>
        )}

        {status === "ready" && artifact && (
          <>
            <div className="statgrid">
              <Stat label="Last run" value={latestRunLabel || "Not recorded"} />
              <Stat label="Scan age" value={ageLabel} />
              {/* The big numerals mean "importable"; an untrusted scan's counts
                  are shown, but not as the focal point. */}
              <Stat label="New in scheduled scan" value={String(artifact.newCount)} big={trusted && artifact.checkpointAdvanced} />
              <Stat label="Updated in scheduled scan" value={String(artifact.updatedCount)} big={trusted && artifact.checkpointAdvanced} />
            </div>

            <div className="taglist" style={{ marginTop: 0 }}>
              <span className={trusted && artifact.checkpointAdvanced ? "tag tag--ok" : "tag tag--warn"}>
                {artifact.checkpointAdvanced ? "Coverage saved" : "Next scan re-covers this range"}
              </span>
              {mergedSinceLabel && (
                <span className="tag">Covers merges since {mergedSinceLabel}</span>
              )}
              {imported && <span className="tag tag--ok">Imported into queue</span>}
            </div>

            {/* Reasons it cannot be imported come first and say so; other
                warnings are just warnings. */}
            {(blockers.length > 0 || warnings.length > 0) && (
              <div className="notices" style={{ marginTop: 0 }}>
                {blockers.length > 0 && !imported && (
                  <div className="notice notice--warn" role="status">
                    <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
                    <div className="notice__body">
                      {blockers.length === 1 ? blockers[0] : (
                        <>
                          <div>Can&rsquo;t be imported &mdash; {blockers.length} reasons:</div>
                          <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "1.2em" }}>
                            {blockers.map((reason) => <li key={reason}>{reason}</li>)}
                          </ul>
                        </>
                      )}
                    </div>
                  </div>
                )}
                {warnings.length > 0 && (
                  <div className="notice notice--warn" role="status">
                    <IconAlert style={{ flexShrink: 0, marginTop: 2 }} />
                    <div className="notice__body">
                      {warnings.length === 1 ? warnings[0] : (
                        <>
                          <div>{warnings.length} scan warnings:</div>
                          <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "1.2em" }}>
                            {warnings.map((warning) => <li key={warning}>{warning}</li>)}
                          </ul>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {manualScan && (
          <div className="setting">
            <p className="setting__desc">Manual scans query GitHub directly and retry missing file details. The scheduled snapshot refreshes automatically.</p>
            <button type="button" className="btn" onClick={manualScan} disabled={busy}>{scanLabel}</button>
          </div>
        )}
        <div className="meterlist">
          <div className="stat__label">GitHub budget</div>
          {useFixtures ? (
            <p className="setting__desc" style={{ margin: 0 }}>
              Sample data is on, so no GitHub requests are being spent.
            </p>
          ) : rateLimits ? (
            <>
              <RateMeter label="core" bucket={rateLimits.core} />
              <RateMeter label="search" bucket={rateLimits.search} />
            </>
          ) : (
            <p className="setting__desc" style={{ margin: 0 }}>Rate limits not loaded yet.</p>
          )}
        </div>
      </div>
    </section>
  );
}
