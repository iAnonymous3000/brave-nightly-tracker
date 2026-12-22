// The upstream test files themselves mock these two browser entry points.
export const LeoWorkspaceHandler = { getRemote: () => { throw new Error("Expected a mock remote"); } };
export function getPageHandler() { throw new Error("Expected a mock page handler"); }
