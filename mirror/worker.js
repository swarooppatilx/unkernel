// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// A release mirror for the page, as a Cloudflare Worker: GitHub sends its
// release assets without CORS, so a browser cannot fetch them there. This
// sends them with it, for the repositories and origins it is told about:
//
//   GET|HEAD /github/OWNER/REPO/releases/download/TAG/FILE
//
// the layout web/scripts/kernel.ts asks for (KW_MIRROR is the URL up to
// /<tag>/<file>). The page reads the distro images with Range requests, so
// Range, If-Range and the validators go through, and ETag and Content-Range
// come back readable. A tag's assets do not change: they are cached
// immutable.
//
// Variables (wrangler-free: set them on the Worker, see mirror/README.md):
//   ALLOWED_REPOS    OWNER/REPO[,OWNER/REPO...] the repositories it serves
//   ALLOWED_ORIGINS  ORIGIN[,ORIGIN...] the pages that may fetch (a request
//                    without an Origin is served: only a browser sends one)
const SEGMENT = /^[\w.+-]+$/;
const PASS = ["range", "if-range", "if-none-match", "if-modified-since"];
const EXPOSE = "Content-Length, Content-Range, Content-Encoding, Accept-Ranges, ETag, Last-Modified";

const list = (v) => (v || "").split(",").map((s) => s.trim()).filter(Boolean);

function cors(origin) {
	return {
		"access-control-allow-origin": origin || "*",
		"access-control-expose-headers": EXPOSE,
		// The page runs cross-origin isolated (COEP require-corp): a script it
		// imports from here needs this as well as CORS.
		"cross-origin-resource-policy": "cross-origin",
		vary: "Origin",
	};
}

const text = (status, body, origin) => new Response(body, { status, headers: { "content-type": "text/plain", "cache-control": "no-store", ...cors(origin) } });

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const origin = request.headers.get("origin");
		if (origin && !list(env.ALLOWED_ORIGINS).includes(origin)) return text(403, "Origin not allowed", null);
		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: {
					...cors(origin),
					"access-control-allow-methods": "GET, HEAD, OPTIONS",
					"access-control-allow-headers": "Range, If-Range, If-None-Match, If-Modified-Since",
					"access-control-max-age": "86400",
				},
			});
		}
		if (request.method !== "GET" && request.method !== "HEAD") return text(405, "GET or HEAD", origin);

		// /github/OWNER/REPO/releases/download/TAG/FILE
		const p = url.pathname.split("/").filter(Boolean);
		if (p.length !== 7 || p[0] !== "github" || p[3] !== "releases" || p[4] !== "download" || !p.slice(1, 3).concat(p.slice(5)).every((s) => SEGMENT.test(s))) {
			return text(404, "Not found", origin);
		}
		if (!list(env.ALLOWED_REPOS).includes(`${p[1]}/${p[2]}`)) return text(403, "Repository not allowed", origin);

		const headers = new Headers({ "user-agent": "release-mirror" });
		for (const h of PASS) if (request.headers.has(h)) headers.set(h, request.headers.get(h));
		const up = await fetch(`https://github.com/${p[1]}/${p[2]}/releases/download/${p[5]}/${p[6]}`, { method: request.method, headers, redirect: "follow" });
		if (up.status === 404) return text(404, "No such release asset", origin);

		const out = new Headers(up.headers);
		for (const [k, v] of Object.entries(cors(origin))) out.set(k, v);
		out.delete("set-cookie");
		// A real answer for a tag's asset (200, 206, 304) never changes.
		if (up.status === 200 || up.status === 206 || up.status === 304) out.set("cache-control", "public, max-age=31536000, immutable");
		return new Response(up.body, { status: up.status, statusText: up.statusText, headers: out });
	},
};
