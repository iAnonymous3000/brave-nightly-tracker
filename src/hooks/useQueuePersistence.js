import { useCallback, useEffect, useRef } from "react";
import {
  dismissScanWarning, loadQueueState, patchAnnotations, patchForAnnotation, saveScan, watchQueue,
} from "../lib/queue-state.js";
import { STORAGE_KEYS } from "../lib/tracker-core.js";

function annotations(queue) {
  return Object.fromEntries(["seen", "starred", "reviewed", "overrides"].map((key) => [STORAGE_KEYS[key], queue[key]]));
}

export default function useQueuePersistence({ init, sample, settingsRef, renderScan, renderAnnotations, pushWarnings }) {
  const current = useRef(null);
  const before = useRef({});
  const pending = useRef(Promise.resolve());
  const generation = useRef(0);

  const hydrate = useCallback((queue) => {
    generation.current++;
    current.current = queue;
    before.current = annotations(queue);
    renderScan(queue);
    renderAnnotations(queue);
  }, [renderScan, renderAnnotations]);

  const refresh = useCallback(async (part) => {
    const sequence = ++generation.current;
    const mode = settingsRef.current.useFixtures;
    let latest;
    let writes;
    do {
      writes = pending.current;
      await writes;
      latest = await loadQueueState(mode);
    } while (writes !== pending.current && sequence === generation.current);
    if (sequence !== generation.current || mode !== settingsRef.current.useFixtures) return;
    if (latest.unavailable) {
      pushWarnings("Your saved queue couldn’t be read. Reload before editing.");
      return;
    }
    if (latest.revision > current.current.revision
      || (part !== "annotations" && latest.revision === current.current.revision)) {
      current.current = latest;
      renderScan(latest);
    }
    before.current = annotations(latest);
    renderAnnotations(latest);
  }, [settingsRef, renderScan, renderAnnotations, pushWarnings]);

  useEffect(() => {
    if (init) return watchQueue(sample, refresh);
  }, [init, sample, refresh]);

  const persistJson = useCallback((key, value, failureMessage) => {
    const mode = settingsRef.current.useFixtures;
    const patch = patchForAnnotation(key, before.current[key], value);
    before.current[key] = value;
    // Serialize local writes without replacing annotations from another tab.
    const save = pending.current.then(() => patchAnnotations(mode, patch));
    pending.current = save;
    void save.then((result) => {
      if (!result.ok && mode === settingsRef.current.useFixtures) {
        pushWarnings(failureMessage + " The change was not saved.");
        void refresh("annotations");
      }
    });
    return save;
  }, [settingsRef, pushWarnings, refresh]);

  const commit = useCallback(async (plan) => {
    if (current.current.unavailable) throw new Error("Saved queue unavailable. Reload before retrying.");
    const result = await saveScan(settingsRef.current.useFixtures, plan);
    if (!result.ok) {
      if (result.conflict) await refresh("scan");
      throw new Error(result.error || "Could not save this scan. Your previous queue is intact.");
    }
    const saved = { ...plan, revision: result.revision, lastFetch: new Date(plan.lastFetch) };
    current.current = saved;
    renderScan(saved);
  }, [settingsRef, refresh, renderScan]);

  const dismiss = useCallback(async (message) => {
    const mode = settingsRef.current.useFixtures;
    const result = await dismissScanWarning(mode, message);
    if (mode !== settingsRef.current.useFixtures) return;
    if (!result.ok) pushWarnings("That warning could not be dismissed.");
    else current.current.warnings = current.current.warnings.filter((w) => w !== message);
  }, [settingsRef, pushWarnings]);

  return { current, hydrate, commit, refresh, dismiss, persistJson };
}
