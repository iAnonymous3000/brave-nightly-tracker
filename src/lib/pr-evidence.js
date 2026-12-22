// Compare the calendar fields after parsing: Date alone accepts rollovers
// such as February 30 and ambiguous local dates.
export function isTimestampString(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return false;
  const expected = match[1] + "." + (match[2] || "").padEnd(3, "0") + "Z";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === expected;
}

export function matchesPullRequest(owner, repo, number, url, apiUrl) {
  if (!Number.isSafeInteger(number) || number <= 0 || typeof url !== "string") return false;
  const slug = (owner + "/" + repo).toLowerCase();
  return url.toLowerCase() === "https://github.com/" + slug + "/pull/" + number
    && (apiUrl == null || (typeof apiUrl === "string"
      && apiUrl.toLowerCase() === "https://api.github.com/repos/" + slug + "/pulls/" + number));
}

export function validRevision(baseBranch, mergeCommit) {
  return (baseBranch == null || (typeof baseBranch === "string" && Boolean(baseBranch.trim())))
    && (mergeCommit == null || (typeof mergeCommit === "string" && /^[a-f0-9]{40}$/i.test(mergeCommit)));
}
