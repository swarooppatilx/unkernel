// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The release mirror Worker (worker.js) against a stand-in for GitHub:
//   node --test mirror/worker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const env = { ALLOWED_REPOS: "me/fork, other/repo", ALLOWED_ORIGINS: "https://page.example, http://localhost:8080" };
const ASSET = "https://mirror.example/github/me/fork/releases/download/v1.0.0-261128-abc/arch.erofs";
const ORIGIN = { origin: "https://page.example" };

/** Run the Worker with github.com answering `answer(url, init)`; returns the response and what it asked. */
async function run(url, init = {}, answer = () => new Response("x", { status: 200 })) {
	const asked = [];
	const real = globalThis.fetch;
	globalThis.fetch = async (u, i) => { asked.push({ url: String(u), init: i }); return answer(String(u), i); };
	try {
		return { res: await worker.fetch(new Request(url, init), env), asked };
	} finally {
		globalThis.fetch = real;
	}
}

test("a page that is not listed gets 403, and nothing is asked of GitHub", async () => {
	const { res, asked } = await run(ASSET, { headers: { origin: "https://evil.example" } });
	assert.equal(res.status, 403);
	assert.equal(asked.length, 0);
});

test("a request without an Origin is served (only a browser sends one)", async () => {
	const { res } = await run(ASSET);
	assert.equal(res.status, 200);
});

test("a repository that is not listed gets 403", async () => {
	const { res, asked } = await run("https://mirror.example/github/someone/else/releases/download/v1/x.erofs", { headers: ORIGIN });
	assert.equal(res.status, 403);
	assert.equal(asked.length, 0);
});

test("paths that are not the release layout, or try to leave it, get 404", async () => {
	for (const p of ["/", "/github/me/fork/releases/download/v1", "/github/me/fork/releases/download/v1/a/b", "/github/me/fork/archive/v1/x", "/github/me/fork/releases/download/..%2Fx/f", "/github/me/fork/releases/download/v1/%2e%2e"]) {
		const { res, asked } = await run(`https://mirror.example${p}`, { headers: ORIGIN });
		assert.equal(res.status, 404, p);
		assert.equal(asked.length, 0, p);
	}
});

test("the preflight allows Range and the validators for a listed page", async () => {
	const { res } = await run(ASSET, { method: "OPTIONS", headers: ORIGIN });
	assert.equal(res.status, 204);
	assert.equal(res.headers.get("access-control-allow-origin"), "https://page.example");
	assert.match(res.headers.get("access-control-allow-headers"), /Range.*If-Range.*If-None-Match/);
});

test("a ranged GET passes Range and the validators on, and comes back readable", async () => {
	const answer = () => new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/100", etag: '"e1"', "content-type": "application/octet-stream", "set-cookie": "a=b" } });
	const { res, asked } = await run(ASSET, { headers: { ...ORIGIN, range: "bytes=0-2", "if-range": '"e1"' } }, answer);
	assert.equal(asked[0].url, "https://github.com/me/fork/releases/download/v1.0.0-261128-abc/arch.erofs");
	assert.equal(asked[0].init.headers.get("range"), "bytes=0-2");
	assert.equal(asked[0].init.headers.get("if-range"), '"e1"');
	assert.equal(res.status, 206);
	assert.equal(res.headers.get("content-range"), "bytes 0-2/100");
	assert.equal(res.headers.get("etag"), '"e1"');
	assert.equal(res.headers.get("access-control-allow-origin"), "https://page.example");
	assert.match(res.headers.get("access-control-expose-headers"), /Content-Range.*ETag/);
	assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
	assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, immutable");
	assert.equal(res.headers.get("set-cookie"), null);
	assert.equal(await res.text(), "abc");
});

test("a missing asset is 404, and is not cached", async () => {
	const { res } = await run(ASSET, { headers: ORIGIN }, () => new Response("Not Found", { status: 404 }));
	assert.equal(res.status, 404);
	assert.equal(res.headers.get("cache-control"), "no-store");
});

test("only GET, HEAD and OPTIONS", async () => {
	const { res } = await run(ASSET, { method: "POST", headers: ORIGIN });
	assert.equal(res.status, 405);
});
