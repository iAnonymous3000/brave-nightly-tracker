// @vitest-environment node
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeAliasPromo, probeWelcomeImport, seedImportSource } from "../../scripts/probes/onboarding.mjs";

test("seeding never writes into an occupied folder", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nightly-check-"));
  try {
    await writeFile(join(folder, "existing"), "leave alone");
    await expect(seedImportSource(folder)).rejects.toThrow();
    expect(await readdir(folder)).toEqual(["existing"]);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test.runIf(process.platform === "linux")("the Linux fixture offers an empty Chrome bookmark source only", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nightly-check-"));
  try {
    await seedImportSource(folder);
    const chrome = join(folder, ".config", "google-chrome");
    const state = JSON.parse(await readFile(join(chrome, "Local State"), "utf8"));
    expect(Object.keys(state.profile.info_cache)).toEqual(["Default"]);
    expect(await readdir(join(chrome, "Default"))).toEqual(["Bookmarks"]);
    expect(JSON.parse(await readFile(join(chrome, "Default", "Bookmarks"), "utf8")).roots).toEqual({});
    await expect(seedImportSource(folder)).rejects.toThrow();
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("Welcome compares exact rendered headings and stops at the profile chooser", async () => {
  const click = vi.fn();
  const heading = { innerText: vi.fn(), waitFor: vi.fn() };
  const option = { waitFor: vi.fn(), click: vi.fn() };
  const step = { locator: () => ({ getByRole: () => option }), getByRole: () => heading };
  const page = {
    setDefaultTimeout: vi.fn(), goto: vi.fn(), url: () => "chrome://welcome/",
    locator: vi.fn((selector) => selector.includes('"import"') ? step : { getByRole: () => ({ click }) }),
    close: vi.fn().mockResolvedValue(),
  };
  const context = { newPage: async () => page };
  const spec = { expected: "New heading", previous: "Earlier heading" };
  for (const [text, state] of [[spec.expected, "present"], [spec.previous, "absent"], ["New heading!", "inconclusive"]]) {
    heading.innerText.mockResolvedValueOnce(text);
    expect((await probeWelcomeImport(context, spec)).state).toBe(state);
  }
  option.waitFor.mockRejectedValueOnce(new Error("Import step unavailable"));
  expect((await probeWelcomeImport(context, spec)).state).toBe("inconclusive");
  expect(click).toHaveBeenCalledTimes(4);
  expect(option.click).not.toHaveBeenCalled();
  expect(page.close).toHaveBeenCalledTimes(4);
  expect(page.locator.mock.calls.flat().join(" ")).not.toMatch(/New heading|Earlier heading/);
});

test("an unavailable promo counts as absent only when the flag and exact error agree", async () => {
  const rejected = "net::ERR_INVALID_URL at chrome://email-aliases.promo/";
  for (const [choice, error, state] of [
    ["Default (Disabled)", rejected, "absent"], ["Disabled", rejected, "absent"],
    ["Enabled", rejected, "inconclusive"], ["Disabled", "Navigation timeout", "inconclusive"],
  ]) {
    const page = {
      setDefaultTimeout: vi.fn(), close: vi.fn().mockResolvedValue(),
      goto: vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error(error)),
      locator: () => ({ waitFor: vi.fn(), inputValue: () => choice }),
    };
    expect((await probeAliasPromo({ newPage: () => page })).state).toBe(state);
    expect(page.close).toHaveBeenCalledOnce();
  }
});
