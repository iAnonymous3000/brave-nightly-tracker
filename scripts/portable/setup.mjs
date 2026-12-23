import "@testing-library/jest-dom/vitest";
import { beforeEach, expect, vi } from "vitest";
import { loadTimeData } from "./bindings.mjs";

globalThis.jest = vi;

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
