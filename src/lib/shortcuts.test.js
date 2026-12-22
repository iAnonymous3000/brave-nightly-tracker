// @vitest-environment node
import { cleanLinkTarget, copyCleanSelection, tabCycleMru } from "../../scripts/probes/shortcuts.mjs";

function word(text, left, top = 120) {
  return ["5", "1", "1", "1", "1", "1", left, top, 60, 30, "95", text].join("\t");
}
const menu = [
  word("Copy", 60, 60), word("Copy", 60), word("clean", 135), word("link", 210), word("Ctrl+C", 480),
].join("\n");

test("targets the middle of Copy clean link, ignoring ordinary Copy and the accelerator", () => {
  expect(cleanLinkTarget(menu)).toEqual([55, 45]);
  expect(cleanLinkTarget(menu.replace("clean", "Clean").replace("link", "Link"))).toEqual([55, 45]);
});

test.each([
  word("Copy", 60), menu.replace("clean", "something"), menu + "\n" + menu,
  [word("Copy", 60), word("clean", 135, 300), word("link", 210)].join("\n"),
  [word("Copy", 60), word("clean", "invalid"), word("link", 210)].join("\n"),
  [word("Copy", 60), word("clean", 135), word("link", 900)].join("\n"),
])("rejects ambiguous or incomplete native menu OCR %#", (text) => {
  expect(cleanLinkTarget(text)).toBeNull();
});

test("shortcuts cannot open pages or touch clipboard permissions outside the dedicated runner", async () => {
  vi.stubEnv("TRACKER_TAB_XVFB", "0");
  try {
    const context = { newPage: vi.fn(), grantPermissions: vi.fn(), clearPermissions: vi.fn() };
    for (const probe of [tabCycleMru, copyCleanSelection]) {
      expect(await probe(context)).toMatchObject({ state: "inconclusive" });
    }
    for (const fn of Object.values(context)) expect(fn).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
