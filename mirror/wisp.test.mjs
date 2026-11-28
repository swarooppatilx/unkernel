// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The Wisp Worker's session (wisp.js) with a stand-in socket:
//   node --test mirror/wisp.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
	resolve: (spec, ctx, next) => spec === "cloudflare:sockets" ? { url: "data:text/javascript,export const connect = () => { throw new Error('unused') }", shortCircuit: true } : next(spec, ctx),
});
const { session } = await import("./wisp.js");

const frame = (type, id, body = []) => { const f = new Uint8Array(5 + body.length); f[0] = type; new DataView(f.buffer).setUint32(1, id, true); f.set(body, 5); return f; };
const connectFrame = (id, host, port, kind = 1) => { const h = new TextEncoder().encode(host); const b = new Uint8Array(3 + h.length); b[0] = kind; new DataView(b.buffer).setUint16(1, port, true); b.set(h, 3); return frame(1, id, b); };

/** A WebSocket stand-in, and a socket that echoes what is written then ends. */
function rig(dial) {
	const sent = [];
	const ws = Object.assign(new EventTarget(), { send: (f) => sent.push(f) });
	session(ws, dial);
	const deliver = (data) => ws.dispatchEvent(Object.assign(new Event("message"), { data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }));
	const wait = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
	return { sent, deliver, wait, ws };
}
function echoSocket() {
	let push, finish;
	const readable = new ReadableStream({ start(c) { push = (b) => c.enqueue(b); finish = () => c.close(); } });
	const written = [];
	const writable = new WritableStream({ write(b) { written.push(b); push(b); } });
	return { readable, writable, opened: Promise.resolve(), close: async () => finish?.(), written, finish };
}

test("opens with CONTINUE on stream 0", () => {
	const { sent } = rig(() => { throw new Error("no dial"); });
	assert.deepEqual([...sent[0].subarray(0, 5)], [3, 0, 0, 0, 0]);
	assert.equal(new DataView(sent[0].buffer).getUint32(5, true), 128);
});

test("a TCP stream: connect, data out and back, credit returned", async () => {
	const s = echoSocket(); let dialed;
	const r = rig((o) => (dialed = o, s));
	r.deliver(connectFrame(7, "mirror.archlinuxarm.org", 80));
	r.deliver(frame(2, 7, new TextEncoder().encode("GET /")));
	await r.wait();
	assert.deepEqual(dialed, { hostname: "mirror.archlinuxarm.org", port: 80 });
	const data = r.sent.find((f) => f[0] === 2);
	assert.equal(new TextDecoder().decode(data.subarray(5)), "GET /");
	const cont = r.sent.filter((f) => f[0] === 3 && new DataView(f.buffer).getUint32(1, true) === 7);
	assert.equal(new DataView(cont[0].buffer).getUint32(5, true), 128);
});

test("the remote ending closes the stream with 0x02", async () => {
	const s = echoSocket();
	const r = rig(() => s);
	r.deliver(connectFrame(9, "example.com", 443));
	await r.wait();
	s.finish();
	await r.wait();
	const close = r.sent.find((f) => f[0] === 4);
	assert.equal(close[5], 0x02);
});

test("UDP, port 25 and a bad host are refused without dialing", async () => {
	const r = rig(() => { throw new Error("dialed"); });
	r.deliver(connectFrame(1, "example.com", 53, 2));
	r.deliver(connectFrame(2, "example.com", 25));
	r.deliver(connectFrame(3, "bad host/..", 80));
	await r.wait();
	const closes = r.sent.filter((f) => f[0] === 4).map((f) => f[5]);
	assert.deepEqual(closes, [0x41, 0x48, 0x41]);
});

test("a failed dial is 0x42", async () => {
	const r = rig(() => ({ ...echoSocket(), opened: Promise.reject(new Error("x")) }));
	r.deliver(connectFrame(4, "unreachable.example", 80));
	await r.wait();
	assert.equal(r.sent.find((f) => f[0] === 4)[5], 0x42);
});
