import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import postcss from "postcss";
import { components, paths } from "./components.mjs";
import { state } from "./fixtures.mjs";

const limitations = "Isolated release React components in jsdom with mock queue and card state, storage, locale keys and controls. CSS checks evaluate template declarations with token markers. No real card, wallet, network, browser rendering or installed Nightly behavior was tested.";
const tests = [
  ["queue", "Requests cycle in order and selection stays in range when a pending request disappears", async (ui) => {
    let latest;
    function Queue() {
      latest = ui.useSignPolkadotTransactionsQueue();
      return null;
    }
    const change = async (...ids) => {
      state.queue = ids.map((id) => ({ id, accountId: "account-" + id }));
      await ui.render(Queue);
      assert.equal(latest.queueLength, ids.length);
    };
    const expectSelection = (number, id) => {
      assert.equal(latest.queueNumber, number);
      assert.equal(latest.queueIndex, number - 1);
      assert.equal(latest.selectedRequest?.id, id);
      assert.equal(latest.signingAccount?.id, id ? "account-" + id : undefined);
      assert.equal(latest.isDisabled, number !== 1);
    };
    const next = async () => act(async () => latest.queueNextSignTransaction());
    await change();
    expectSelection(1, undefined);
    await change(21, 35);
    expectSelection(1, 21);
    await next();
    expectSelection(2, 35);
    await next();
    expectSelection(1, 21);
    await next();
    await change(35);
    expectSelection(1, 35);
    await change();
    expectSelection(1, undefined);
  }],
  ["menu", "More opens the four menu entries and closes without changing card state", async (ui) => {
    await ui.details("one");
    assert.equal(ui.find("section"), null);
    await ui.click("BUTTON_MORE");
    assert.deepEqual([...ui.find("section").querySelectorAll("button")].map((b) => b.textContent),
      ["close", "FREEZE_CARD", "SPENDING_LIMIT", "CHANGE_CARD_DETAILS", "REMOVE_FROM_WALLET"]);
    await ui.click("close");
    assert.equal(ui.find("section"), null);
    assert.deepEqual(state.calls, []);
  }],
  ["freeze", "Cancel leaves the mock card unchanged and confirm routes freeze and unfreeze to the selected ID", async (ui) => {
    await ui.details("two");
    await ui.open("FREEZE_CARD");
    await ui.click("BUTTON_CANCEL");
    assert.deepEqual(state.calls, []);
    assert.equal(ui.dialog(), null);
    await ui.open("FREEZE_CARD");
    await ui.click("FREEZE_CARD_BUTTON");
    assert.equal(ui.dialog(), null);
    assert.deepEqual(state.calls, [["freeze", "two"]]);
    assert.equal(ui.button("ADD_FUNDS").disabled, true);
    await ui.details("one");
    assert.equal(ui.button("ADD_FUNDS").disabled, false);
    await ui.click("BUTTON_MORE");
    assert.ok(ui.button("FREEZE_CARD"));
    await ui.click("close");
    await ui.details("two");
    await ui.open("UNFREEZE_CARD");
    await ui.click("UNFREEZE_CARD_BUTTON");
    assert.equal(ui.dialog(), null);
    assert.deepEqual(state.calls, [["freeze", "two"], ["unfreeze", "two"]]);
    assert.equal(ui.button("ADD_FUNDS").disabled, false);
  }],
  ["hide", "Hide and cancel buttons request dark theme tokens and hiding adds one ID only once", async (ui) => {
    let closed = 0;
    const props = { card: "two", isOpen: true, onClose: () => { closed++; } };
    await ui.render(ui.HideCardPopup, props);
    for (const name of ["BUTTON_CANCEL", "CONFIRM_HIDING_TOKEN"]) {
      const css = postcss.parse(ui.button(name).dataset.styles);
      const dark = css.nodes.find((rule) => rule.params === "(prefers-color-scheme: dark)");
      assert.deepEqual(declarations(dark), {
        "--leo-button-color": "unset",
        "--leo-color-button-background": "neutral-90",
        "--leo-color-schemes-on-primary": "black",
        "--leo-color-text-interactive": "primary",
      });
    }
    assert.equal(ui.button("BUTTON_CANCEL").dataset.kind, "outline");
    await ui.click("BUTTON_CANCEL");
    assert.equal(closed, 1);
    assert.deepEqual(state.hidden, []);
    await ui.click("CONFIRM_HIDING_TOKEN");
    await ui.click("CONFIRM_HIDING_TOKEN");
    assert.deepEqual(state.hidden, ["two"]);
    assert.equal(closed, 3);
    await ui.render(ui.HideCardPopup, { ...props, card: undefined });
    await ui.click("CONFIRM_HIDING_TOKEN");
    assert.equal(closed, 3);
  }],
  ["wrapper", "Side panel emits full-width card styles and no outer padding above both breakpoints", async (ui) => {
    for (const panel of [false, true]) {
      state.panel = panel;
      await ui.render(ui.WalletPageWrapper, {
        wrapContentInBox: true, useCardInPanel: true, children: h("span", { id: "content" }),
      });
      const card = ui.find("#content").parentElement;
      const style = declarations(postcss.parse(card.dataset.styles));
      const wrapper = postcss.parse(card.parentElement.dataset.styles);
      const base = declarations(wrapper);
      const medium = declarations(wrapper.nodes.find((rule) => rule.params === "screen and (max-width: 1100px)"));
      const small = declarations(wrapper.nodes.find((rule) => rule.params === "screen and (max-width: 660px)"));
      assert.equal(base.padding, panel ? "0px" : "0px 0px 32px 0px");
      assert.equal(base["padding-left"], panel ? "0px" : "var(--left-padding-with-nav)");
      assert.equal(base["--bottom-position"], panel ? "0px" : "67px");
      assert.equal(medium.padding, panel ? "0px" : "0px 32px 32px 32px");
      assert.equal(small.padding, "0px");
      assert.equal(style["max-width"], panel ? "unset" : "768px");
      assert.equal(style["border-radius"], panel ? "24px 24px 0px 0px" : "24px");
      assert.equal(style["min-height"], panel ? "calc(100svh - var(--bottom-position) - var(--top-position))" : "466px");
    }
  }],
];

