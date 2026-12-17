#include "HappyPrism.h"
#include <stddef.h>
#include <string.h>

// Limit work independently of the camera's native resolution. Work on the
// central square, in upright coordinates. Only the locator uses the thumbnail.
enum { SIDE = 128, PIXELS = SIDE * SIDE };
typedef struct {
  const uint8_t *plane, *u, *v;
  int width, height, stride, uv_stride, uv_step, rotation, format, side;
} Frame;
typedef struct {
  int r, g, b;
} RGB;
static int low(int a, int b) { return a < b ? a : b; }
static int high(int a, int b) { return a > b ? a : b; }
static int clip(int a) { return low(255, high(0, a)); }
static int magnitude(int a) { return a < 0 ? -a : a; }
static RGB pixel(const Frame *im, int x, int y) {
  int s = im->side - 1, a = x, b = y;
  switch (im->rotation) {
  case 90:
    a = y;
    b = s - x;
    break;
  case 180:
    a = s - x;
    b = s - y;
    break;
  case 270:
    a = s - y;
    b = x;
    break;
  }
  a += (im->width - im->side) / 2;
  b += (im->height - im->side) / 2;
  const uint8_t *row = im->plane + b * im->stride;
  if (im->format == 2) {
    int i = (b / 2) * im->uv_stride + (a / 2) * im->uv_step;
    int luma = 298 * (row[a] - 16) + 128, u = im->u[i] - 128,
        v = im->v[i] - 128;
    return (RGB){clip((luma + 409 * v) / 256),
                 clip((luma - 100 * u - 208 * v) / 256),
                 clip((luma + 516 * u) / 256)};
  }
  const uint8_t *p = row + 4 * a;
  return im->format == 0 ? (RGB){p[2], p[1], p[0]} : (RGB){p[0], p[1], p[2]};
}
static int colored(RGB c) {
  int max = high(c.r, high(c.g, c.b));
  int delta = max - low(c.r, low(c.g, c.b));
  return max >= 56 && delta >= 35 && delta * 10 >= max * 4;
}
// Hue is invariant to uniform gain and an additive neutral reflection. Abstain
// at color boundaries. The scanner doesn't use brightness to carry any bits.
static int symbol(RGB c, int *score) {
  static const int hues[8] = {347, 25, 49, 158, 191, 230, 264, 312};
  int max = high(c.r, high(c.g, c.b));
  int delta = max - low(c.r, low(c.g, c.b));
  if (!colored(c))
    return -1;
  int h = max == c.r   ? 60 * (c.g - c.b) / delta
          : max == c.g ? 120 + 60 * (c.b - c.r) / delta
                       : 240 + 60 * (c.r - c.g) / delta;
  if (h < 0)
    h += 360;
  int nearest = 360, second = 360, idx = -1;
  for (int i = 0; i < 8; i++) {
    int d = magnitude(h - hues[i]);
    d = low(d, 360 - d);
    if (d < nearest) {
      second = nearest;
      nearest = d;
      idx = i;
    } else if (d < second)
      second = d;
  }
  if (nearest > 22 || second - nearest < 4)
    return -1;
  *score += nearest;
  return idx;
}
// Match seven patches with uniform interiors and two empty cutouts. Vary the
// roll in 5-degree increments. Box dimensions also compensate for
// foreshortening.
static int probe(const Frame *im, int x0, int y0, int x1, int y1,
                 uint32_t *word) {
  static const int dx[9] = {-1, -1, -1, 1, 1, 1, 0, 0, 0};
  static const int dy[9] = {-1, 0, 1, -1, 0, 1, 0, -1, 1};
  int w = (x1 - x0 + 1) * im->side / SIDE, h = (y1 - y0 + 1) * im->side / SIDE;
  int x = (x0 + x1 + 1) * im->side / (2 * SIDE),
      y = (y0 + y1 + 1) * im->side / (2 * SIDE);
  // The tilted front plane is offset from the silhouette. Aim inside its
  // colored caps while keeping the cutout probes centered through the depth.
  int best = 155, found = 0;
  for (int roll = -36; roll <= 36; roll += 9) {
    int scale = 112 + magnitude(roll) * 3 / 4, score = magnitude(roll) / 4;
    uint32_t v = 0;
    for (int k = 8; k >= 0; k--) {
      int u = x - (k > 6 ? 0 : w / 16) +
              w * (100 * dx[k] - roll * dy[k]) / (3 * scale),
          t = y + (k > 6 ? 0 : h / 18) +
              h * (100 * dy[k] + roll * dx[k]) / (3 * scale);
      int rx = high(1, w / 28), ry = high(1, h / 28);
      if (u < rx || u >= im->side - rx || t < ry || t >= im->side - ry)
        break;
      int count = 0;
      RGB avg = {0, 0, 0};
      for (int i = -1; i <= 1; i++)
        for (int j = -1; j <= 1; j++) {
          RGB p = pixel(im, u + i * rx, t + j * ry);
          if (colored(p)) {
            avg.r += p.r;
            avg.g += p.g;
            avg.b += p.b;
            count++;
          }
        }
      if (k > 6) {
        if (count > 6)
          break;
        score += count * 4;
        continue;
      }
      if (count < 7)
        break;
      avg.r /= count;
      avg.g /= count;
      avg.b /= count;
      score += 5 * (9 - count);
      int shade = symbol(avg, &score);
      if (shade < 0 || score >= best)
        break;
      v = (v << 3) | (unsigned)shade;
      if (k == 0) {
        *word = v;
        found = 1;
        best = score;
      }
    }
  }
  return found;
}
static int locate(const Frame *im, uint32_t *word) {
  uint8_t mask[PIXELS];
  uint16_t queue[PIXELS];
  int step[SIDE];
  for (int i = 0; i < SIDE; i++)
    step[i] = (2 * i + 1) * im->side / (2 * SIDE);
  for (int y = 0; y < SIDE; y++)
    for (int x = 0; x < SIDE; x++)
      mask[y * SIDE + x] = (uint8_t)colored(pixel(im, step[x], step[y]));
  int seen = 0;
  for (int i = 0; i < PIXELS; i++)
    if (mask[i]) {
      int head = 0, tail = 1, x0 = SIDE, x1 = 0, y0 = SIDE, y1 = 0;
      queue[0] = (uint16_t)i;
      mask[i] = 0;
      while (head < tail) {
        int pos = queue[head++], x = pos % SIDE, y = pos / SIDE;
        x0 = low(x0, x);
        x1 = high(x1, x);
        y0 = low(y0, y);
        y1 = high(y1, y);
        for (int b = high(0, y - 3); b <= low(SIDE - 1, y + 3); b++)
          for (int a = high(0, x - 3); a <= low(SIDE - 1, x + 3); a++) {
            int p = b * SIDE + a;
            if (mask[p]) {
              mask[p] = 0;
              queue[tail++] = (uint16_t)p;
            }
          }
      }
      int w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (x0 < 1 || y0 < 1 || x1 >= SIDE - 1 || y1 >= SIDE - 1 || w < 14 ||
          h < 14 || w * 10 > 15 * h || h * 10 > 15 * w || tail * 4 < w * h ||
          tail * 100 > w * h * 96)
        continue;
      if (probe(im, x0, y0, x1, y1, word) && ++seen > 1)
        return 0;
    }
  return seen;
}

