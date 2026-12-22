/*
 * Inline 16px icon set. Kept local rather than pulled from a package so the
 * bundle stays dependency-free and the CSP never needs to widen.
 */

const base = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": "true",
  focusable: "false",
};

export function IconSearch(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2 13.5 13.5" />
    </svg>
  );
}

export function IconStar({ filled, ...props }) {
  return (
    <svg {...base} fill={filled ? "currentColor" : "none"} {...props}>
      <path d="M8 2.2l1.72 3.62 3.78.53-2.75 2.76.66 3.94L8 11.16l-3.41 1.89.66-3.94L2.5 6.35l3.78-.53z" />
    </svg>
  );
}

export function IconCheck(props) {
  return (
    <svg {...base} strokeWidth={2} {...props}>
      <path d="M3.2 8.4 6.3 11.4l6.5-6.9" />
    </svg>
  );
}

export function IconCheckCircle({ filled, ...props }) {
  return (
    <svg {...base} {...props}>
      <circle cx="8" cy="8" r="6" fill={filled ? "currentColor" : "none"} opacity={filled ? 0.18 : 1} />
      <path d="M5.3 8.2 7.2 10.1l3.6-4" />
    </svg>
  );
}

// Rotation is driven from CSS off the button's aria-expanded state, so the
// reduced-motion rules apply to it like every other transition.
export function IconChevron(props) {
  return (
    <svg {...base} {...props}>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

export function IconClose(props) {
  return (
    <svg {...base} {...props}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function IconSettings(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="8" cy="8" r="2.15" />
      <path d="M8 1.6v1.7M8 12.7v1.7M14.4 8h-1.7M3.3 8H1.6M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2M12.5 12.5l-1.2-1.2M4.7 4.7 3.5 3.5" />
    </svg>
  );
}

export function IconRefresh(props) {
  return (
    <svg {...base} {...props}>
      <path d="M13.4 7a5.5 5.5 0 1 0-.5 3.4" />
      <path d="M13.7 3.2v3.6h-3.6" />
    </svg>
  );
}

export function IconExternal(props) {
  return (
    <svg {...base} {...props}>
      <path d="M9.4 2.6h4v4" />
      <path d="M13.4 2.6 7.6 8.4" />
      <path d="M12 9.6v3.2a.8.8 0 0 1-.8.8H3.4a.8.8 0 0 1-.8-.8V4.8a.8.8 0 0 1 .8-.8h3.2" />
    </svg>
  );
}

export function IconEye(props) {
  return (
    <svg {...base} {...props}>
      <path d="M1.6 8S4 3.8 8 3.8 14.4 8 14.4 8 12 12.2 8 12.2 1.6 8 1.6 8Z" />
      <circle cx="8" cy="8" r="1.9" />
    </svg>
  );
}

export function IconCopy(props) {
  return (
    <svg {...base} {...props}>
      <rect x="5.4" y="5.4" width="8" height="8" rx="1.4" />
      <path d="M10.6 5.4V4a1.4 1.4 0 0 0-1.4-1.4H4A1.4 1.4 0 0 0 2.6 4v5.2A1.4 1.4 0 0 0 4 10.6h1.4" />
    </svg>
  );
}

export function IconDownload(props) {
  return (
    <svg {...base} {...props}>
      <path d="M8 2.4v7.2" />
      <path d="M5 6.9 8 9.9l3-3" />
      <path d="M2.8 12.2h10.4" />
    </svg>
  );
}

export function IconAlert(props) {
  return (
    <svg {...base} {...props}>
      <path d="M8 2.9 14.3 13H1.7z" />
      <path d="M8 6.6v2.7M8 11.3h.01" />
    </svg>
  );
}

export function IconKeyboard(props) {
  return (
    <svg {...base} {...props}>
      <rect x="1.6" y="4" width="12.8" height="8" rx="1.5" />
      <path d="M4.4 6.7h.01M6.9 6.7h.01M9.4 6.7h.01M11.9 6.7h.01M5 9.4h6" />
    </svg>
  );
}
