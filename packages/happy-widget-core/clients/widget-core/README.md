# happy-widget-core

Runs a widget's script on the client. The script is Monty (restricted Python) and changes a
typed tree of Gen UI components; the core validates and compiles that tree with the server's own
compiler (`hc-genui`), so each app draws the render documents it already draws. The server stores a
widget's code, type-checks it when an agent writes it and sends it; it never runs it.

## Modes

A widget has one of three shapes. The app decides by what is there:

| Mode | `render` | `script` | `script.ui` |
| --- | --- | --- | --- |
| Snapshot, as before | yes | no | |
| Snapshot and code | yes: drawn at once | yes | yes: the authoring tree the script starts with, in `ui.root` |
| Code only | no: a placeholder until the first render | yes | no: `main()` returns the tree |

On the wire (`docs/widgets.md`, API): `script?: { code: string; ui?: object;
files?: Record<src, { file, mimeType, width?, height?, thumbhash?, animated? }> }`, and `render` may be absent only
when `script` is there without `ui`.

## A script

```python
count = 0
value = Stat(label="Taps", value="0")

def add() -> None:
    global count
    count += 1
    value.value = str(count)

def main() -> Component:
    return Card(title="Counter", children=[value, Button(label="Add", on_tap=add)])
```

With a server tree there is no `main()`: `ui.get("deploys", Stat).value = "5"` finds a component
by id and kind, and the code may set `on_tap` on any button (clear its `action` first).
`ui.every(seconds, run)`, `ui.after(seconds, run)` and `ui.cancel(timer)` are the timers. State is
the script's own variables: it lives as long as the running widget.

**Types.** `crates/hc-genui/widget/preamble.pyi` is generated from the component catalog
(`generate.py` there). Check a script
against it where it is written; `tests/widget.rs` shows how. The client carries no type checker:
there, a wrong value or unknown property is an error when the tree is next drawn.
Form fields and `raw` are left out.

**Limits.** 250 ms of running and 64 KiB of code per entry, call depth 100. No network, files or
secrets. The memory limit (16 MiB) bounds single large allocations only, since no counting
allocator is installed. Every call keeps a few bytes for tracebacks, so memory grows slowly with
taps and ticks.

**Files.** `src` names a file of the widget: a picture, or the page of an `Html`. The app passes
`files` as JSON, an entry of the widget's `images` or `pages` by each `name` the widget attached it
under. A `src` that is not there is an error, so a script shows only files the widget holds. The
compiler writes `animate` for a picture with `animated: true` and nothing for a still one.

**Preamble.** The component classes, `ui` and the timers are not in this core. They are Python the
server serves (`crates/hc-genui/widget/preamble.py`), run before every script, so they change
without an app release. Every widget names it by SHA-256 in `preamble`:

- Keep preambles on disk by hash, for good. Before starting a script, look the hash up; when it is
  not there, `GET /v0/widgets/preambles/{hash}` first, check the bytes against the hash, then store
  and use them. Never run bytes that do not match. Only ever ask the widget's own server.
- One download per hash at a time, however many widgets wait. Meanwhile show the snapshot, or the
  placeholder. When it fails, keep that and try again with backoff; on `404` read the widget again
  first, since a deploy may have changed the hash.
- A running script keeps the preamble it started with. A new hash counts from its next start: it
  does not restart it, which would lose its state.
- Keep the last few and drop older ones.

The base styles of web pages come the same way, by `pageStyle` (`docs/widgets.md`, Web pages).

What still needs an app release: a new Gen UI primitive, a change to the compiler or its catalog,
and a newer Monty.

## What a client does

1. Draw `render` at once when there is one.
2. When the widget first comes on screen, start the script (its own thread on iOS and Android,
   its own Worker on the web). Draw each render it gives in place of the last. A card
   whose nodes hide in the sidebar (`in`) comes with a `sidebar` render too: draw it in the sidebar,
   and `render` there when a new render has none.
3. A button whose action is `{type: "tool", name: "widget.tap", input: {handler}}` calls
   `tap(handler)`. Accept that action **only** for a widget with a running script; every other
   `tool` action stays refused.
4. Off screen, pause it. Close it when its view goes for good or the widget's `version` changes.
5. On an error keep the last render; with none, show the app's usual "can't be shown" state.

- **iOS, Android** (`src/native.rs`, UniFFI): `WidgetThread.start(preamble, code, ui, files, listener)`,
  `tap`, `setPaused`, `close`. It owns its thread, stack and timers; the listener is called there.
- **Web** (`src/web.rs`): `new WebWidget(preamble, code, ui, files, now)`, `tap(handler, now)`,
  `tick(now)`, then `render()` (undefined when unchanged), `sidebar()` and `due()`. The Worker sets a timer for
  `due()`. Terminate a Worker that does not answer.

## Where it lives

It is developed here, beside `hc-genui`, and copied into the public client repositories, which build
it from source. `copy-to.sh` makes the copy, `packages/happy-widget-core`, with `hc-genui` and the spec files it embeds, and nothing else.
Never edit a copy. Whatever it copies is published, so keep secrets and server-only code out of both
crates.

## Building and tests

`Cargo.lock` starts from the server's: Monty's type checker does not build with newer `salsa`.

```sh
python3 ../../crates/hc-genui/widget/generate.py --check
cargo test --release
./build-web.sh
./build-android.sh
./build-ios.sh
```

`build-android.sh` leaves the libraries and the Kotlin bindings in `dist/android`, which
happy-android's build runs and packages itself. `build-ios.sh` leaves a Swift package in `dist/ios`,
which happy-ios links from its copy.
