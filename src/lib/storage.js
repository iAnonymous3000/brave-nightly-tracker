function hasAppStorage() {
  return typeof window !== "undefined" && window.storage && typeof window.storage.get === "function";
}

function hasLocalStorage() {
  return typeof window !== "undefined" && window.localStorage;
}

const STORAGE_WARNING_BYTES = 4_000_000;

export async function storageGetJSON(key, fallback = null, { onError } = {}) {
  try {
    if (hasAppStorage()) {
      const record = await window.storage.get(key);
      return record ? JSON.parse(record.value) : fallback;
    }

    if (hasLocalStorage()) {
      const raw = window.localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    }

    return fallback;
  } catch (error) {
    onError?.({
      key,
      error: error instanceof Error ? error : new Error("Storage read failed."),
    });
    return fallback;
  }
}

export async function storageSetJSON(key, value) {
  let serialized = "";
  try {
    serialized = JSON.stringify(value);
    if (serialized.length > STORAGE_WARNING_BYTES) {
      console.warn(`Storage key "${key}" is ${(serialized.length / 1_000_000).toFixed(1)}MB and may approach backend limits.`);
    }

    if (hasAppStorage()) {
      await window.storage.set(key, serialized);
      return { ok: true, bytes: serialized.length };
    }

    if (hasLocalStorage()) {
      window.localStorage.setItem(key, serialized);
      return { ok: true, bytes: serialized.length };
    }

    return { ok: false, bytes: serialized.length, error: "No storage backend available." };
  } catch (error) {
    return {
      ok: false,
      bytes: serialized.length,
      error: error instanceof Error ? error.message : "Storage write failed.",
    };
  }
}

export async function storageRemove(key) {
  try {
    if (hasAppStorage()) {
      if (typeof window.storage.delete !== "function") {
        return { ok: false, error: "The active app storage backend does not support deletion." };
      }
      await window.storage.delete(key);
      return { ok: true };
    }

    if (hasLocalStorage()) {
      window.localStorage.removeItem(key);
      return { ok: true };
    }

    return { ok: false, error: "No storage backend available." };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Storage delete failed.",
    };
  }
}
