import Dialog from "./Dialog.jsx";
import ToggleSwitch from "./ToggleSwitch.jsx";

/**
 * Settings covers exactly three things: the optional GitHub token, the sample-data
 * switch, and the destructive queue-maintenance actions that should never sit a
 * mis-click away from the review flow.
 */
export default function SettingsDialog({
  panelId,
  settings,
  draftToken,
  tokenStatusMessage,
  tokenAction,
  scanBusy,
  setDraftToken,
  onSaveToken,
  onClearToken,
  onToggleFixtures,
  onResetSeen,
  seenCount,
  scheduledScanBranch,
  onClose,
}) {
  const fixtureDescriptionId = "fixture-mode-description";
  const tokenHelpId = "github-token-help";
  const busy = tokenAction === "saving" || tokenAction === "clearing";

  return (
    <Dialog
      id={panelId}
      titleId="settings-heading"
      title="Settings"
      onClose={onClose}
      footer={(
        <button type="button" className="btn" onClick={onClose}>
          Close settings
        </button>
      )}
    >
      <div className="setting setting--stacked">
        <div>
          <label className="setting__label" htmlFor="github-token-input">
            Optional GitHub token
          </label>
          <div className="setting__desc">
            Raises your GitHub rate limit and lets the app read scheduled scan results from the{" "}
            <code>{scheduledScanBranch}</code> branch of a private repo.
          </div>
        </div>
        <div className="inputrow">
          <input
            id="github-token-input"
            className="field mono"
            type="password"
            autoComplete="new-password"
            value={draftToken}
            onChange={(event) => setDraftToken(event.target.value)}
            placeholder="ghp_…"
            aria-describedby={tokenHelpId}
          />
          <button type="button" className="btn" onClick={onSaveToken} disabled={busy}>
            {tokenAction === "saving" ? "Saving…" : "Save token"}
          </button>
          <button type="button" className="btn btn--quiet" onClick={onClearToken} disabled={busy}>
            {tokenAction === "clearing" ? "Clearing…" : "Clear"}
          </button>
        </div>
        <p id={tokenHelpId} className="field-help">
          Held in this tab only, sent only to GitHub, and dropped on reload — it is never written to
          browser storage.
        </p>
        <p role="status" className="field-help" style={{ color: tokenAction ? "var(--warn)" : "var(--ok)" }}>
          {tokenAction ? "" : tokenStatusMessage}
        </p>
      </div>

      <div className="setting">
        <div>
          <div className="setting__label">Sample data</div>
          <div id={fixtureDescriptionId} className="setting__desc">
            Load bundled sample PRs so you can exercise filters, overrides, and the Leo hand-off
            without spending any GitHub requests. Sample records, stars, and review state are stored separately from your live queue.
          </div>
        </div>
        <ToggleSwitch
          checked={settings.useFixtures}
          onClick={onToggleFixtures}
          label="Sample data"
          describedBy={fixtureDescriptionId}
          disabled={scanBusy}
        />
      </div>

      <div className="setting">
        <div>
          <div className="setting__label">Read state</div>
          <div className="setting__desc">
            {seenCount > 0
              ? `${seenCount} PR${seenCount === 1 ? " is" : "s are"} marked as read. Resetting marks them all unread again.`
              : "Nothing is marked as read yet."}
          </div>
        </div>
        <button
          type="button"
          className="btn btn--danger"
          onClick={onResetSeen}
          disabled={seenCount === 0}
        >
          Reset read state
        </button>
      </div>

      <div className="setting setting--stacked">
        <div className="setting__label">Brave Leo workflow</div>
        <p className="setting__desc">
          Scan, select the PRs you care about, use the copy actions, then paste the generated prompt
          into Brave Leo for review notes or a post. Editorial judgement stays with you and Leo;
          this app only collects, classifies, and remembers.
        </p>
      </div>
    </Dialog>
  );
}
