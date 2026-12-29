# `gallery`

A set of images as a mosaic grid or a carousel of cards.

Group: media.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `items` | array of object (1–24) | yes | The images, in order. |
| `items[].image` | image | yes | Picture with `src`, `alt` and optional `preview` (default `true`). |
| `items[].title` | string |  | Viewer caption in both layouts and card title in a carousel. |
| `items[].subtitle` | string |  | Muted line under the title (carousel). |
| `items[].badge` | badge |  | Label beside the title (carousel). |
| `items[].action` | action |  | Carousel only: makes the card tappable. |
| `layout` | `grid` \| `carousel` |  | Default `grid`. |
| `aspect` | `landscape` \| `square` \| `portrait` |  | Tile shape: 3:2, 1:1 or 3:4. Images are cropped to fill, centred. Default `landscape`. |
| `maxHeight` | `short` \| `medium` \| `tall` |  | The tallest the pictures are drawn: about 120, 200 or 360pt, for a whole mosaic of a grid or the picture of each carousel card. They narrow to keep their shape. |
| `preview` | boolean |  | Allow previews in either layout. Set to `false` to disable them for every item. Default `true`. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- In either layout, tapping a picture opens the viewer at that picture. It pages in order, skipping pictures with `items[].image.preview` set to `false` and carousel cards with an `action`. A card action owns the whole card. Gallery `preview: false` disables all previews, even when an item sets `preview: true`.
- **Grid.** A tight mosaic with 2pt gutters and rounded outer corners: 1 image = full width; 2 = side by side; 3 = one large and two stacked; 4 = 2×2; 5 or more = two over three, with `+N` over the fifth tile for the rest. Titles are not drawn. If the fifth or any later picture has previews disabled, the grid shows all pictures in successive mosaics of up to five, without a `+N` overlay.
- **Carousel.** Horizontally scrolling cards: image on top, then title with the badge at its trailing edge, then subtitle. Phones: the row runs to the screen edge, snaps per card, and the next card peeks; card width is 72% of the column for landscape, 60% for square and 48% for portrait. Wide layouts: three cards visible, arrow buttons centred on the images, shown only when there is more to scroll.
- **Capped height.** `maxHeight` caps each mosaic of a grid, which narrows and stays leading-aligned, or the pictures of a carousel, whose cards narrow with them. Tiles keep their shape, and the viewer still opens at full size.
- On narrow cards the badge moves under the subtitle so the title keeps its line.
- An image that fails to load shows a tinted placeholder with an image glyph, same size.

## Example

```json
{
  "type": "gallery",
  "layout": "carousel",
  "items": [
    {
      "image": {
        "src": "assets/coast.jpg",
        "alt": "Cabin on a cliff"
      },
      "title": "Cliffside Cabin",
      "subtitle": "$240 / night · 2 guests",
      "badge": {
        "text": "4.9",
        "icon": "star",
        "tone": "accent"
      },
      "action": {
        "type": "message",
        "text": "Tell me more about Cliffside Cabin"
      }
    }
  ]
}
```
