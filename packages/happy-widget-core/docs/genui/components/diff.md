# `diff`

A change to a text file: a unified diff, or the text before and after.

Group: content.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `diff` | string |  | A unified diff (`@@ -1,3 +1,4 @@` hunks, lines starting with ` `, `-` or `+`), shown as written. Give either this or `before` and `after`. |
| `before` | string |  | The text before the change. With `after`, the diff is computed for you. |
| `after` | string |  | The text after the change. |
| `file` | string |  | File name or path, shown in the header (`src/app.ts`). |
| `context` | number |  | With `before` and `after`: unchanged lines kept around each change, 0–20. Default `3`. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- Drawn as a code block in the `diff` language: removed lines in the danger colour, added lines in the success colour, with a copy control that copies the diff text.
- With `before` and `after`, the diff is computed line by line and only the changed lines and `context` lines around them are shown, in `@@` hunks. Identical texts show a muted "No changes".
- `before` and `after` take at most 2,000 lines each; give a larger change as `diff`.
- Give either `diff` or both `before` and `after`, never both kinds.

## Example

```json
{
  "type": "diff",
  "file": "src/config.ts",
  "before": "export const retries = 3;\nexport const timeout = 30;\n",
  "after": "export const retries = 5;\nexport const timeout = 30;\n"
}
```
