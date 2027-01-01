#pragma once
#include <stdint.h>
#include <stddef.h>

void hb_event(uint32_t kind, double width, double height, double x, double y, double dx, double dy, double now_ms, uint32_t flags, uint32_t id, uint32_t status, const uint8_t *text, size_t len);
void hb_draw(void);

#ifdef __OBJC__
void hb_preferences_preload(void (^ready)(void));
void hb_preferences_flush(void (^done)(void));
#endif

#if HB_QA
uint32_t hb_frame_enabled(void);
void hb_frame(const uint8_t *json, size_t len);
#endif

void hb_rect(double x, double y, double w, double h, double radius, uint32_t color);
void hb_stroke(double x, double y, double w, double h, double radius, double line_width, uint32_t color);
void hb_line(double x1, double y1, double x2, double y2, double line_width, uint32_t color);
void hb_text(const uint8_t *value, size_t len, double x, double y, double size, uint32_t weight, uint32_t color, uint32_t font);
double hb_measure(const uint8_t *value, size_t len, double size, uint32_t weight, uint32_t font);
void hb_image(const uint8_t *path, size_t len, double x, double y, double w, double h, double alpha);
uint32_t hb_avatar_prepare(const uint8_t *url, size_t url_len, const uint8_t *token, size_t token_len);
void hb_frame_next(void);
void hb_damage(double x, double y, double w, double h);
uint32_t hb_capture(uint32_t active);
void hb_title(const uint8_t *value, size_t len);
void hb_ramp_text(const uint8_t *value, size_t len, double x, double y, double size, uint32_t weight, uint32_t color, uint32_t font, double center, double radius, uint32_t highlight, double fade_start, double fade_end);
uint32_t hb_preload_pending(void);
void hb_generated_enabled(uint32_t enabled);
uint32_t hb_generated(uint32_t index, double x, double y, double side);
uint32_t hb_grain(double width, double height, double scale, double seconds, uint32_t base, uint32_t c0, uint32_t c1, uint32_t c2, uint32_t c3);
void hb_preload(const uint8_t *path, size_t len, double w, double h, double scale);
void hb_shadow(double x, double y, double w, double h, double radius, double dx, double dy, double blur, uint32_t color);
void hb_gradient(double x, double y, double w, double h, double x1, double y1, double x2, double y2, uint32_t from_color, uint32_t to_color);
void hb_sweep(double x, double y, double w, double h, double x1, double y1, double x2, double y2, uint32_t base_color, uint32_t peak_color);
void hb_layer(double x, double y, double scale, double alpha);
void hb_round_clip(double x, double y, double w, double h, double radius);
uint32_t hb_profile_patch(const uint8_t *url, size_t un, const uint8_t *token, size_t tn,
                          const uint8_t *version, size_t vn, const uint8_t *body, size_t bn);
uint32_t hb_avatar_prepare_scoped(const uint8_t *url, size_t url_len, const uint8_t *token, size_t token_len,
                                  const uint8_t *account, size_t account_len, const uint8_t *scope, size_t scope_len,
                                  const uint8_t *revision, size_t revision_len, uint32_t only_local);
uint32_t hb_avatar_state(uint32_t handle);
uint32_t hb_avatar_thumb(uint32_t handle, const uint8_t *value, size_t len);
void hb_avatar_release(uint32_t handle);
uint32_t hb_avatar(uint32_t handle, double x, double y, double size, double radius);
void hb_clip(double x, double y, double w, double h);
void hb_restore(void);
void hb_cursor(uint32_t kind);
void hb_invalidate(void);

uint32_t hb_request(uint32_t mode, const uint8_t *method, size_t method_len, const uint8_t *url, size_t url_len, const uint8_t *token, size_t token_len, const uint8_t *body, size_t body_len); // mode 0 JSON, 1 urlencoded, 2 SSE
void hb_cancel(uint32_t id);
uint32_t hb_load(uint32_t secret, const uint8_t *key, size_t key_len, uint8_t *out, size_t capacity); // return total bytes, write iff capacity enough
uint32_t hb_store(uint32_t secret, const uint8_t *key, size_t key_len, const uint8_t *value, size_t value_len);
uint32_t hb_remove(uint32_t secret, const uint8_t *key, size_t len);
uint32_t hb_random(uint8_t *out, size_t capacity); // return 1 on success, raw bytes
double hb_wall_ms(void);
uint32_t hb_open(const uint8_t *url, size_t len);
uint32_t hb_authorize(const uint8_t *url, size_t url_len, const uint8_t *callback, size_t callback_len); // ASWebAuthenticationSession on Mac, approved web flow pending
uint32_t hb_digest(const uint8_t *value, size_t len); // async SHA256 -> base64url no padding for PKCE

void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *text, size_t text_len);

// Keep the opaque handle private to this application instance. Zero reads it.
uint64_t hb_slot(uint64_t value);
void hb_wake(uint32_t delay_ms);

uint32_t hb_clipboard(const uint8_t *text, size_t len);
uint32_t hb_clipboard_id(void);
// A nonzero return schedules exactly one ClipboardResult (22) with this id.
uint32_t hb_clipboard_request(const uint8_t *text, size_t len, uint32_t id);
uint32_t hb_origin(uint8_t *out, size_t capacity);
uint32_t hb_language(uint8_t *out, size_t capacity);
uint32_t hb_bind_signal(const uint8_t *value, size_t len);
uint32_t hb_navigate(const uint8_t *url, size_t len);
uint32_t hb_local(uint32_t op, const uint8_t *account, size_t account_len,
                  const uint8_t *scope, size_t scope_len, const uint8_t *key,
                  size_t key_len, const uint8_t *value, size_t value_len);
uint32_t hb_secret(uint32_t op, const uint8_t *key, size_t key_len, const uint8_t *value, size_t value_len);

void hb_drag(void);
void hb_tracked_text(const uint8_t *value, size_t len, double x, double y, double size, uint32_t weight, uint32_t color, uint32_t font, double tracking);
double hb_tracked_measure(const uint8_t *value, size_t len, double size, uint32_t weight, uint32_t font, double tracking);
