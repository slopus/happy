#ifndef HAPPY_PRISM_H
#define HAPPY_PRISM_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// One per scan, zero-initialize or reset. Serial, non-blocking. No retained
// image data.
typedef struct {
  uint32_t page[4];
  uint32_t candidate;
  int64_t started_ms, candidate_ms, last_ms;
  int evidence, mask;
} HappyPrismScanner;
// Anonymous animation hint only. A stable first face never identifies or claims a request.
int happy_prism_wake(const HappyPrismScanner *scanner);
void happy_prism_reset(HappyPrismScanner *scanner);
// Pack pixels as BGRA (format 0), RGBA (1), or YUV_420_888 (2, pass Y,U,V
// planes). Supply a centered, even-aligned ROI or the entire frame. rotation is
// clockwise degrees to upright (0, 90, 180, 270). Use monotonic milliseconds.
// No camera mirroring. Returns 0..3 for the number of pages seen or 4 for a
// complete prefix in out[11] (ten base64url characters and NUL). Only a 4
// should trigger a relay lookup.
int happy_prism_scan(HappyPrismScanner *scanner, int64_t now_ms, int width,
                     int height, int rotation, int format, const uint8_t *plane,
                     int row_stride, const uint8_t *u, const uint8_t *v,
                     int uv_stride, int uv_pixel_stride, char out[11]);
#ifdef __cplusplus
}
#endif
#endif
