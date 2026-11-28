// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// A Wisp v1 server as a Cloudflare Worker: the page's guest network
// (js/core/net-wisp.ts) opens one WebSocket here and multiplexes its TCP
// streams over it; each stream becomes an outbound connect() from the Worker.
// The guest does its own TLS, so the bytes pass through untouched. UDP is
// refused (the client does not rely on it).
//
// Variable:
//   ALLOWED_ORIGINS  ORIGIN[,ORIGIN...] the pages that may connect; anything
//                    else, and a request that is not a WebSocket, gets 404
//
// Limits of the platform: connect() cannot reach every host (some on
// Cloudflare's own network, and port 25).
import { connect } from "cloudflare:sockets";

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4;
const CREDIT = 128; // packets the client may send ahead of an acknowledgement
const CHUNK = 65536;
const HOST = /^[\w.-]{1,253}$|^[0-9a-f:]{2,45}$/i;
const R = { voluntary: 0x02, invalid: 0x41, unreachable: 0x42, refused: 0x44, blocked: 0x48 };

const frame = (type, id, body = []) => {
	const f = new Uint8Array(5 + body.length);
	f[0] = type;
	new DataView(f.buffer).setUint32(1, id, true);
	f.set(body, 5);
	return f;
};
const u32 = (n) => new Uint8Array(new Uint32Array([n]).buffer);

/** One client: `ws` takes addEventListener and send; `dial(host, port)` returns a socket. */
export function session(ws, dial = connect) {
	const streams = new Map();
	const send = (f) => { try { ws.send(f); } catch {} };
	const end = (id, reason) => {
		const s = streams.get(id);
		if (!s) return;
		streams.delete(id);
		s.socket?.close().catch(() => {});
		send(frame(CLOSE, id, [reason]));
	};

	async function pump(id, socket) {
		try {
			for await (const chunk of socket.readable) {
				if (!streams.has(id)) return;
				// shortcut: no backpressure from the WebSocket to the socket; a fast
				// download into a slow client buffers here, add a credit if it bites.
				for (let o = 0; o < chunk.length; o += CHUNK) send(frame(DATA, id, chunk.subarray(o, o + CHUNK)));
			}
			end(id, R.voluntary);
		} catch {
			end(id, R.unreachable);
		}
	}

	function open(id, m) {
		const port = new DataView(m.buffer, m.byteOffset).getUint16(6, true);
		const host = new TextDecoder().decode(m.subarray(8));
		if (m[5] !== 1) return send(frame(CLOSE, id, [R.invalid]));
		if (!HOST.test(host) || !port) return send(frame(CLOSE, id, [R.invalid]));
		if (port === 25) return send(frame(CLOSE, id, [R.blocked]));
		let socket;
		try { socket = dial({ hostname: host, port }); } catch { return send(frame(CLOSE, id, [R.unreachable])); }
		const s = { socket, writer: socket.writable.getWriter(), pending: 0 };
		streams.set(id, s);
		socket.opened.then(() => pump(id, socket), () => end(id, R.unreachable));
	}

	ws.addEventListener("message", (e) => {
		const m = new Uint8Array(e.data);
		if (m.length < 5) return;
		const id = new DataView(m.buffer, m.byteOffset).getUint32(1, true);
		if (m[0] === CONNECT && m.length > 8) open(id, m);
		else if (m[0] === DATA) {
			const s = streams.get(id);
			if (!s) return;
			s.pending++;
			s.writer.write(m.subarray(5)).then(() => send(frame(CONTINUE, id, u32(CREDIT - --s.pending))), () => end(id, R.unreachable));
		} else if (m[0] === CLOSE) {
			const s = streams.get(id);
			streams.delete(id);
			s?.socket.close().catch(() => {});
		}
	});
	ws.addEventListener("close", () => { for (const s of streams.values()) s.socket.close().catch(() => {}); streams.clear(); });
	send(frame(CONTINUE, 0, u32(CREDIT)));
}

export default {
	fetch(request, env) {
		const origins = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
		if (request.headers.get("upgrade") !== "websocket" || !origins.includes(request.headers.get("origin"))) return new Response(null, { status: 404 });
		const [client, server] = Object.values(new WebSocketPair());
		// The default is Blob at newer compatibility dates; the frames are read as bytes.
		server.binaryType = "arraybuffer";
		server.accept();
		session(server);
		return new Response(null, { status: 101, webSocket: client });
	},
};
