import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { transformSync } from "rolldown/experimental";
import pins from "./pins.json" with { type: "json" };

const hub = "components/brave_wallet_ui/card_hub/";
const details = hub + "components/rewards_card_details/";
const wrapper = "components/brave_wallet_ui/page/components/wallet_page_wrapper/";
export const paths = {
  queue: "components/brave_wallet_ui/common/hooks/use_sign_polkadot_tx_queue.tsx",
  details: details + "rewards_card_details.tsx",
  menu: details + "components/rewards_card_more_menu/rewards_card_more_menu.tsx",
  freeze: details + "components/freeze_unfreeze_card_popup/freeze_unfreeze_card_popup.tsx",
  hide: hub + "components/hide_card_popup/hide_card_popup.tsx",
  buttons: hub + "card_hub.style.ts",
  wrapper: wrapper + "wallet_page_wrapper.tsx",
  layout: wrapper + "wallet_page_wrapper.style.ts",
};

const aliases = new Map([
  ["./components/rewards_card_more_menu/rewards_card_more_menu", "menu"],
  ["./components/freeze_unfreeze_card_popup/freeze_unfreeze_card_popup", "freeze"],
  ["../../card_hub.style", "buttons"], ["$wallet/card_hub/card_hub.style", "buttons"],
  ["./wallet_page_wrapper.style", "layout"],
  ["styled-components", "styled"], ["@brave/nala/react/button", "button"], ["@brave/nala/react/icon", "icon"],
]);

// Only the pinned modules can execute. Every external Wallet dependency is
// a fixture. Unknown imports from upstream fail instead of being loaded.
export async function components() {
  const modules = new Map();
  for (const [id, path] of Object.entries(paths)) {
    const source = await readFile("data/" + path);
    if (createHash("sha256").update(source).digest("hex") !== pins[path]) throw new Error("Changed input: " + path);
    const result = transformSync(path, source.toString("utf8"), { jsx: { runtime: "classic" } });
    if (result.errors.length) throw new Error("Unable to compile " + path);
    modules.set(id, result.code);
  }
  for (const [id, name] of [["styled", "styled"], ["button", "Control"], ["icon", "Empty"]]) {
    modules.set(id, "export { " + name + " as default } from './fixtures.mjs'");
  }
  modules.set("asset", "export default 'placeholder'");
  const fixtures = new URL("./fixtures.mjs", import.meta.url).href;
  const react = import.meta.resolve("react");
  const scheme = "wallet-test:";
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith(scheme)) return { url: specifier, shortCircuit: true };
      if (!context.parentURL?.startsWith(scheme)) return next(specifier, context);
      if (specifier === "react") return { url: react, shortCircuit: true };
      if (aliases.has(specifier)) return { url: scheme + aliases.get(specifier), shortCircuit: true };
      if (/\.(?:svg|png)$/.test(specifier)) return { url: scheme + "asset", shortCircuit: true };
      if (/^(?:\$wallet\/|\$web-common\/|@brave\/|@reduxjs\/|\.\.?\/)/.test(specifier)) {
        return { url: fixtures, shortCircuit: true };
      }
      throw new Error("Unexpected component dependency");
    },
    load(url, context, next) {
      if (!url.startsWith(scheme)) return next(url, context);
      const source = modules.get(url.slice(scheme.length));
      if (!source) throw new Error("Unknown test module");
      return { source, format: "module", shortCircuit: true };
    },
  });
  try {
    const { RewardsCardDetails } = await import("wallet-test:details");
    const { HideCardPopup } = await import("wallet-test:hide");
    const { WalletPageWrapper } = await import("wallet-test:wrapper");
    const { useSignPolkadotTransactionsQueue } = await import("wallet-test:queue");
    return { RewardsCardDetails, HideCardPopup, WalletPageWrapper, useSignPolkadotTransactionsQueue };
  } finally {
    hooks.deregister();
  }
}
