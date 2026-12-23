import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

function retryDelay(header, now) {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  return Math.max(0, Date.parse(header) - now) || 0;
}

// Only transport is retried. Blob verification, checksum validation and
// test execution stay outside this loop. Throttle the whole worker pool.
export function releaseReader({ request = fetch, wait = pause, now = Date.now, cache } = {}) {
  let blocked = 0;
  let next = 0;
  async function acquire() {
    for (;;) {
      const time = now();
      const delay = Math.max(next, blocked) - time;
      if (delay > 120000) throw new Error("Release server requested a longer cooldown.");
      if (delay <= 0) {
        next = time + 125;
        return;
      }
      await wait(delay);
    }
  }
  return async (url, limit = 4_000_000) => {
    if (new URL(url).origin !== "https://raw.githubusercontent.com") throw new Error("Invalid input host.");
    // Cache keys include repository and revision. This directory is specific
    // to one job and never mounted in any of the test environments.
    const path = cache && join(cache, createHash("sha256").update(url).digest("hex"));
    if (path) {
      try {
        const bytes = await readFile(path);
        if (!bytes.length || bytes.length > limit) throw new Error("Unexpected cached file size.");
        return bytes;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      await acquire();
      let response;
      try {
        response = await request(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(18000) });
      } catch (error) {
        if (attempt === 3) throw error;
        await wait(1000 * (attempt + 1));
        continue;
      }
      if (response.status !== 200 || response.redirected || !response.body) {
        await response.body?.cancel();
        const { status } = response;
        if (status === 429 || status === 503) {
          const delay = Math.max(15000 * 2 ** attempt, retryDelay(response.headers.get("retry-after"), now()));
          blocked = Math.max(blocked, now() + delay);
          console.warn("Pausing release downloads after HTTP", status, "for", delay, "ms");
        }
        if (attempt === 3 || (status !== 429 && (status < 500 || status > 599))) {
          throw new Error("Public file unavailable, HTTP " + status);
        }
        if (status !== 429 && status !== 503) await wait(1000 * (attempt + 1));
        continue;
      }
      if (Number(response.headers.get("content-length")) > limit) {
        await response.body.cancel();
        throw new Error("Release file too large.");
      }
      const parts = [];
      let length = 0;
      for await (const part of response.body) {
        length += part.length;
        if (length > limit) throw new Error("Release file too large.");
        parts.push(part);
      }
      if (!length) throw new Error("Empty release file.");
      const bytes = Buffer.concat(parts);
      if (path) {
        await mkdir(cache, { recursive: true, mode: 0o700 });
        await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      }
      return bytes;
    }
    throw new Error("Release download exhausted.");
  };
}

export const download = releaseReader({
  cache: process.env.RUNNER_ENVIRONMENT === "github-hosted" && process.env.RUNNER_TEMP
    ? join(process.env.RUNNER_TEMP, "tracker-release-inputs") : null,
});
