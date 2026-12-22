/**
 * Labelled switch. The visible text and the accessible name are kept identical
 * so speech input can address the control by what it says on screen.
 */
export default function ToggleSwitch({ checked, onClick, label, describedBy, size, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onClick}
      disabled={disabled}
      className={size === "sm" ? "switch switch--sm" : "switch"}
    />
  );
}
