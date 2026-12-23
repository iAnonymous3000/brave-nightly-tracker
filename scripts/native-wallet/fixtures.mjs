// All state belongs to a single disposable component test. No Wallet backend,
// native bindings, browser storage or account data are available to the UI.
import { createElement as h } from "react";

export const state = { frozen: new Set(), hidden: [], calls: [], panel: false };
export const WalletCardOptions = [{ id: "one", label: "First" }, { id: "two", label: "Second" }];
export const skipToken = Symbol("skip");
export const useGetIsRewardsCardFrozenQuery = (id) => ({ data: state.frozen.has(id) });
export const useFreezeRewardsCardMutation = () => [async (id) => {
  state.calls.push(["freeze", id]);
  state.frozen.add(id);
}];
export const useUnfreezeRewardsCardMutation = () => [async (id) => {
  state.calls.push(["unfreeze", id]);
  state.frozen.delete(id);
}];
export const LOCAL_STORAGE_KEYS = { FILTERED_OUT_WALLET_CARDS: "hidden" };
export function useLocalStorage(key) {
  if (key !== "hidden") throw new Error("Unexpected storage operation");
  return [state.hidden, (update) => { state.hidden = update(state.hidden); }];
}

// Preserve string IDs to check which labels the release actually requests.
export const getLocale = (id) => /(?:_CARD_TITLE|_FROM_HOME)$/.test(id) ? id + " $1" : id;
export const formatLocale = (id) => id;
export const WalletSelectors = { isWalletCreated: true, isWalletLocked: false };
export const UISelectors = {
  get isPanel() { return state.panel; },
  get isSidePanel() { return state.panel; },
  isMobile: false,
};
export const useSafeWalletSelector = (value) => value;
export const useSafeUISelector = (value) => value;

export const Empty = () => null;
export { Empty as WalletNav, Empty as CTAButton, Empty as TabHeader, Empty as Header, Empty as AddFunds };
export const Box = ({ children }) => h("div", null, children);
export { Box as Column, Box as Text, Box as Row, Box as DetailsButton, Box as BoxContainer, Box as IconBubble };
export const Control = ({ children, label, onClick, isDisabled, kind, css }) =>
  h("button", { disabled: isDisabled, onClick, "data-kind": kind, "data-styles": css }, label ?? children);
export { Control as ActionButton, Control as MenuButton, Control as WalletButton };
export const BottomSheet = ({ children, title, isOpen, onClose }) => isOpen
  ? h("section", { "aria-label": title }, h("button", { onClick: onClose }, "close"), children) : null;
export const Dialog = ({ children, isOpen }) => isOpen ? h("div", { role: "dialog" }, children) : null;

// Execute the upstream template functions with their actual component props.
// Token names are markers, not measured colors or browser-computed pixels.
export const color = {
  page: { background: "page" }, container: { background: "container", highlight: "highlight" },
  divider: { subtle: "subtle", faint: "faint" }, black: "black", text: { primary: "primary" },
  icon: { default: "icon" }, primitive: { neutral: { 90: "neutral-90" } },
};
export const duration = { m: "1s" }, easing = { out: "linear" }, radius = { full: "50%" };
export function styled(base) {
  return (parts, ...values) => function CapturedStyle(props) {
    const css = String.raw({ raw: parts }, ...values.map((v) => typeof v === "function" ? v(props) : v));
    return base === Control ? h(Control, { ...props, css })
      : h("div", { "data-styles": css, ref: props.ref }, props.children);
  };
}
styled.div = styled("div");

// Synchronous query results. No wallet operation may leave this fixture.
export const useGetPendingSignPolkadotTransactionRequestsQuery = () => ({ data: state.queue });
export const useAccountQuery = (id) => ({ account: id ? { id } : undefined });
export function useProcessSignPolkadotTransactionRequestMutation() {
  throw new Error("A mutation is outside the queue selection check.");
}
