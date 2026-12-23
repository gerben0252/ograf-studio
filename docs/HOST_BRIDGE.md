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
from any sub-path) and `.env.embed` (see [What the embed build leaves
out](#what-the-embed-build-leaves-out)). The build needs [Bun](https://bun.sh/) on the path besides
Node, because it packs the included plugins first. The output is plain static files. Serve the
folder over HTTP(S) (not `file://`) and request the directory with a trailing slash or as
`studio/index.html`. Studio loads parts of itself when they are first needed, so serve every file of
the folder: `assets/`, `bundled-plugins/` and `explorer/` among them.

## What the embed build leaves out

The page that embeds Studio owns the documents and decides what may be contacted. `.env.embed` sets
`VITE_OGRAF_AGENT_BRIDGE_URL=off` and `VITE_OGRAF_EMBED=1`; with them Studio opens no connection by
itself, other than for the files of its own folder, and keeps no document, media or plugin in the
browser:

- no MCP agent bridge, no shared playout and no **Network** and **Nodos** pages in the settings;
- no **Connections** in the Data panel and no JSON address in the rundown: data comes from the host
  or is typed;
- no fonts downloaded at export. A font family the project has no file for is reported as a warning;
  add the file under **Resources** to have it in the package;
- the example templates that ship with Studio, without the online catalog;
- the included plugins, without installing others;
- no browser database: no recent documents, no template-set recovery copy, no stored preview
  backgrounds. Interface preferences (panel layout and workspaces, recent colours, backdrop) stay in
  `localStorage`. Opened outside a host, Studio also keeps its autosave of the project there.

An image, video or audio address that is written in a project is still loaded from that address, and
**Open from URL** still opens the address a user types. The **Big Buck Bunny** backdrop is a video from
`cdn.jsdelivr.net`, loaded when a user picks it. Limit all three with a Content-Security-Policy.
Studio asks for the camera (**Webcam** backdrop) and for window placement (**Choose display…**) only
when a user clicks for it; a `Permissions-Policy` or the frame's `allow` decides whether it gets them.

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

In host mode Studio holds one template at a time. A template set (`.ogset`) has no message in this
protocol, so opening or creating one is refused, and the **Templates** and **Transitions** panels say
so.

Serve Studio from the same origin as the host where possible. When the host is cross-origin,
Chromium throttles Studio's off-screen certification frame, so the OGraf lifecycle checks run by
an explicit save and by `export` can time out (`compatibility.valid: false`, export blocked).

### In a sandbox of its own origin

A host can keep Studio away from its own session by leaving `allow-same-origin` out of the frame's
`sandbox` (`allow-scripts allow-modals allow-downloads` is enough). Studio then has the origin
`null`: check `event.source` and accept `event.origin === 'null'`, and post to it with the target
`'*'`. Always pass `hostOrigin`. The host has to provide the rest:

- `Access-Control-Allow-Origin: *` on Studio's files. The module bundle, the fonts and the files
  Studio fetches from its own folder count as cross-origin requests there;
- a Content-Security-Policy, if there is one, that allows `blob:` and `'unsafe-eval'` for scripts
  and `blob:` for workers, images, fonts, media and `connect-src`;
- a script before the bundle for what such a page lacks. `localStorage` throws, so replace it to keep
  the panel layout while the page is open. The certification of a package needs a frame it can reach
  into, which such a page cannot make: without a replacement for `document.createElement('iframe')`
  whose `contentWindow` and `contentDocument` are the page's own, `save` reports
  `compatibility.valid: false` and `export` fails. Leave frames that have a `sandbox` attribute
  alone: a composition's Functions run in one, and need the real thing.

## Protocol (version 1)

All messages are plain objects with a `type`. `requestId` is any value the host chooses; Studio
echoes it in the matching reply.

### Studio → host

| `type`                    | When                                                                       | Fields                                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ograf-host:ready`        | Once, when the editor is up and its included plugins are loaded            | `version: 1`, `capabilities: string[]`                                                                                                                                                |
| `ograf-host:opened`       | Reply to `open`                                                            | `requestId`, `ok`, `name`, `projectId`, `mode` (`project` \| `embedded-project` \| `compiled-descriptor` \| `manifest-only`), `frame`, `warnings[]`, `error?`                         |
| `ograf-host:save`         | Explicit save (Save button, Ctrl/Cmd+S, `save-request`) and autosave       | `requestId?`, `reason` (`save` \| `autosave`), `ok`, `name`, `projectId`, `project` (the `.ogs` text), `thumbnail` (PNG data URL or `null`), `compatibility?`, `warnings[]`, `error?` |
| `ograf-host:dirty`        | Whenever the unsaved state flips                                           | `dirty: boolean`                                                                                                                                                                      |
| `ograf-host:exported`     | Reply to `export`                                                          | `requestId`, `ok`, `name`, `profile`, `manifestPath`, `files`, `compatibility`, `warnings[]`, `error?`                                                                                |
| `ograf-host:fields`       | After every successful `open`, and when the data schema or bindings change | `fields: [{ key, path?, type, title, required, bound, default? }]` (see [Live preview data](#live-preview-data))                                                                      |
| `ograf-host:data-applied` | Reply to `data`                                                            | `requestId?`, `ok`, `keys: string[]`, `unknown: string[]`, `error?`                                                                                                                   |

Capabilities in version 1: `open-project`, `open-package`, `save`, `autosave`, `thumbnail`, `dirty`,
`save-request`, `export-files`, `preview-data` (`data`, `data-applied`, `fields`) and `layout`.
Capabilities are additive; check for one before using the messages it names.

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
| `ograf-host:data`         | `requestId?`, `data` (object, or `null` to clear) — live preview values for the canvas (see [Live preview data](#live-preview-data))                                          |
| `ograf-host:layout`       | `compact: boolean` — `true` hides **Open**, **Open from URL**, **Recent** and **Import OGraf** in Studio's **File** menu                                                      |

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
  playhead landed. Studio's **Design** view always draws the first Step, wherever the playhead is.
- `readOnly: true` stops autosaves and makes explicit saves reply `ok: false`. Editing inside
  Studio is not locked.
- `export` replies with the package as files: the manifest (`manifestPath`, named
  `<project id>.ograf.json`) and `main.js` as strings, binary resources (images, fonts, the
  `<id>_thumb.png` thumbnail) as `ArrayBuffer`s. It uses Studio's exporter and certification gate;
  a failing gate replies `ok: false` with the errors. `warnings` names the fonts that are not in the
  package. Licence texts of included fonts and shaders come as strings under `licenses/`. No ZIP is
  involved.
- A template with Functions, Media Cues, audio or a video background plays in real time only: `export`
  refuses it in the default `dual` profile, so ask for `profile: "realtime"`.

## Live preview data

`ograf-host:data` drives the canvas with live values from the host, for example a court's running
score, so the designer sees the graphic as it will look on air:

```js
studio.postMessage(
  {
    type: 'ograf-host:data',
    requestId: 7,
    data: {
      home: { name: 'Amsterdam Lions', short: 'AMS', color: '#0e9f6e', score: 54 },
      away: { name: 'Rotterdam Ravens', short: 'ROT', color: '#7c3aed', score: 49 },
      clock: { text: '04:12', running: true },
      period: 'Q3',
    },
  },
  origin,
);
// <- { type: 'ograf-host:data-applied', requestId: 7, ok: true,
//      keys: ['home', 'away', 'clock', 'period'], unknown: [] }
```

- **Display only.** The values override the Data panel's **Test Data (live preview)** values, the
  same design-time layer a user edits by hand. They never change the fields' stored defaults or any
  layer, so they do not mark the project dirty, do not trigger an autosave, are not in an explicit
  save, an export or the thumbnail, and do not create undo entries.
  A text bound to a field the host sends cannot be edited on the canvas until the host clears the
  data; its default can be changed in the Data panel.
- **Merge.** Like OGraf `updateAction`: messages merge by top-level key into the active override;
  a nested object replaces that key's previous object whole, so always send each top-level object
  complete. A key whose value is `undefined` is removed from the override.
- **`data: null`** clears the override; the canvas shows the template's own defaults (and any test
  values the user typed) again.
- **Cheap to repeat.** Send updates as often as about once per second. Studio re-renders the canvas
  in place: no project reload, the playhead and the selection stay where they are, and an update
  that changes no field the project has is ignored.
- **Scope.** Keys are matched to data fields by `key` in every composition; `keys` and `unknown` in
  the reply and the `fields` list describe the main composition (the one that is exported).
- **Internal fields.** A field with `exposeToOgraf: false` keeps its own value here, as it does on
  air. It is not in `fields`, and a message that names it gets it back in `unknown`.
- **Lifetime.** The override survives `open`: it is re-applied to the newly opened project's fields,
  so switching templates does not flash defaults. It also follows schema edits (a renamed field
  key picks the matching value up). Clear it with `data: null`.
- While an override is active Studio shows **Live data from host** with a red dot in the menubar
  status area and next to the Data panel's Test Data heading.
- Invalid `data` (an array, a string, a missing field) replies `ok: false` with `error` and leaves
  the current override untouched.

`ograf-host:data-applied` reports, for the top-level keys of **that** message:

- `keys`: keys the project has a field for **and** uses in at least one layer binding, visual rule,
  modifier, function or runtime collection;
- `unknown`: keys the project has no data field for, or only an internal one. Keys that have a field nobody binds are in
  neither list (they are still applied, e.g. to the Data panel and the preview harness).

`ograf-host:fields` describes the main composition's data schema so a host can show a field→value
mapping. It is sent after every successful `open` (after `opened`) and, debounced by 300 ms, whenever
the Data panel's fields or the layer bindings change in a way that alters the list:

```js
{
  type: 'ograf-host:fields',
  fields: [
    { key: 'home', type: 'object', title: 'Home team', required: false, bound: true, default: { … } },
    { key: 'home', path: 'home.score', type: 'integer', title: 'Score', required: false, bound: true, default: 0 },
    { key: 'home', path: 'home.players', type: 'array', title: 'Players', required: false, bound: false, default: [] },
    { key: 'home', path: 'home.players[].name', type: 'text', title: 'Name', required: false, bound: false },
    { key: 'period', type: 'text', title: 'Period', required: false, bound: true, default: 'Q1' },
    …
  ],
}
```

- One entry per top-level field (no `path`), then one per nested object property (`path` dotted
  from the data root) and per property of an array's object items (`[]` marks the item).
- `type` is the Studio field type (`text`, `integer`, `number`, `boolean`, `color`, `select`,
  `image-url`, `object`, `array`, …); `title` is the field label, or the key when it has none.
- `bound` is true when a layer binding reads that path, a part of it, or the object containing it. A
  visual rule, modifier, function or runtime collection that reads a field makes all of it `bound`.
- `default` is the stored default for that path, when there is one.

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
