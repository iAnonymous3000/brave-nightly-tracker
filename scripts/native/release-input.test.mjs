import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releaseReader } from "./release-input.mjs";

const url = "https://raw.githubusercontent.com/brave/brave-core/" + "a".repeat(40) + "/file.cc";

function rig(request, cache) {
  let clock = 0;
  const starts = [];
  const read = releaseReader({
    request: (...args) => { starts.push(clock); return request(...args); },
    wait: async (ms) => { clock += ms; }, now: () => clock, cache,
  });
  return { read, starts };
}

test("rate limiting defers unrelated workers and honors the server's minimum", async () => {
  let count = 0;
  const { read, starts } = rig(() => ++count === 1
    ? new Response(null, { status: 429, headers: { "Retry-After": "33" } }) : new Response("ok"));
  await read(url);
  await Promise.all([read(url + "2"), read(url + "3")]);
  assert.deepEqual(starts.slice(0, 2), [0, 33000]);
  assert.equal(starts.length, 4);
  assert(starts.slice(2).every((time) => time >= 33125));
});

test("bounded attempts never reinterpret missing, oversized or redirected inputs", async () => {
  const { read, starts } = rig(() => new Response(null, { status: 503 }));
  await assert.rejects(read(url), /503/);
  assert.equal(starts.length, 4);
  for (const response of [new Response(null, { status: 404 }), new Response("large"), Response.redirect("https://example.invalid")]) {
    const fixture = rig(() => response);
    await assert.rejects(fixture.read(url, 3));
    assert.equal(fixture.starts.length, 1);
  }
  await assert.rejects(read("https://example.invalid/test"), /host/);
});

test("a job-local cached file cannot satisfy a different release or a stricter size limit", async (t) => {
  const cache = await mkdtemp(join(tmpdir(), "release-cache-"));
  t.after(() => rm(cache, { recursive: true, force: true }));
  let calls = 0;
  const request = () => new Response("file-" + ++calls);
  const get = () => rig(request, cache).read;
  assert.equal(String(await get()(url)), "file-1");
  assert.equal(String(await get()(url)), "file-1");
  await assert.rejects(get()(url, 2), /size/);
  assert.equal(String(await get()(url.replace("a".repeat(40), "b".repeat(40)))), "file-2");
});

test("a long cooldown stops other workers without another request", async () => {
  const { read, starts } = rig(() => new Response(null, { status: 429, headers: { "Retry-After": "180" } }));
  await assert.rejects(read(url), /longer cooldown/);
  await assert.rejects(read(url + "2"), /longer cooldown/);
  assert.equal(starts.length, 1);
});
