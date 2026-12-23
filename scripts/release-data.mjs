// Public, release-bound data only. The parser is a fixed local program and
// runs without the workflow environment, authentication or a shell.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const maxBytes = 2 * 1024 * 1024;
const versionPath = (n) => "components/brave_ads/core/test/data/database/migration/database_schema_" + n + ".sqlite";
const versions = new Map([64, 65, 66].map((n) => [versionPath(n), n]));
const validSha = (sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha) && !/^0+$/.test(sha);

function resource(path) {
  if (typeof path !== "string" || path.length > 300) return false;
  const parts = path.split("/");
  if (parts.length < 4 || parts.some((name) => !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name))) return false;
  return (parts[0] === "android" && parts.at(-2) === "translations" && path.endsWith(".xtb"))
    || (parts[0] === "ios" && parts.at(-2).endsWith(".lproj") && path.endsWith(".strings"));
}

async function download(tag, path, oid) {
  const res = await fetch("https://raw.githubusercontent.com/brave/brave-core/" + tag + "/" + path,
    { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(10000) });
  if (res.status !== 200 || res.redirected || !res.body || Number(res.headers.get("content-length")) > maxBytes) {
    await res.body?.cancel();
    throw new Error("Release data unavailable");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Release file too large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (oid && createHash("sha1").update("blob " + size + "\0").update(bytes).digest("hex") !== oid) {
    throw new Error("Unexpected release blob");
  }
  return bytes;
}

async function parse(dir, script, args) {
  const { stdout } = await run("python3", ["-I", "-B", join(import.meta.dirname, script), ...args], {
    cwd: dir, timeout: 6000, maxBuffer: 4096, killSignal: "SIGKILL",
    env: { PATH: process.platform === "darwin" ? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" : "/usr/bin:/bin" },
  });
  return JSON.parse(stdout);
}

async function inspect(tag, { path, oid }) {
  const version = versions.get(path);
  const bytes = await download(tag, path, oid);
  const dir = await mkdtemp(join(tmpdir(), "tracker-data-"));
  try {
    if (version) {
      // Both the released fixture and the previous control have reviewed
      // SHA-256 pins enforced in check-schema.py before SQLite gets bytes.
      const previous = versionPath(version - 1);
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), bytes, { flag: "wx" });
      await writeFile(join(dir, previous), await download(tag, previous), { flag: "wx" });
      const result = await parse(dir, "check-schema.py", [dir, String(version)]);
      if (result.schema !== 1 || result.version !== version || result.status !== "passed") {
        throw new Error("Invalid fixture result");
      }
      return null;
    }
    const local = join(dir, path.endsWith(".xtb") ? "sample.xtb" : "sample.strings");
    await writeFile(local, bytes, { flag: "wx" });
    const { entries } = await parse(dir, "resource-check.py", [local]);
    if (!Number.isInteger(entries) || entries < 1 || entries > 50000) throw new Error("Invalid resource count");
    return entries;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function checkReleaseData(tagSha, samples) {
  const results = samples.map((sample) => ({ path: sample?.path, status: "unavailable", entries: null }));
  if (!validSha(tagSha)) return results;
  let next = 0;
  async function worker() {
    while (next < samples.length && next < 64) {
      const index = next++;
      const sample = samples[index];
      if (sample?.status !== "same" || !validSha(sample.oid)
        || (!versions.has(sample.path) && !resource(sample.path))) continue;
      try {
        const entries = await inspect(tagSha, sample);
        results[index] = { path: sample.path, status: "passed", entries };
      } catch {
        // One changed pin or malformed resource cannot void another sample.
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return results;
}
