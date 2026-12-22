import { useEffect, useRef } from "react";
import { IconClose } from "./icons.jsx";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "textarea:not([disabled])",
  "select:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Modal shell with the behaviour a dialog is expected to have: focus moves in
 * on open, Tab is trapped, Escape closes, and focus returns to whatever opened
 * it. Rendered only while open so closed dialogs contribute nothing to the
 * accessibility tree or the document text.
 */
export default function Dialog({ id, titleId, title, onClose, children, footer, width }) {
  const panelRef = useRef(null);
  const restoreRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    restoreRef.current = typeof document !== "undefined" ? document.activeElement : null;
    const panel = panelRef.current;
    if (!panel) return undefined;

    // aria-modal describes the boundary; inert also enforces it for assistive
    // technology and programmatic focus. Restore pre-existing state on close.
    const background = [];
    for (let branch = panel.parentElement; branch?.parentElement; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch) continue;
        background.push([sibling, sibling.inert]);
        sibling.inert = true;
      }
      if (branch.parentElement === document.body) break;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const first = panel.querySelector(FOCUSABLE);
    (first || panel).focus?.();

    return () => {
      for (const [element, wasInert] of background) element.inert = wasInert;
      document.body.style.overflow = previousOverflow;
      const restore = restoreRef.current;
      if (restore && typeof restore.focus === "function" && restore.isConnected) restore.focus();
    };
  }, []);

  // The listener lives on the document, not the panel: a control that becomes
  // disabled while focused (Save token, Reset seen) drops focus to <body>, and a
  // panel-scoped handler would then never see Escape or Tab again.
  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const onKeyDown = (event) => {
      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;

      const targets = [...panel.querySelectorAll(FOCUSABLE)];
      if (!targets.length) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = targets[0];
      const last = targets[targets.length - 1];
      const active = document.activeElement;

      if (!panel.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div
      className="scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        id={id}
        ref={panelRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={width ? { maxWidth: width } : undefined}
      >
        <div className="dialog__head">
          <h2 id={titleId} className="dialog__title">{title}</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close dialog">
            <IconClose />
          </button>
        </div>
        <div className="dialog__body">{children}</div>
        {footer && <div className="dialog__foot">{footer}</div>}
      </div>
    </div>
  );
}
