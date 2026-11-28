// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Deploys one of the two Workers: `WORKER=release cf deploy` (worker.js) or
// `WORKER=wisp cf deploy` (wisp.js), with the variables from mirror/README.md.
import { bindings, defineConfig } from "cf/config";
import * as release from "./worker.js" with { type: "cf-worker" };
import * as wisp from "./wisp.js" with { type: "cf-worker" };

const need = (name: string) => process.env[name] || (() => { throw new Error(`${name} is not set (mirror/README.md)`); })();
const which = need("WORKER");
if (which !== "release" && which !== "wisp") throw new Error(`WORKER=${which}: want release or wisp`);

const host = need("HOST"); // the Worker's name on a zone of the account, e.g. mirror.example.com
const env = which === "release"
	? { ALLOWED_REPOS: bindings.text(need("ALLOWED_REPOS")), ALLOWED_ORIGINS: bindings.text(need("ALLOWED_ORIGINS")) }
	: { ALLOWED_ORIGINS: bindings.text(need("ALLOWED_ORIGINS")) };

export default defineConfig({
	worker: {
		name: which === "release" ? "unkernel-mirror" : "unkernel-wisp",
		compatibilityDate: "2026-09-30",
		entrypoint: which === "release" ? release : wisp,
		env,
		triggers: [{ type: "fetch", pattern: `${host}/*`, zone: need("ZONE") }],
	},
});
