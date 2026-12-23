import { createElement } from "react";

// These suites inspect the DOM produced by upstream React components.
// Replace style-only wrappers, generated strings and design-system inputs.
// Preserve document order, identifiers, handlers and the supplied disabled
// value. No rendering, localization, or layout conclusions follow.
const identity = new Proxy({}, { get: (_, name) => name });
globalThis.S = identity;
export const styles = identity;
export const getLocale = (key) => key;
export const formatLocale = (key) => key;
export const classnames = (...values) => values.filter(Boolean).join(" ");
export const Link = "a";
export const container = Wrapper;
export const DEFAULT_MAX_ALIASES = 5; // Synthetic fixture limit, supplied to both test and component.
export function EmailAliasLimitReached() { throw new Error("Unmodeled limit dialog"); }

export const styled = Object.assign((component) => () => component, { div: () => "div", h4: () => "h4" });
export const color = { divider: {}, dialogs: {}, text: {}, icon: {}, neutralVariant: {} };
export const font = { heading: {}, default: {}, small: {} };
export const typography = { heading: { h4: {} }, lineHeight: {} };
export const radius = {}, spacing = {};

export function Icon({ name }) {
  return createElement("leo-icon", { ref: (node) => { if (node) node.name = name; } });
}

export function Button({ isDisabled, onClick, children, id, className, title, "data-testid": testId }) {
  const ref = (node) => {
    if (!node) return;
    const root = node.shadowRoot || node.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    button.disabled = Boolean(isDisabled);
    root.replaceChildren(button);
  };
  return createElement("leo-button", {
    id, title, ref, className, "data-testid": testId, isdisabled: String(Boolean(isDisabled)), onClick,
  }, children);
}

export function Input({ value, placeholder, onInput, children }) {
  return createElement("leo-input", { value, placeholder, oninput: onInput }, children);
}

export function Wrapper({ children, className }) {
  return createElement("div", { className }, children);
}

export const style = { scope: "", passthrough: { css() {} } };
export const scoped = { css: () => style };

export function Tooltip({ children, onVisibilityChange }) {
  const ref = (node) => { if (node) node.onVisibilityChange = onVisibilityChange; };
  return createElement("leo-tooltip", { ref }, children);
}
