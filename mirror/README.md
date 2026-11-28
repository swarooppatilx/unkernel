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

The page's build reads two more, set where it is built:

| Build variable | Meaning |
| -------------- | ------- |
| `KW_REPO`      | `OWNER/NAME`: the repository whose Latest release the page uses |
| `KW_MIRROR`    | `https://MIRROR/github/OWNER/NAME/releases/download`: the Worker's URL up to `/TAG/FILE` |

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