static uint16_t checksum(uint64_t prefix) {
  uint16_t crc = 0xffff;
  for (int bit = 59; bit >= 0; bit--) {
    int mix = (int)((prefix >> bit) & 1) ^ (crc >> 15);
    crc = (uint16_t)((crc << 1) ^ (mix ? 0x1021 : 0));
  }
  return crc;
}
void happy_prism_reset(HappyPrismScanner *s) {
  if (s)
    memset(s, 0, sizeof(*s));
}
static int progress(const HappyPrismScanner *s) {
  int bits = s->mask;
  return low(3, (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) +
                    ((bits >> 3) & 1));
}
int happy_prism_scan(HappyPrismScanner *s, int64_t now, int width, int height,
                     int rotation, int format, const uint8_t *plane,
                     int row_stride, const uint8_t *u, const uint8_t *v,
                     int uv_stride, int uv_pixel_stride, char out[11]) {
  if (out)
    out[0] = 0;
  if (!s || !out || !plane || now < 0 || width < 48 || height < 48 ||
      width > 16384 || height > 16384 || rotation < 0 || rotation > 270 ||
      rotation % 90 || format < 0 || format > 2 || row_stride > 100000 ||
      row_stride < width * (format == 2 ? 1 : 4))
    return 0;
  if (format == 2 && (!u || !v || uv_pixel_stride < 1 || uv_pixel_stride > 4 ||
                      uv_stride < ((width - 1) / 2) * uv_pixel_stride + 1 ||
                      uv_stride > 100000))
    return 0;
  if (now < s->last_ms || now - s->last_ms > 1600 ||
      (s->mask && now - s->started_ms > 14500))
    happy_prism_reset(s);
  if (now - s->last_ms > 350)
    s->evidence = 0;
  s->last_ms = now;
  Frame frame = {plane,
                 u,
                 v,
                 width,
                 height,
                 row_stride,
                 uv_stride,
                 uv_pixel_stride,
                 rotation,
                 format,
                 low(width, height)};
  uint32_t word = 0;
  if (!locate(&frame, &word)) {
    s->evidence = 0;
    return progress(s);
  }
  if (!s->evidence || word != s->candidate) {
    s->candidate_ms = now;
    s->candidate = word;
    s->evidence = 1;
    return progress(s);
  }
  if (s->evidence < 3)
    s->evidence++;
  if (s->evidence < 3 || now - s->candidate_ms < 110)
    return progress(s);
  // The center tile's high two bits label a page. Its low bit and the
  // bottom right tile carry four bits of a CRC over all four 15-bit chunks.
  int page = (int)(word >> 19);
  if (!s->mask)
    s->started_ms = now;
  s->page[page] = word & 0x7ffff;
  s->mask |= 1 << page;
  if (s->mask != 15)
    return progress(s);
  uint64_t value = 0;
  uint16_t crc = 0;
  for (int j = 0; j < 4; j++) {
    value = (value << 15) | (s->page[j] & 0x7fff);
    crc = (uint16_t)((crc << 4) | (s->page[j] >> 15));
  }
  // Overwrite a bad page on its next turn. Never guess a correction.
  if (checksum(value) != crc)
    return progress(s);
  static const char alphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (int j = 0; j < 10; j++)
    out[j] = alphabet[(value >> (54 - 6 * j)) & 63];
  out[10] = 0;
  happy_prism_reset(s);
  return 4;
}

// A partial read can only wake the display. Require page zero to still be
// in view, so moving away from a screen cannot trigger stale wake requests.
int happy_prism_wake(const HappyPrismScanner *s) {
  return s && (s->mask & 1) && s->evidence >= 3 && s->candidate == s->page[0]
             ? (int)s->page[0]
             : -1;
}
