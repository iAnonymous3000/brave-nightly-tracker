import { IconCheck, IconCheckCircle, IconClose, IconCopy } from "./icons.jsx";

/**
 * Appears only when something is selected. The two Leo hand-offs are the point
 * of the product, so they get the weight — and their feedback lands here, in
 * the bar the operator is looking at, not in a notice at the top of the page.
 */
export default function SelectionBar({
  count,
  hiddenCount = 0,
  unreviewedCount = 0,
  status = null,
  onUndo,
  undoLabel,
  onCopyReviewPrompt,
  onCopyXPrompt,
  onMarkReviewed,
  onMarkUnreviewed,
  onClear,
}) {
  if (!count) return null;

  const allReviewed = unreviewedCount === 0;
  const copied = status?.kind === "copied" ? status.which : null;

  return (
    <div className="selectionbar" role="region" aria-label="Selected PR actions" id="selection-actions" tabIndex={-1}>
      <div className="selectionbar__lead">
        {/* On narrow screens the status replaces the count rather than adding a
            line; the bar must not outgrow a 320px viewport at 200% text. */}
        <span className="selectionbar__count">
          <span className={status?.message ? "selectionbar__count-text" : undefined}>{count} selected</span>
        </span>
        {status?.message && (
          <span className="selectionbar__status" data-kind={status.kind}>
            {status.message}
            {onUndo && (
              <button
                type="button"
                className="btn btn--sm btn--ghost selectionbar__undo"
                data-undo="true"
                aria-label={undoLabel}
                onClick={onUndo}
              >
                Undo
              </button>
            )}
          </span>
        )}
        {hiddenCount > 0 && !status?.message && (
          <span className="selectionbar__hidden">{hiddenCount} hidden by filters, still included</span>
        )}
      </div>
      <div className="selectionbar__actions">
        <button type="button" className="btn btn--primary" aria-label="Copy review prompt" onClick={onCopyReviewPrompt}>
          {copied === "review" ? <IconCheck /> : <IconCopy />}
          Review prompt
        </button>
        <button type="button" className="btn" aria-label="Copy post prompt" onClick={onCopyXPrompt}>
          {copied === "post" ? <IconCheck /> : <IconCopy />}
          Post prompt
        </button>
        <button
          type="button"
          className="btn btn--quiet"
          onClick={allReviewed ? onMarkUnreviewed : onMarkReviewed}
        >
          <IconCheckCircle filled={allReviewed} />
          {allReviewed ? `Mark ${count} unreviewed` : `Mark ${unreviewedCount} reviewed`}
        </button>
        <button type="button" className="btn btn--ghost btn--icon" onClick={onClear} aria-label="Clear selection">
          <IconClose />
        </button>
      </div>
    </div>
  );
}
