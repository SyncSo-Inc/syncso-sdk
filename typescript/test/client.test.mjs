import { test } from "node:test";
import assert from "node:assert/strict";
import SyncSo, { SyncSoError } from "../dist/index.js";

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function fakeFetch(answers) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { f, calls };
}

test("sends the key, the body and the base URL", async () => {
  const { f, calls } = fakeFetch([json(200, { experiences: [], meta: { credits_charged: 1 }, request_id: "r" })]);
  const s = new SyncSo({ apiKey: "k", fetch: f });
  await s.search({ query: "jazz", location: { city: "New York" }, detail: "full" });
  assert.equal(calls[0].url, "https://api.syncso.com/v1/search");
  assert.equal(calls[0].init.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(calls[0].init.body), { query: "jazz", location: { city: "New York" }, detail: "full" });
});

test("waits Retry-After and retries a rate limit", async () => {
  const { f, calls } = fakeFetch([
    json(429, { error: { code: "rate_limited", message: "slow down", request_id: "a" }, retry_after_s: 0.01 }),
    json(200, { ok: true }),
  ]);
  const r = await new SyncSo({ apiKey: "k", fetch: f }).usage();
  assert.equal(calls.length, 2);
  assert.deepEqual(r, { ok: true });
});

test("never retries a quota or a bad request, and reports the envelope", async () => {
  for (const [status, code] of [[429, "quota_exceeded"], [422, "invalid_request"], [402, "insufficient_credits"]]) {
    const { f, calls } = fakeFetch([json(status, { error: { code, message: "no", request_id: "req_1" } })]);
    await assert.rejects(new SyncSo({ apiKey: "k", fetch: f }).usage(), (e) => {
      assert.ok(e instanceof SyncSoError);
      assert.equal(e.status, status);
      assert.equal(e.code, code);
      assert.equal(e.requestId, "req_1");
      return true;
    });
    assert.equal(calls.length, 1);
  }
});

test("retries a dropped connection, then gives up with a connection error", async () => {
  const { f, calls } = fakeFetch([new TypeError("fetch failed"), new TypeError("fetch failed")]);
  await assert.rejects(new SyncSo({ apiKey: "k", fetch: f, maxRetries: 1 }).usage(), { name: "SyncSoConnectionError" });
  assert.equal(calls.length, 2);
});

test("parses the intelligence stream, including events split across chunks", async () => {
  const text =
    'event: meta\ndata: {"request_id":"r"}\n\n' +
    'event: understood\ndata: {"text":"about 900 things on"}\n\n' +
    'event: result\ndata: {"rank":1,"item":{"id":"a","title":"A"}}\n\n' +
    'event: done\ndata: {"request_id":"r","meta":{"credits_charged":2}}\n\n';
  const enc = new TextEncoder();
  const body = new ReadableStream({
    start(c) {
      for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7)));
      c.close();
    },
  });
  const { f } = fakeFetch([new Response(body, { status: 200 })]);
  const events = [];
  for await (const ev of new SyncSo({ apiKey: "k", fetch: f }).intelligenceStream({ message: "x" })) events.push(ev);
  assert.deepEqual(events.map((e) => e.event), ["meta", "understood", "result", "done"]);
  assert.equal(events[2].data.item.title, "A");
});

test("an error event mid-stream is thrown", async () => {
  const body = 'event: meta\ndata: {"request_id":"r"}\n\nevent: error\ndata: {"error":{"code":"internal","message":"boom","request_id":"r"}}\n\n';
  const { f } = fakeFetch([new Response(body, { status: 200 })]);
  await assert.rejects(async () => {
    for await (const _ of new SyncSo({ apiKey: "k", fetch: f }).intelligenceStream({ message: "x" }));
  }, { name: "SyncSoError", message: "boom" });
});

test("no key is a clear error", () => {
  const saved = process.env.SYNCSO_API_KEY;
  delete process.env.SYNCSO_API_KEY;
  assert.throws(() => new SyncSo(), /SYNCSO_API_KEY/);
  if (saved) process.env.SYNCSO_API_KEY = saved;
});
