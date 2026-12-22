import { useEffect } from "react";

// Replace the mock context's large dependency tree with an unfiltered
// event bus. Only the real useIsDragging hook decides which frame matches.
const listeners = new Set();
const api = {
  useDragStart(listener) {
    useEffect(() => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }, [listener]);
  },
  async emitEvent(name, args) {
    if (name !== "dragStart") throw new Error("Unexpected event");
    for (const listener of listeners) listener(...args);
  },
};

export function useAIChat() { return { api }; }
export function clearAllDataForTesting() { listeners.clear(); }
export function MockContext({ children }) { return children; }
