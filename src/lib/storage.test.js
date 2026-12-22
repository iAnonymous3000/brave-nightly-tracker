import { storageGetJSON, storageRemove, storageSetJSON } from "./storage.js";

describe("storage helpers", () => {
  beforeEach(() => {
    const store = new Map();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: vi.fn((key) => (store.has(key) ? store.get(key) : null)),
        setItem: vi.fn((key, value) => { store.set(key, String(value)); }),
        removeItem: vi.fn((key) => { store.delete(key); }),
        clear: vi.fn(() => { store.clear(); }),
      },
    });
  });

  afterEach(() => {
    delete window.storage;
    window.localStorage.clear();
  });

  test("storageGetJSON reads from app storage when available", async () => {
    window.storage = {
      get: vi.fn().mockResolvedValue({ value: JSON.stringify({ ok: true }) }),
    };

    await expect(storageGetJSON("key", null)).resolves.toEqual({ ok: true });
  });

  test("storageGetJSON falls back to localStorage", async () => {
    window.localStorage.setItem("key", JSON.stringify({ fallback: true }));
    await expect(storageGetJSON("key", null)).resolves.toEqual({ fallback: true });
  });

  test("storageSetJSON reports success and writes to localStorage", async () => {
    const result = await storageSetJSON("key", { saved: true });
    expect(result.ok).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("key"))).toEqual({ saved: true });
  });

  test("storageGetJSON reports corrupt JSON while preserving fallback compatibility", async () => {
    window.localStorage.setItem("key", "{not valid json");
    const onError = vi.fn();
    await expect(storageGetJSON("key", { fallback: true }, { onError }))
      .resolves.toEqual({ fallback: true });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      key: "key",
      error: expect.any(SyntaxError),
    }));
    expect(window.localStorage.getItem("key")).toBe("{not valid json");
  });

  test("storageSetJSON reports failure when the backend throws, e.g. quota exceeded", async () => {
    window.localStorage.setItem.mockImplementation(() => {
      throw new Error("QuotaExceededError: the quota has been exceeded");
    });

    const result = await storageSetJSON("key", { big: true });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Quota");
  });

  test("storageRemove does not claim deletion from the wrong backend", async () => {
    window.storage = {
      get: vi.fn(),
      set: vi.fn(),
    };
    window.localStorage.setItem("key", JSON.stringify({ saved: true }));

    const result = await storageRemove("key");
    expect(result.ok).toBe(false);
    expect(window.localStorage.getItem("key")).not.toBeNull();
  });
});
