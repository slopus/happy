# `select`

Pick from options in a form, with an optional free-form answer.

Group: input.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | The answer's key: a lowercase letter, then up to 63 lowercase letters, digits or `_`. Unique in the card. |
| `label` | string | yes | What the field asks, at most 200 characters. |
| `help` | string |  | A muted line under the field, at most 500 characters. |
| `required` | boolean |  | Default `false`. |
| `options` | array of object (1–50) | yes | The options, in order. |
| `options[].value` | string | yes | The answer: 1–64 letters, digits, `_`, `.`, `:` or `-`, unique in the select. |
| `options[].label` | string | yes | At most 200 characters. |
| `options[].description` | string |  | Second line (`list` and `cards`). |
| `options[].icon` | icon |  |  |
| `options[].image` | optionImage |  | Picture of a `cards` tile. Tapping it selects the option. Counts toward the card's 10 pictures. |
| `multiple` | boolean |  | More than one may be picked. Default `false`. |
| `min` | number |  | Only with `multiple`: fewest answers. |
| `max` | number |  | Only with `multiple`: most answers. |
| `layout` | `list` \| `chips` \| `dropdown` \| `cards` |  | `list` up to 8 options, `dropdown` above, unless set. `dropdown` is single-choice only; `cards` takes at most 12 options. |
| `other` | object |  | Adds a free-form answer. |
| `other.label` | string |  | The extra option's label. Default `Other`. |
| `other.placeholder` | string |  | Placeholder of its text field. |
| `default` | string or array of string |  | Option values picked at first. |
| `submitOnPick` | boolean |  | Picking an option submits the form at once. Single choice, no `other`, the card's only input. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- `list`: rows with a radio or checkbox, label, description and icon. `chips`: compact toggles that wrap. `dropdown`: one menu, single choice only. `cards`: tiles with their picture above the label, at most 12 options.
- Without `layout` a select is a `list` up to 8 options and a `dropdown` above (a `list` when `multiple`).
- `other` adds a last option (`Other` unless labelled) that opens a text field for a free-form answer.
- `min` and `max` bound how many answers a `multiple` select takes, a free-form answer counting as one; `required` asks for at least one.
- The answer is always `{ "selected": [values…], "other": string or null }`, so a free-form answer is never confused with an option.
- `submitOnPick`: picking an option sends the form at once, and the card needs no submit button. Only for a single-choice select without `other` that is the card's only input: the "pick a picture, once" case.
- Only in a card the `gen_ui` tool shows (see `FORMS.md`). Once submitted, the picked options stay marked and the others are disabled, on every device.

## Example

```json
{
  "type": "select",
  "name": "plan",
  "label": "Which plan?",
  "options": [
    {
      "value": "team",
      "label": "Team",
      "description": "Up to 20 seats."
    },
    {
      "value": "business",
      "label": "Business",
      "description": "SSO and audit log."
    }
  ],
  "other": {
    "placeholder": "Something else"
  }
}
```
