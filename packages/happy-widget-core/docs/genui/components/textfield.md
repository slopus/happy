# `textfield`

A text answer in a form.

Group: input.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | The answer's key: a lowercase letter, then up to 63 lowercase letters, digits or `_`. Unique in the card. |
| `label` | string | yes | What the field asks, at most 200 characters. |
| `help` | string |  | A muted line under the field, at most 500 characters. |
| `required` | boolean |  | Default `false`. |
| `kind` | `text` \| `multiline` \| `email` \| `url` \| `number` \| `date` |  | The keyboard and the check. Default `text`. |
| `placeholder` | string |  | At most 200 characters. |
| `default` | string |  | Prefilled value. For `number` a decimal string, for `date` `YYYY-MM-DD`. |
| `minLength` | number |  | Fewest characters. Not for `number` or `date`. |
| `maxLength` | number |  | Most characters, at most 20,000 (the default). Not for `number` or `date`. |
| `min` | number |  | Smallest number. Only for `number`. |
| `max` | number |  | Largest number. Only for `number`. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- A labelled field with the platform's own text input. `kind` sets the keyboard and the check: `multiline` grows to a few lines, `email` and `url` take an address, `number` a decimal number, `date` opens a date picker and gives `YYYY-MM-DD`.
- `required` marks the label and refuses an empty field. Lengths count characters.
- The answer is a string, the number as typed too; an empty optional field is `null`.
- Only in a card the `gen_ui` tool shows, with a `submit` action (see `FORMS.md`). Once submitted, it shows the submitted value, read-only, on every device.

## Example

```json
{
  "type": "textfield",
  "name": "email",
  "kind": "email",
  "label": "Where should the invoice go?",
  "placeholder": "name@example.com",
  "required": true
}
```
