# static-server

The static server of the test environments: nginx serving one release of a static app, with the headers its release gives each path.
It serves the single-user app in the test environments.

| File | What |
|---|---|
| `Dockerfile` | The image: `--target mounted`, `mounted-pyodide` or `baked` |
| `default.conf` | nginx's server: the release's site, its shared folders and its headers |
| `40-mq-release.sh` | Run by nginx's entrypoint when the container starts: points nginx at the release that `RELEASE` names, or stops the container |
| `build.sh` | Builds the image here with docker, and pushes nothing |

## A release

A release is a folder, `releases/<app>/<release>/`, with:
- `site/`: the release's files, but its `.br` files and, when mounted, its `assets/` and `pyodide/`;
- `nginx/http.conf` and `nginx/server.conf`: its headers, which `npm run nginx:config --workspace @microquant/app -- --out <dir>` writes for the SU app from `vite/headers.ts`, with the `SENTRY_DSN` and `PLAUSIBLE_DOMAIN` the release was built with.
  They come with the release, not the image, since its headers change with its code, such as the frames' script hashes.

The server sends each path the headers its release's maps give that path as sent, so a route that gets `app.html` keeps its own, as on Firebase Hosting (`singleuser/client/app/README.md`, "Hosting it").
- **The root:** the dagboard.ai site's landing page, `index.html`.
- **Routes:** every other path that names no file gets the app's page, `app.html`, or `index.html` in a release with no landing page, but a folder of the dagboard.ai site's pages without its `/`, such as `/docs`, which redirects to it.
- **The dagboard.ai site's pages**: under `docs/`, `legal/`, `press/` and `site/`, and the gallery's `samples/`, a folder's `index.html` for its path, a redirect from the path without its `/`, and a 404 for a path that names nothing.
- **Hashed folders:** `assets/` and `pyodide/` come from the shared folders, and a missing file there is a 404.
- **Refused:** a path with a dot segment or a doubled slash, plain or encoded, gets a 400, since nginx would serve another file than the one its headers go by.
- **Compression:** gzip, on the fly.
  Stock nginx can't serve the `.br` files, so they aren't uploaded.
- **Types:** the release's `http.conf` names those of `.mjs`, `.wasm` and `.webmanifest`.

## The images

```bash
./build.sh                 # the mounted image, static-server:<tag>
./build.sh tag             # prints its tag, without building it
PYODIDE=baked ./build.sh   # the mounted image with the release's pyodide/<h>/ inside it
CONTENT=baked ./build.sh   # the baked image, with the release in singleuser/client/app/dist
```

- **mounted:** a Cloud Run Cloud Storage volume, read-only, mounted at `/srv`, holds the releases, laid out as below.
  `RELEASE` names the one to serve, so a deploy or a rollback is a new revision with another `RELEASE`, and no image is built.
  Its tag is 12 hex characters of this folder's tree in git, so it changes only when the server does.
- **mounted, with Pyodide inside:** the same, with `pyodide/<h>/` from `/opt/mq/pyodide/` rather than the mount, for when the mount serves Pyodide's files too slowly (check 4).
  Its tag ends in `-<h>`, so a new Pyodide build is a new image.
- **baked:** the release is inside the image, with its `assets/` and `pyodide/` in its `site/`, for Kubernetes and other clouds, where no bucket mount exists.
  Its config is checked when it's built.

The bucket, for the mounted image:

| Path | What |
|---|---|
| `assets/` | Vite's hashed files, shared by every release |
| `pyodide/<h>/` | Pyodide's runtime and wheels, shared by every release built from the same assets |
| `releases/<app>/<release>/` | A release's `site/` and `nginx/` |

## Settings

From the container's environment:
- `RELEASE`: the release to serve. Required.
- `APP`: the app, whose releases are in `releases/<app>/`; `su` by default.
- `CONTENT`: `mounted` or `baked`, which the image sets.
