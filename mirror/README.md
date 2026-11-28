# Release mirror

GitHub sends release assets without CORS, so a page cannot fetch them there.
`worker.js` is a Cloudflare Worker that sends them with it, for a fork that
runs its own page (the project's own mirror serves the project's releases).

```
GET|HEAD /github/OWNER/REPO/releases/download/TAG/FILE
```

It passes `Range`, `If-Range` and the validators on (the page reads the distro
images with Range requests), keeps GitHub's `ETag` on every answer, and sends a
tag's assets cached immutable, with CORS and `Cross-Origin-Resource-Policy`.

## Variables

| Worker variable   | Meaning |
| ----------------- | ------- |
| `ALLOWED_REPOS`   | `OWNER/REPO[,OWNER/REPO...]`: what it serves |
| `ALLOWED_ORIGINS` | `ORIGIN[,ORIGIN...]`: the pages that may fetch (a request with no `Origin` is served) |

The page's build reads three more, set where it is built:

| Build variable | Meaning |
| -------------- | ------- |
| `KW_REPO`      | `OWNER/NAME`: the repository whose Latest release the page uses |
| `KW_MIRROR`    | `https://MIRROR/github/OWNER/NAME/releases/download`: the Worker's URL up to `/TAG/FILE` |
| `KW_WISP`      | `wss://HOST/`: the page's Wisp server (below); without it the page uses the project's, which accepts only the project's origins |

## A release for the page

The page needs the files `web/scripts/page-assets.ts` makes from a bundle,
`distros.json` and the images (and, optionally, the GL renderer and the Vulkan
translator):

```sh
node web/scripts/page-assets.ts DIR --tag TAG
gh release create TAG DIR/* --repo OWNER/NAME
```

## Test

```sh
node --test mirror/worker.test.mjs
```

## A Wisp server

`wisp.js` is a Wisp v1 server as a second Worker: the guest's network (apt,
pacman, curl, git) opens a WebSocket to it and each TCP stream becomes an
outbound `connect()`. It takes one variable, `ALLOWED_ORIGINS` (the pages that
may connect; anything else gets 404). The guest does its own TLS, so the bytes
pass through untouched.

Limits of Workers: `connect()` cannot reach hosts on Cloudflare's own network
(for example `registry.npmjs.org`) or port 25, and UDP is not carried. The
package mirrors of Debian and Arch Linux ARM work.

```sh
node --test mirror/wisp.test.mjs
```

## Deploying

Both Workers deploy with the `cf` CLI (`cf auth login` first) from this
directory, after `npm install`. `HOST` is the Worker's name on a zone of the
account and `ZONE` that zone; the zone needs a proxied DNS record for `HOST`
(for example `AAAA 100::`), which the route does not create.

```sh
export ZONE=example.com ALLOWED_ORIGINS=https://page.example
WORKER=release HOST=mirror.example.com ALLOWED_REPOS=OWNER/NAME cf deploy
WORKER=wisp    HOST=wisp.example.com cf deploy
```
