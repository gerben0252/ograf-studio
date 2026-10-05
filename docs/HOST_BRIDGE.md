# Embedding Studio: the host bridge

[Back to overview](../README.md) · [Development](DEVELOPMENT.md) · [Using Studio](USER_GUIDE.md)

A web application can embed OGraf Studio in an `<iframe>` and act as its document store: it opens a
project into Studio, receives every save and autosave, and asks Studio for the compiled OGraf
package. Nothing is downloaded or uploaded by the user. The bridge is a small `window.postMessage`
protocol implemented in `apps/editor/src/host/hostBridge.ts`.

## Build and serve

```sh
npm ci
npm run build:embed                       # -> apps/editor/dist-embed/
OGRAF_EMBED_OUT_DIR=/path/to/site/studio npm run build:embed
```

`build:embed` runs Vite with `--mode embed`: relative asset URLs (`base: './'`, so the output works
from any sub-path) and `.env.embed`, which sets `VITE_OGRAF_AGENT_BRIDGE_URL=off` so the static
build never tries to reach the optional MCP server. The output is plain static files. Serve the
folder over HTTP(S) (not `file://`) and request the directory with a trailing slash or as
`studio/index.html`.

## Activation and trust

The bridge is inert unless **both** hold:

1. Studio runs inside a frame (`window.parent !== window`), and
2. the URL opts in with `?host=1` or a `#host` hash flag.

The trusted parent origin is, in order:

1. `hostOrigin` (query or hash parameter), e.g.
   `studio/index.html?host=1&hostOrigin=https%3A%2F%2Fapp.example.com`. It must be an `http(s)`
   origin; `*`, `null`, `file:` and malformed values disable the bridge;
2. otherwise the embedding page's origin (`location.ancestorOrigins[0]`, then `document.referrer`),
   or Studio's own origin as the last fallback.

Every message Studio sends is posted to `window.parent` with that exact `targetOrigin`. Incoming
messages are ignored unless `event.source === window.parent` and `event.origin` equals it, and
the `type` starts with `ograf-host:`.

In host mode Studio does not read or write its `localStorage` autosave: it starts with a blank
project instead of restoring a document from an earlier session, and autosaves go to the host.

Serve Studio from the same origin as the host where possible. When the host is cross-origin,
Chromium throttles Studio's off-screen certification frame, so the OGraf lifecycle checks run by
an explicit save and by `export` can time out (`compatibility.valid: false`, export blocked).

## Protocol (version 1)

All messages are plain objects with a `type`. `requestId` is any value the host chooses; Studio
echoes it in the matching reply.

### Studio → host

| `type`                | When                                                                 | Fields                                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ograf-host:ready`    | Once at startup                                                      | `version: 1`, `capabilities: string[]`                                                                                                                                                |
| `ograf-host:opened`   | Reply to `open`                                                      | `requestId`, `ok`, `name`, `projectId`, `mode` (`project` \| `embedded-project` \| `compiled-descriptor` \| `manifest-only`), `frame`, `warnings[]`, `error?`                         |
| `ograf-host:save`     | Explicit save (Save button, Ctrl/Cmd+S, `save-request`) and autosave | `requestId?`, `reason` (`save` \| `autosave`), `ok`, `name`, `projectId`, `project` (the `.ogs` text), `thumbnail` (PNG data URL or `null`), `compatibility?`, `warnings[]`, `error?` |
| `ograf-host:dirty`    | Whenever the unsaved state flips                                     | `dirty: boolean`                                                                                                                                                                      |
| `ograf-host:exported` | Reply to `export`                                                    | `requestId`, `ok`, `name`, `profile`, `manifestPath`, `files`, `compatibility`, `error?`                                                                                              |

Capabilities in version 1: `open-project`, `open-package`, `save`, `autosave`, `thumbnail`, `dirty`,
`save-request`, `export-files`.

- **Autosave** fires 2 seconds after the last project change, only when the project differs from
  what was last sent. It carries a thumbnail but skips OGraf certification.
- **Explicit save** additionally runs Studio's OGraf compatibility gate on the snapshot and reports
  it as `compatibility: { valid, errors }`. The source is sent even when the gate fails, because
  `.ogs` is editable source rather than a playout package.
- **`dirty`** means "changed since the last `open` or explicit save". Autosaves do not clear it.
  A freshly opened document is announced as `dirty: false`.
- `project` is the exact `.ogs` file text (`JSON.stringify(project, null, 2)`); store it as is.

### Host → Studio

| `type`                    | Fields                                                                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ograf-host:open`         | `requestId?`, `name?`, **either** `project` (`.ogs` text or parsed object) **or** `package: { files: { [path]: string \| ArrayBuffer \| Uint8Array } }`, `readOnly?`, `seek?` |
| `ograf-host:save-request` | `requestId?` — forces an explicit save; Studio answers with `ograf-host:save`                                                                                                 |
| `ograf-host:export`       | `requestId?`, `profile?` (`dual` default, `realtime`, `non-realtime`), `compositionId?` (main composition by default)                                                         |

- `open` replaces the current document without a confirmation prompt and resets undo history.
  `name`, when given, replaces the project's name.
- `package.files` is an OGraf package as loose files (one `*.ograf.json` manifest, its module and
  resources). It goes through Studio's **Import OGraf** converter: exact when the package embeds
  `.ogs` source, otherwise a best-effort reconstruction (see the `mode` and `warnings` of the
  reply). Prefer storing and reopening the `.ogs` source.
- `seek` sets where the playhead lands after opening: `"first-step"` (default) is the first Step
  marker, the "on air" frame where animate-in graphics are visible (frame 0 when the main
  composition has no Step); `"start"` is frame 0; a number is a frame, clamped to the composition.
  An invalid `seek` fails the `open` before anything is replaced. The reply's `frame` is where the
  playhead landed.
- `readOnly: true` stops autosaves and makes explicit saves reply `ok: false`. Editing inside
  Studio is not locked.
- `export` replies with the package as files: the manifest (`manifestPath`, named
  `<project id>.ograf.json`) and `main.js` as strings, binary resources (images, fonts, the
  `<id>_thumb.png` thumbnail) as `ArrayBuffer`s. It uses Studio's exporter and certification gate;
  a failing gate replies `ok: false` with the errors. No ZIP is involved.

## Minimal host

```html
<iframe id="studio" src="studio/index.html?host=1"></iframe>
<script>
  const studio = document.getElementById('studio');
  const origin = location.origin; // Studio served from the same origin
  addEventListener('message', async (event) => {
    if (event.source !== studio.contentWindow || event.origin !== origin) return;
    const msg = event.data;
    if (msg.type === 'ograf-host:ready') {
      const project = await (await fetch('my-template.ogs')).text();
      studio.contentWindow.postMessage({ type: 'ograf-host:open', requestId: 1, project }, origin);
    }
    if (msg.type === 'ograf-host:save') store(msg.name, msg.project, msg.thumbnail, msg.reason);
    if (msg.type === 'ograf-host:exported' && msg.ok) publish(msg.files, msg.manifestPath);
  });
</script>
```

## Data fields for host-supplied data

Fields defined in Studio's **Data** panel compile into the manifest's `schema`: one property per
field `key`, with `type`, `title`, `default`, `gddType` and constraints. Object fields compile to
nested `properties`; array fields to `items`. At runtime `updateAction({ data })` merges data **by
top-level key** and each layer binding reads `data[key]` followed by its nested `sourcePath`, so a
host can send nested objects as long as it sends each top-level object whole. Missing values leave
the layer's authored content in place.
