import AvailabilityPanel from "./AvailabilityPanel.jsx";

const views = [
  ["changes", "What’s new", "Nightly candidates, grouped by change. Reverts and backports appear in All activity."],
  ["share", "Ready to share", "One row per fresh browser check. Select a row and copy the X prompt. Keep its platform, setup and limits in your draft."],
  ["source", "In Nightly source", "These merges are in the checked source. Browser results apply only to the tested behavior and platform."],
  ["review", "Needs review", "Unclear impact, missing evidence or a reported revert. Check the original PR before sharing."],
  ["all", "All activity", "Individual PRs across all channels, including older saved items. Clear filters to see everything."],
];

function stamp(value) {
  if (!value) return "unknown";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "unknown";
  return date.toLocaleString("en-US", {
    timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
}

export default function FeedSummary({ availability, coverage, counts, proof, selected, onSelect, pending, stale, recentCount, delta }) {
  const active = views.find(([key]) => key === selected);
  return (
    <section className="wrap feed-summary" data-source={coverage.source} aria-label="Review changes">
      <div className="feed-summary__line">
        <h2>Review changes</h2>
        {proof && <a href={proof.release_url} target="_blank" rel="noreferrer">
          Nightly {proof.version} ↗
        </a>}
      </div>
      <div className="feed-summary__range">
        <span>{stamp(coverage.from)} – {stamp(coverage.through)} UTC</span>
        <span>{recentCount} PRs in range</span>
        {coverage.source === "scheduled" && Number.isInteger(coverage.batchNew)
          && <span>Latest batch · {coverage.batchNew} new · {coverage.batchUpdated} updated</span>}
        {delta && (coverage.source !== "scheduled" || delta.new_pr_numbers.length !== recentCount) && <span>{delta.new_pr_numbers.length} added · {delta.updated_pr_numbers.length} updated locally</span>}
      </div>
      {stale && <p className="feed-summary__warning" role="status">
        Showing saved data. Changes after {stamp(coverage.through)} UTC haven’t been checked here.
      </p>}
      {pending > 0 && <p className="feed-summary__warning" role="status">
        {pending} PR{pending === 1 ? "" : "s"} awaiting file details. Retry with a manual scan when your GitHub budget resets.
      </p>}
      {coverage.gaps?.map((gap) => <p className="feed-summary__warning" key={gap}>{gap}</p>)}
      {availability && <AvailabilityPanel {...availability} />}
      <nav className="view-list" aria-label="Review views">
        {views.map(([key, name]) => (
          <button type="button" key={key} aria-pressed={selected === key} onClick={() => onSelect(key)}>
            {name}<span>{counts[key]}</span>
          </button>
        ))}
      </nav>
      <p className="feed-summary__hint">
        {selected === "share" && !counts.share
          ? "No checks are ready to share. Refresh to load a current, verified batch. Saved changes remain available for research."
          : active[2]}
      </p>
    </section>
  );
}
