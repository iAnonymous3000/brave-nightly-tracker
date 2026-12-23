import { allTestPaths } from "./test-scope.js";

const schema = /^components\/brave_ads\/core\/test\/data\/database\/migration\/database_schema_(64|65|66)\.sqlite$/;
const resource = /^(?:android\/.+\/translations\/[^/]+\.xtb|ios\/.+\/[^/]+\.lproj\/[^/]+\.strings)$/;
const safe = (path) => typeof path === "string" && path.length <= 300
  && path.split("/").every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(part));

export function dataPaths(pr) {
  const paths = (Array.isArray(pr.file_paths) ? pr.file_paths : []).filter(safe);
  const databases = paths.filter((path) => schema.test(path));
  if (databases.length) return databases;
  const strings = paths.filter((path) => resource.test(path));
  // Prefer distinct resources and a spread of different writing systems.
  const preferred = strings.filter((p) => /_(?:af|ar|fr|ja)\.xtb$|\/(?:de|ja)\.lproj\/|\/(?:ar|fr|zh)\.lproj\/BraveShared\.strings$/.test(p));
  const singletons = strings.filter((p) => /\/(?:BraveWidgets|BrowserIntents)\.strings$/.test(p));
  return [...new Set([...singletons, ...preferred, ...strings])].slice(0, 4);
}

// Sample only the PR's own file list. Later source edits and missing files
// remain explicit. An identical blob does not establish runtime behavior.
export function sourceSample(pr) {
  const data = dataPaths(pr);
  const tests = new Set(allTestPaths(pr));
  const paths = [...new Set(Array.isArray(pr.file_paths) ? pr.file_paths : [])]
    .filter((path) => safe(path) && !tests.has(path) && !resource.test(path) && !schema.test(path));
  const implementation = paths.filter((path) => /\.(?:cc|mm|java|kt|swift|rs|[jt]sx?)$/.test(path));
  return [...new Set([...data, ...implementation, ...paths])].slice(0, Math.max(2, data.length));
}

const oid = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
export function sourceStatus(mergeBlob, tagBlob) {
  if (!oid(mergeBlob) || !oid(tagBlob)) return "unknown";
  return mergeBlob === tagBlob ? "same" : "edited";
}

export function validSamples(pr, { sources, dataChecks }) {
  const expected = sourceSample(pr);
  const data = dataPaths(pr);
  return Array.isArray(sources) && sources.length === expected.length && sources.every((s, i) =>
    s?.path === expected[i] && [s.mergeBlob, s.tagBlob].every((v) => v === null || oid(v))
    && s.status === sourceStatus(s.mergeBlob, s.tagBlob))
    && Array.isArray(dataChecks) && dataChecks.length === data.length && dataChecks.every((c, i) =>
      c?.path === data[i] && ((c.status === "unavailable" && c.entries === null)
        || (c.status === "passed" && sources[i].status === "same"
          && (schema.test(c.path) ? c.entries === null
            : Number.isInteger(c.entries) && c.entries > 0 && c.entries <= 50000))));
}

const fixtureDetail = {
  64: "Campaign URL mappings and new defaults matched the previous sample.",
  65: "The regenerated queue sample had no conversion with a nonempty reward token and included a non-conversion control.",
  66: "All sampled events were retained with both new order flags initially zero.",
};
export function releaseDataDescription(checks) {
  if (!checks?.length || checks.some((c) => c.status !== "passed")) return null;
  if (schema.test(checks[0].path)) {
    return checks.map((c) => fixtureDetail[schema.exec(c.path)[1]]).join(" ")
      + " This compares pinned database fixtures. The migration itself did not run.";
  }
  const total = checks.reduce((n, c) => n + c.entries, 0);
  return `Checked structure and unique keys for ${total} entries in ${checks.length} sampled translation file${checks.length === 1 ? "" : "s"}. Translation quality and rendering remain untested.`;
}
