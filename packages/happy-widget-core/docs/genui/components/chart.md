# `chart`

A line, area, bar, horizontal bar or donut chart.

Group: data.

## Props

| Prop | Type | Required | Notes |
|---|---|---|---|
| `kind` | `line` \| `area` \| `bar` \| `hbar` \| `donut` | yes | Chart type. `hbar` is a bar chart with horizontal bars, one row per label. |
| `labels` | array of string (1–120) | yes | X categories in order, or slice or row names for a donut or `hbar`. Line and area take up to 120, bar 36, `hbar` and donut 24. |
| `series` | array of object (1–6) | yes | One or more series. A donut and an `hbar` use only the first. |
| `series[].name` | string | yes | Legend name. |
| `series[].values` | array of number (1–120) | yes | One value per label. |
| `series[].color` | color |  | Colour of this series, for telling series apart. Without it the series takes the shared chart palette in order. A donut ignores it; an `hbar` draws its bars in it, or in the accent colour without it. |
| `series[].emphasis` | boolean |  | Highlight this series; series without it are drawn muted. |
| `format` | object |  | How axis and value labels are written. |
| `format.prefix` | string |  | Put before every number (`$`). |
| `format.suffix` | string |  | Put after every number, including any space (` ms`, `%`). |
| `format.style` | `compact` \| `full` \| `percent` |  | `compact` abbreviates with k, M and B (`1.2M`); `full` writes every digit with thousands separators (`1,240,000`); `percent` takes values as fractions and writes them as percentages (0.253 is `25.3%`). Default `compact`. |
| `format.decimals` | number |  | The most digits after the decimal point, 0–4. Trailing zeros are dropped. Default 1 for `compact` and `percent`, 0 for `full`. |
| `format.currency` | `USD` \| `EUR` \| `GBP` \| `JPY` \| `CNY` \| `INR` \| `KRW` \| `BRL` \| `CAD` \| `AUD` \| `CHF` |  | Writes the currency's symbol before every number, after any `prefix` (`$`, `€`, `£`, `¥`, `₹`, `₩`, `R$`, `CA$`, `A$`, `CHF `). |
| `stacked` | boolean |  | Stack series (bar and area only). Default `false`. |
| `yMin` | number |  | Bottom of the value axis. Values below it still widen the axis, so nothing is cut off. Line, area and bar. |
| `yMax` | number |  | Top of the value axis, or for an `hbar` the value of a full-width bar. Values above it still widen the axis. Line, area, bar and `hbar`. |
| `xTitle` | string |  | Title of the category axis, under the chart (`Week`). Line, area and bar. |
| `yTitle` | string |  | Title of the value axis, above the chart (`Requests per second`). Line, area and bar. |
| `totalLabel` | string |  | Donut only: caption under the total in the centre. Default `Total`. |
| `maxHeight` | `short` \| `medium` \| `tall` |  | The tallest the chart is drawn: about 120, 200 or 360pt. It draws every value in less height, and a person can expand it. Without it the height follows the width. Line, area, bar and donut. |
| `caption` | string |  | Muted note under the chart. |

## Children and slots

- No children.
- `id`: optional on every node; a stable name, unique in the document.

## Behaviour

- **Size.** Line, area and bar: 2:1 where the chart is 560pt or wider, 16:10 below that. Donut: the ring is at most 220pt; its legend sits beside it on wide layouts and under it on phones.
- **Capped height.** `maxHeight` caps the plot with its axis labels, or the donut's ring; the legend, titles and caption keep their size. Nothing is left out: every value is drawn, closer together. Where the cap makes the chart noticeably shorter, a control on it expands it to its full height in place and back. An `hbar` is as tall as its rows and takes no `maxHeight`.
- **Y axis.** About four ticks at round values, light horizontal gridlines, no vertical ones. Bar and area always start at zero. A line chart starts at zero unless its smallest value is more than half of its largest; then the axis starts at a round value below the smallest. `yMin` and `yMax` replace the bottom and top, rounded out to a tick, but never cut off a value. `yTitle` sits above the chart and `xTitle` under it, both muted.
- **Numbers.** By `format.style`: `compact` abbreviates with `k`, `M`, `B` and at most one decimal (`format.decimals` changes it), `full` writes every digit with thousands separators, and `percent` multiplies by 100 and adds `%`. Then the currency symbol, `format.prefix` and `format.suffix` wrap it as written, with a minus sign before the prefix (`-$1.2k`). Units are never converted.
- **Colours.** Series take the shared chart palette in order (chart-1, chart-2, ...), unless a series names its `color`. If any series has `emphasis`, the others are drawn in the muted neutral, named colour or not. Donut slices always take the palette in order.
- **Legend.** Shown above the plot when there are two or more series; always shown for a donut, where each row is name, value and percentage.
- **Donut.** Slices follow `labels` order, clockwise from 12 o'clock; the centre shows the sum and `totalLabel`. Zero and negative values are skipped.
- **Area.** Unstacked areas fade to transparent toward the baseline so overlaps stay readable; stacked areas fill only their own band.
- **Bad data.** A series shorter than `labels` leaves gaps; extra values are ignored; a chart with no drawable value shows an empty plot with its axes.
- **Many points.** Line and area take up to 120 labels, bar 36. Past 24, only about 8 evenly spaced category labels are drawn under the axis; every point keeps its value label, and the text summary names them all.
- **Horizontal bars.** `hbar` draws one row per label: the label and its formatted value on a line, and under it a bar whose length is the value's share of the largest value, or of `yMax`. It draws the first series only, takes no negative values, and has no legend or axis.

## Example

```json
{
  "type": "chart",
  "kind": "line",
  "format": {
    "prefix": "$"
  },
  "labels": [
    "Apr",
    "May",
    "Jun"
  ],
  "series": [
    {
      "name": "Enterprise",
      "values": [
        120000,
        138000,
        156000
      ]
    },
    {
      "name": "Self-serve",
      "values": [
        190000,
        186000,
        192000
      ]
    }
  ]
}
```
