import "@testing-library/jest-dom/vitest";
import { beforeEach, expect, vi } from "vitest";
import { loadTimeData } from "./bindings.mjs";

globalThis.jest = vi;

if (/\/page\/components\/(header|full_page)\/index\.test\.tsx$/.test(expect.getState().testPath)) {
  // Start at desktop width. The upstream cases mock narrow viewports.
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
}

if (expect.getState().testPath.endsWith("/state/browser_background_store.test.ts")) {
  // Use the isolated document's storage even when Node defines its own.
  vi.stubGlobal("localStorage", globalThis.jsdom.window.localStorage);
  loadTimeData.getBoolean = (key) => {
    if (key === "customBackgroundFeatureEnabled") return false;
    throw new Error("Unexpected background setting");
  };
  loadTimeData.getString = (key) => {
    if (key === "sponsoredRichMediaBaseUrl") return "";
    throw new Error("Unexpected background URL");
  };
}

if (expect.getState().testPath.endsWith("/brave_recap/components/app.test.tsx")) {
  // Match the upstream DOM test environment. Vitest exposes Node's URL
  // implementation by default, including its own blob registry.
  globalThis.URL = globalThis.jsdom.window.URL;
  window.AnimationEvent ??= class AnimationEvent extends window.Event {};
  window.matchMedia ??= () => { throw new Error("Expected upstream media mock"); };
  loadTimeData.getBoolean = (key) => {
    if (key === "isIOS") return false;
    throw new Error("Unexpected platform setting");
  };
  beforeEach(() => vi.clearAllMocks());
}
