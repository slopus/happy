# `html`

A small web page of your own, drawn in a box of a known size. Only in a widget's card.

Group: media.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `src` | string | yes | The page: a self-contained `.html` file you can read, or a file attached to the widget by its name. At most 2 MiB. |
| `title` | string | yes | What the page shows, in a few words. Read by screen readers, and shown when it cannot be drawn. |
| `height` | `short` \| `medium` \| `tall` |  | How tall the page is: exactly 120, 200 or 360 CSS pixels. Default `medium`. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- **Size.** As wide as its container and exactly as tall as `height`, whatever the page holds. Width varies, from about 240px in a sidebar, so lay the page out to fit any width. What does not fit is cut off; to scroll, set `overflow: auto` on an element of your own.
- **Fills a card alone.** When it is all a card shows, with no title, subtitle, icon, badge, other child or action, it fills the card edge to edge and is clipped to its corners. Beside anything else it is a block with rounded corners.
- **One offline file.** Everything is inside the file: styles in `<style>`, scripts in `<script>`, pictures and fonts as `data:` URLs. There is no network but Happy's own page API below. A page that loads any other file by URL is refused when you write it, and any other request a script makes fails.
- **The page API of HTML artifacts** is there, at the same absolute paths: `<script src="/api/v1/client.js"></script>` for `happy.kv`, `happy.topics`, `happy.memory`, `happy.users` and `happy.debug`, `/api/v1/style.css` and `/api/v1/components.js`. The data is the widget's, shared by all its pages and versions and everyone who sees it.
- **Otherwise sealed.** No cookies or storage of its own, and no access to the rest of the app or the card. A link the person taps, `https://` or `happy://`, opens in the app; forms are not sent.
- **Base styles** come first, and any rule of yours wins over them whatever its specificity: no margin or padding on `html` and `body`, which are as tall as the box and do not scroll; `box-sizing: border-box` everywhere; the system's own font at 14px on a 20px line, for form fields too; no margins on headings, paragraphs, lists, figures, quotes and `pre`; pictures, video and canvas as blocks no wider than their container; a transparent background and the system's text colour, light or dark with the app.
- `var(--happy-font)` and `var(--happy-mono)` are the system's interface and monospaced fonts. Use `prefers-color-scheme` or `light-dark()` for your own colours.

## Example

```json
{
  "type": "html",
  "src": "assets/clock.html",
  "title": "World clock",
  "height": "short"
}
```
