// One transaction boundary per queue. Keep triage separate from the large
// scan so a star click never serializes the PR cache. Both keys are seeded
// together, under the same lock, when migrating an existing browser profile.
const DATABASE = "brave-nightly-queue";
const STORE = "queue";
const mode = (sample) => sample ? "sample" : "live";
const marker = (sample) => `brave-nightly-v4:${mode(sample)}:migrated`;

function migrated(sample) {
  // A disabled IndexedDB must not silently bring a stale legacy queue back.
  return window.localStorage?.getItem(marker(sample)) === "1";
}

export function hasQueueDatabase(sample) {
  if (typeof window === "undefined") return false;
  if (window.indexedDB) return true;
  if (migrated(sample)) throw new Error("The saved queue needs access to IndexedDB.");
  return false;
}

function openQueueDatabase() {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close other tracker tabs and retry opening the queue."));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

// Reducers must be synchronous. No external promises are awaited between
// reading and writing, and success is reported only on transaction commit.
async function transact(sample, fields, update) {
  const db = await openQueueDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, update ? "readwrite" : "readonly");
      const store = tx.objectStore(STORE);
      const key = (field) => `${mode(sample)}:${field}`;
      const values = {};
      let result, failure;
      tx.onabort = () => reject(failure || tx.error || new Error("Saving the queue was interrupted."));
      tx.oncomplete = () => resolve(result);
      for (const field of fields) {
        const request = store.get(key(field));
        request.onsuccess = () => {
          values[field] = request.result;
          if (Object.keys(values).length !== fields.length) return;
          try {
            result = update ? update(values) : values;
            if (update && result) {
              for (const [name, value] of Object.entries(result)) store.put(value, key(name));
            }
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      }
    });
  } finally {
    db.close();
  }
}

function markMigrated(sample) {
  try {
    window.localStorage.setItem(marker(sample), "1");
  } catch {
    // A full localStorage quota is one reason to use IndexedDB. The actual
    // database remains the first source of truth on subsequent reads.
  }
}

export async function readQueue(sample, readLegacy) {
  const fields = ["scan", "annotations"];
  let existing = await transact(sample, fields);
  if (existing.scan && existing.annotations) return existing;
  if (migrated(sample)) {
    // A second tab may have finished migration between the read and the
    // marker check. Confirm under a new transaction before reporting loss.
    existing = await transact(sample, fields);
    if (existing.scan && existing.annotations) return existing;
    throw new Error("Saved queue data is incomplete. The previous copy has been preserved.");
  }
  if (existing.scan || existing.annotations) {
    throw new Error("Saved queue data is incomplete. The previous copy has been preserved.");
  }
  const initial = await readLegacy();
  if (!initial.migrate) return initial;
  // Another tab may have written while reading the legacy fields. Its
  // committed copy always wins. Never overwrite or remove legacy data.
  const current = await transact(sample, fields, ({ scan, annotations }) => {
    if (scan && annotations) return null;
    if (scan || annotations) throw new Error("Incomplete saved queue.");
    return { scan: initial.scan, annotations: initial.annotations };
  });
  markMigrated(sample);
  return current || transact(sample, fields);
}

export async function updateQueue(sample, part, reduce, readLegacy) {
  const commit = () => transact(sample, [part], (values) => {
    if (!values[part]) return null;
    return { [part]: reduce(values[part]) };
  });
  const result = await commit();
  if (result) return result[part];

  // First write in a new profile. Recheck both keys under the write lock.
  const initial = await readLegacy();
  const created = await transact(sample, ["scan", "annotations"], (values) => {
    if (!values.scan && !values.annotations && !migrated(sample)) {
      values = { scan: initial.scan, annotations: initial.annotations };
    }
    if (!values.scan || !values.annotations) throw new Error("Incomplete saved queue.");
    return { ...values, [part]: reduce(values[part]) };
  });
  markMigrated(sample);
  return created[part];
}

// Send invalidations only, never queue data. If private browsing prevents
// either transport, a committed write is still successful.
const source = Math.random().toString(36);
const channelName = (sample) => `${DATABASE}:${mode(sample)}`;
export function notifyQueue(sample, part) {
  try {
    if (window.BroadcastChannel) {
      const channel = new window.BroadcastChannel(channelName(sample));
      channel.postMessage({ source, part });
      channel.close();
    } else {
      window.localStorage.setItem(channelName(sample), String(Date.now()));
    }
  } catch {
    // The save succeeded even if this browser disallows cross-tab messages.
  }
}

export function watchQueue(sample, onChange) {
  try {
    if (window.BroadcastChannel) {
      const channel = new window.BroadcastChannel(channelName(sample));
      channel.onmessage = ({ data }) => {
        if (data?.source !== source) onChange(data?.part);
      };
      return () => channel.close();
    }
    const listener = (event) => {
      if (event.key === channelName(sample)) onChange();
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  } catch {
    return () => {};
  }
}
