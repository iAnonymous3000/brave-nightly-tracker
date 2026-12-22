/*
 * UI-only presentation for the classifier's vocabulary.
 *
 * `tracker-core.js` owns the category and impact *names* — they are validated,
 * persisted, and consumed by the Node scripts — so this map deliberately keys
 * off those same names instead of changing them. Anything here is safe to
 * restyle without touching the data contract.
 */

import { VALID_CATEGORIES, VALID_IMPACTS } from "./tracker-core.js";

const CATEGORY_PRESENTATION = {
  "Privacy & Security": { token: "--cat-privacy", short: "Privacy" },
  "Brave Shields": { token: "--cat-shields", short: "Shields" },
  "Brave Wallet": { token: "--cat-wallet", short: "Wallet" },
  "Brave Search": { token: "--cat-search", short: "Search" },
  "Leo AI": { token: "--cat-leo", short: "Leo AI" },
  "UI/UX": { token: "--cat-uiux", short: "UI/UX" },
  Performance: { token: "--cat-performance", short: "Performance" },
  Networking: { token: "--cat-networking", short: "Networking" },
  "Brave Origin": { token: "--cat-origin", short: "Origin" },
  Infrastructure: { token: "--cat-infrastructure", short: "Infra" },
  Other: { token: "--cat-other", short: "Other" },
};

const IMPACT_PRESENTATION = {
  high: { token: "--impact-high", label: "High impact", short: "High" },
  medium: { token: "--impact-medium", label: "Medium impact", short: "Medium" },
  low: { token: "--impact-low", label: "Low impact", short: "Low" },
  noise: { token: "--impact-noise", label: "Maintenance noise", short: "Noise" },
};

export const CATEGORY_NAMES = [...VALID_CATEGORIES];
export const IMPACT_NAMES = [...VALID_IMPACTS];

export function categoryStyle(category) {
  const preset = CATEGORY_PRESENTATION[category] || CATEGORY_PRESENTATION.Other;
  return {
    color: `var(${preset.token})`,
    short: preset.short,
    name: category in CATEGORY_PRESENTATION ? category : "Other",
  };
}

export function impactStyle(impact) {
  const preset = IMPACT_PRESENTATION[impact] || IMPACT_PRESENTATION.low;
  return {
    color: `var(${preset.token})`,
    label: preset.label,
    short: preset.short,
  };
}
