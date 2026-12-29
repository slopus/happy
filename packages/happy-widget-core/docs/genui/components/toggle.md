# `toggle`

A yes or no answer in a form.

Group: input.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | The answer's key: a lowercase letter, then up to 63 lowercase letters, digits or `_`. Unique in the card. |
| `label` | string | yes | What the field asks, at most 200 characters. |
| `help` | string |  | A muted line under the field, at most 500 characters. |
| `required` | boolean |  | Default `false`. |
| `default` | boolean |  | Default `false`. |
| `description` | string |  | A second line beside the control. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- A checkbox on Desktop, a switch on iOS and Android, with its label and `description` beside it.
- `required: true` means it must be on, as an "I agree" box.
- The answer is `true` or `false`.
- Only in a card the `gen_ui` tool shows, with a `submit` action (see `FORMS.md`).

## Example

```json
{
  "type": "toggle",
  "name": "notify",
  "label": "Tell the team when it ships",
  "description": "Posts in #releases."
}
```