function declarations(rule) {
  return Object.fromEntries(rule.nodes.filter((n) => n.type === "decl").map((n) => [n.prop, n.value]));
}

async function exercise(root, modules, test) {
  state.calls = [];
  state.frozen.clear();
  state.hidden = [];
  state.panel = false;
  const find = (query) => document.querySelector(query);
  const dialog = () => find('[role="dialog"]');
  const button = (label) => {
    const matches = [...document.querySelectorAll("button")].filter((node) => node.textContent === label);
    assert.equal(matches.length, 1, "Expected a unique " + label + " button");
    return matches[0];
  };
  // Confirmation closes the dialog in a promise continuation.
  const click = (label) => act(async () => { button(label).click(); });
  const render = (component, props) => act(async () => { root.render(h(component, props)); });
  const details = (cardId) => render(modules.RewardsCardDetails, { visible: true, cardId, title: "Fixture" });
  const open = async (choice) => {
    await click("BUTTON_MORE");
    await click(choice);
    assert.equal(find("section"), null);
    assert.equal(dialog().querySelector('[slot="subtitle"]').textContent, choice + "_TITLE Second");
  };
  await test({ ...modules, render, details, find, dialog, click, button, open });
}

export async function run() {
  const dom = new JSDOM("<!doctype html><div id='app'></div>");
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.S = new Proxy({}, { get: (_, key) => key.replace(/^BRAVE_WALLET_/, "") });
  const results = tests.map(([key, name]) => ({ path: paths[key], name, status: "failed" }));
  try {
    const { createRoot } = await import("react-dom/client");
    const modules = await components();
    for (const [i, [key, , test]] of tests.entries()) {
      const root = createRoot(document.querySelector("#app"));
      try {
        await exercise(root, modules, test);
        results[i].status = "passed";
      } catch (error) {
        console.error("Wallet component check failed", key, error.message);
      } finally {
        await act(async () => { root.unmount(); });
      }
    }
  } catch (error) {
    console.error("Unable to load reviewed Wallet components", error.message);
  } finally {
    dom.window.close();
  }
  return { status: results.every((r) => r.status === "passed") ? "passed" : "failed", results, limitations };
}

if (import.meta.main) {
  const report = await run();
  await writeFile("/output/wallet-results.json", JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  if (report.status !== "passed") process.exitCode = 1;
}
