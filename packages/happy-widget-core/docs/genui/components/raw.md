# `raw`

Render primitives written directly, for what no other component can show.

Group: advanced.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `root` | any | yes | One render element, nested: `{ "type": <primitive>, "props": { … }, "children": [ … ], "slots": { "compact": [ … ], "regular": [ … ] } }`. Its primitives, props and values are those of the render catalog (`render/catalog.json`, `RENDER.md`). |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- Use it only when no component fits: a custom layout, a chart option `chart` does not have (your own ticks or tick labels, a constant reference series), or an arrangement of pills, bars and text. Everything else reads better, and stays correct on every client, as a component.
- `root` is one render element, written as a tree: `children` and each slot hold element objects nested inline, not keys. The compiler checks every element against the render catalog (types, props, values, which take children and slots), keys it below the node (`raw`, `raw.1`, …) and passes it through after resolving images.
- The 15 primitives are `box`, `grid`, `scroll`, `switch`, `text`, `icon`, `image`, `pill`, `button`, `press`, `bar`, `marker`, `spark`, `plot` and `code`. Text takes `spans`, never Markdown. A `plot` takes its scale, ticks, tick labels and colours computed: nothing is worked out for you.
- An `image` names its picture in `file` as an `image` component's `src` does, with `alt`; the server fills in its size and placeholder, so do not write `width`, `height` or `thumbhash`. Tapping opens the picture on its own by default. Set `props.preview` to `false` to disable this. An enclosing `press` always takes precedence. Only the compiler writes `viewer`.
- Actions and links follow the same rules as everywhere else in the document.
- At most 400 elements, nested at most 16 deep.

## Example

```json
{
  "type": "raw",
  "root": {
    "type": "box",
    "props": {
      "gap": "items"
    },
    "children": [
      {
        "type": "box",
        "props": {
          "direction": "row",
          "justify": "between",
          "gap": "inline"
        },
        "children": [
          {
            "type": "text",
            "props": {
              "spans": [
                {
                  "text": "Storage"
                }
              ],
              "role": "label"
            }
          },
          {
            "type": "pill",
            "props": {
              "text": "82% used",
              "tone": "warning"
            }
          }
        ]
      },
      {
        "type": "bar",
        "props": {
          "value": 0.82,
          "tone": "warning"
        }
      }
    ]
  }
}
```
