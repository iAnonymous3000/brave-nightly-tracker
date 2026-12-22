import { probeLeoLayout, probeLeoFiles, probeLeoTriggers, probeWorkspaces } from "../../scripts/probes/leo.mjs";

// Reduced examples of the native tree shown by chrome://accessibility.
// The invisible toolbar copy can coexist with a visible tab strip button.
const tree = [
  "id=168 window class_name=BraveBrowserRootView name=Accessibility Internals",
  "++++id=673 button INVISIBLE class_name=ToolbarButton name=Spaces offset_container_id=4 (0, 0)-(0, 0) action=press",
  "++id=87 pane class_name=BraveHorizontalTabStripRegionView offset_container_id=1 (86, 0)-(1194, 40)",
  "++++id=96 button FOCUSABLE class_name=BraveNewTabButton name=New Tab offset_container_id=87 (499, 0)-(28, 40) action=press",
].join("\n");
const spaces = "++++id=102 button FOCUSABLE class_name=WorkspacesTabStripButton name=Spaces offset_container_id=87 (0, 1)-(40, 38) action=press";

async function checkWorkspace(value, choice, inspect = () => {}) {
  const refresh = vi.fn();
  const old = { dispose: vi.fn(), isConnected: false };
  const page = {
    setDefaultTimeout: vi.fn(), goto: vi.fn(), close: vi.fn().mockResolvedValue(),
    waitForTimeout: vi.fn(), waitForFunction: (check, node) => expect(check(node)).toBe(true),
    locator: () => ({
      inputValue: () => choice, isChecked: () => true, click: refresh, elementHandle: () => old,
      innerText: () => typeof value === "function" ? value() : value,
    }),
  };
  const result = await probeWorkspaces({ newPage: async () => page });
  expect(page.close).toHaveBeenCalledOnce();
  inspect(result.detail, refresh.mock.calls.length);
  expect(old.dispose).toHaveBeenCalledTimes(refresh.mock.calls.length - 1);
  return result.state;
}

test("a root-only Linux tree triggers bounded refresh, never a negative observation", async () => {
  const root = tree.split("\n")[0];
  const later = vi.fn().mockReturnValueOnce(root).mockReturnValue(tree + "\n" + spaces);
  expect(await checkWorkspace(later, "Enabled", (_, n) => expect(n).toBe(2))).toBe("present");
  expect(await checkWorkspace(root, "Disabled", (_, n) => expect(n).toBe(4))).toBe("inconclusive");
});

test("workspaces requires an actionable native button in the horizontal strip", async () => {
  expect(await checkWorkspace(tree + "\n" + spaces, "Enabled")).toBe("present");
  for (const malformed of [
    spaces.replace("FOCUSABLE", "INVISIBLE"), spaces.replace("87", "4"),
    spaces.replace("40, 38", "0, 0"), spaces.replace("action=press", ""),
    spaces.replace("WorkspacesTabStripButton", "UnknownButton"),
  ]) {
    expect(await checkWorkspace(tree + "\n" + malformed, "Enabled")).toBe("inconclusive");
  }
});

test("native strip hierarchy works with another window frame and no offset metadata", async () => {
  const native = (tree + "\n" + spaces).replace("BraveBrowserRootView", "LinuxWindow")
    .replaceAll("offset_container_id=87 ", "").replaceAll("button FOCUSABLE", "button ENABLED FOCUSABLE");
  expect(await checkWorkspace(native, "Enabled")).toBe("present");
  expect(await checkWorkspace(native.replace("++++id=102", "++id=102"), "Enabled")).toBe("inconclusive");
});

test("unconfirmed workspace logs never echo arbitrary tree values", async () => {
  const native = tree.replace("Accessibility Internals", "PRIVATE https://example.invalid") + "\n" + spaces.replace("Spaces", "PRIVATE");
  expect(await checkWorkspace(native, "Enabled", (detail) => {
    expect(detail).not.toMatch(/PRIVATE|example|https/);
    expect(detail).toContain("WorkspacesTabStripButton#102/87");
    expect(detail.length).toBeLessThan(700);
  })).toBe("inconclusive");
});

test("workspaces absence requires a disabled flag and a working reference button", async () => {
  expect(await checkWorkspace(tree, "Default (Disabled)")).toBe("absent");
  expect(await checkWorkspace(tree, "Disabled")).toBe("absent");
  expect(await checkWorkspace(tree, "Enabled")).toBe("inconclusive");
  expect(await checkWorkspace(tree.replace("BraveNewTabButton", "Other"), "Disabled")).toBe("inconclusive");
  expect(await checkWorkspace("", "Disabled")).toBe("inconclusive");
});

test.each([probeLeoLayout, probeLeoFiles, probeLeoTriggers])(
  "a missing composer is inconclusive and %s closes every tab it created", async (probe) => {
    const page = {
      setDefaultTimeout: vi.fn(), route: vi.fn(), goto: vi.fn(), close: vi.fn().mockResolvedValue(),
      getByTestId: () => ({ getByTestId: () => ({ waitFor: vi.fn().mockRejectedValue(new Error("missing")) }) }),
    };
    const result = await probe({ newPage: async () => page });
    expect(result.state).toBe("inconclusive");
    expect(page.close).toHaveBeenCalledTimes(probe === probeLeoTriggers ? 2 : 1);
  },
);

test("CSV acceptance needs an independent binary rejection and a retained good file", async () => {
  const good = { waitFor: vi.fn(), isVisible: () => true };
  const bad = { isVisible: vi.fn().mockReturnValue(false) };
  const error = { waitFor: vi.fn(), isVisible: () => false };
  const input = { waitFor: vi.fn(), isEditable: () => true, innerText: () => "", evaluate: vi.fn() };
  const page = {
    setDefaultTimeout: vi.fn(), goto: vi.fn(), close: vi.fn().mockResolvedValue(), url: () => "chrome://leo-ai/",
    getByTestId: () => ({ getByTestId: () => input }),
    getByText: (name) => ({ "sample.csv": good, "binary.csv": bad })[name] || error,
  };
  const context = { newPage: async () => page };
  expect((await probeLeoFiles(context)).state).toBe("present");
  expect(input.evaluate.mock.calls.map(([, file]) => file.content)).toEqual(["a,b\n1,2", "a,\0b"]);
  bad.isVisible.mockReturnValueOnce(true);
  expect((await probeLeoFiles(context)).state).toBe("inconclusive");
  error.waitFor.mockRejectedValueOnce(new Error("missing error"));
  expect((await probeLeoFiles(context)).state).toBe("inconclusive");
});
