# `image`

A single image.

Group: media.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `src` | string | yes | Path of an image file stored with the document, relative to it (for example `assets/coast.jpg`). Remote URLs are refused in v1: add the image as a file first. |
| `alt` | string | yes | Text alternative. Shown if the image fails to load and read by screen readers. |
| `caption` | string |  | Muted text under the image. |
| `aspect` | `landscape` \| `square` \| `portrait` |  | 3:2, 1:1 or 3:4; cropped to fill, centred. Default `landscape`. |
| `maxHeight` | `short` \| `medium` \| `tall` |  | The tallest the picture is drawn: about 120, 200 or 360pt. It narrows to keep its shape, and is never cropped further. |
| `preview` | boolean |  | Open the image viewer on tap. Default `true`. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- Full width of its container, rounded corners, never taller than 360pt; on wide layouts the image narrows to respect that cap and stays leading-aligned.
- `maxHeight` lowers that cap; the picture narrows with it and keeps its shape. Tapping it still opens the viewer at full size.
- Tapping opens the image viewer unless `preview` is `false`. Loading and failure show the tinted placeholder at the final size, so the layout never jumps.

## Example

```json
{
  "type": "image",
  "src": "assets/lake.jpg",
  "alt": "Alpine lake",
  "caption": "Taken this morning."
}
```
