import { useEffect } from "react";

// Enter is the native activation key for links and buttons. Everything else in
// the map is a plain letter that no control claims, so only Enter needs to yield.
const ACTIVATABLE = "a[href], button, summary, [role='button'], [role='checkbox'], [role='switch']";

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT"
    || tag === "TEXTAREA"
    || tag === "SELECT"
    || target.isContentEditable === true
  );
}

/**
 * Queue-level keyboard control. Triage is the whole job here, so the list is
 * navigable and actionable without the mouse. Keys are inert while a text field
 * has focus and while a modal is open, so typing never fires an action.
 */
export default function useQueueKeyboard({ enabled, handlers }) {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;

    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;

      const typing = isTypingTarget(event.target);

      if (event.key === "Escape") {
        if (handlers.onEscape?.(typing, event.target)) event.preventDefault();
        return;
      }

      if (typing) return;
      // Navigation is global. Triage commands require the queue or page body,
      // so e.g. Shift+R on the settings button cannot mark the whole view read.
      const target = event.target;
      if (target?.closest && target !== document.body && target !== document.documentElement
        && !target.closest(".ledger, .selectionbar, .action-status")
        && !["?", "/", "j", "k"].includes(event.key)) return;
      if (event.repeat && !["j", "k"].includes(event.key)) return;

      if (event.key === "Enter" && event.target?.closest?.(ACTIVATABLE)) return;

      const map = {
        j: handlers.onNext,
        k: handlers.onPrev,
        x: handlers.onToggleSelect,
        s: handlers.onStar,
        e: handlers.onToggleReviewed,
        o: handlers.onOpen,
        c: handlers.onCopyPrompt,
        r: handlers.onToggleRead,
        u: handlers.onUndo,
        // Shift variants act on the selection or the whole view, not one row.
        C: handlers.onCopyPostPrompt,
        E: handlers.onToggleSelectionReviewed,
        X: handlers.onSelectVisible,
        R: handlers.onMarkVisibleRead,
        Enter: handlers.onToggleExpand,
        "/": handlers.onFocusSearch,
        "?": handlers.onShowShortcuts,
      };

      // Shift, not the character, selects the variant: CapsLock must not turn
      // a single-row action into a selection-wide one.
      const key = event.key.length === 1
        ? (event.shiftKey ? event.key.toUpperCase() : event.key.toLowerCase())
        : event.key;
      const action = map[key];
      if (!action) return;

      event.preventDefault();
      action();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, handlers]);
}
