import Dialog from "./Dialog.jsx";

const SHORTCUTS = [
  { keys: ["j"], label: "Next PR" },
  { keys: ["k"], label: "Previous PR" },
  { keys: ["Enter"], label: "Show or hide details" },
  { keys: ["x"], label: "Select or deselect" },
  { keys: ["Shift", "x"], label: "Select visible / clear selection" },
  { keys: ["s"], label: "Star" },
  { keys: ["r"], label: "Mark read / unread" },
  { keys: ["Shift", "r"], label: "Mark all visible as read" },
  { keys: ["u"], label: "Undo the last bulk action" },
  { keys: ["e"], label: "Mark reviewed / unreviewed" },
  { keys: ["Shift", "e"], label: "Mark selection reviewed / unreviewed" },
  { keys: ["o"], label: "Open on GitHub" },
  { keys: ["c"], label: "Copy review prompt" },
  { keys: ["Shift", "c"], label: "Copy X prompt for visible checked changes" },
  { keys: ["/"], label: "Search the queue" },
  { keys: ["Esc"], label: "Close details, then clear search, then filters" },
  { keys: ["?"], label: "Show this list" },
];

export default function ShortcutsDialog({ onClose }) {
  return (
    <Dialog titleId="shortcuts-heading" title="Keyboard shortcuts" onClose={onClose} width={520}>
      <div className="keys">
        {SHORTCUTS.map((shortcut) => (
          <div className="keys__item" key={shortcut.label}>
            <span>{shortcut.label}</span>
            <span>
              {shortcut.keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </span>
          </div>
        ))}
      </div>
      <p className="field-help">
        Shortcuts are off while a text field has focus, so typing in search never triggers them.
      </p>
    </Dialog>
  );
}
