#include "HappyPrism.h"
#include <jni.h>

// Each direct slice starts at the crop's first sample and ends at the
// plane's limit. The final row need not have trailing padding.
static const uint8_t *plane(JNIEnv *env, jobject buffer, int width, int height,
                            int row_stride, int step) {
    if (!buffer || row_stride <= 0 || row_stride > 100000 || step < 1 || step > 4)
        return NULL;
    int row = (width - 1) * step + 1;
    if (row_stride < row || (*env)->GetDirectBufferCapacity(env, buffer) <
            (jlong)(height - 1) * row_stride + row)
        return NULL;
    return (*env)->GetDirectBufferAddress(env, buffer);
}

JNIEXPORT jint JNICALL Java_com_slopus_happy_ui_connect_PrismDecoder_stateSize(
        JNIEnv *env, jobject self) {
    (void)env;
    (void)self;
    return sizeof(HappyPrismScanner);
}

JNIEXPORT jint JNICALL Java_com_slopus_happy_ui_connect_PrismDecoder_scan(
        JNIEnv *env, jobject self, jbyteArray state, jlong now, jint width, jint height,
        jint rotation, jobject y, jint stride, jobject u, jobject v, jint uv_stride,
        jint uv_step, jbyteArray prefix, jintArray wake) {
    (void)self;
    HappyPrismScanner scanner;
    char out[11];
    if (!state || !prefix || !wake || (*env)->GetArrayLength(env, wake) != 1 ||
        (*env)->GetArrayLength(env, state) != sizeof(scanner) ||
        (*env)->GetArrayLength(env, prefix) != 10 || width < 48 || width > 16384 ||
        height < 48 || height > 16384 || (width & 1) || (height & 1))
        return 0;
    const uint8_t *luma = plane(env, y, width, height, stride, 1);
    const uint8_t *cb = plane(env, u, width / 2, height / 2, uv_stride, uv_step);
    const uint8_t *cr = plane(env, v, width / 2, height / 2, uv_stride, uv_step);
    if (!luma || !cb || !cr)
        return 0;

    // Only the small per-scan state crosses calls. No heap handles or frame
    // references need to outlive the analyzer's synchronous use of the image.
    (*env)->GetByteArrayRegion(env, state, 0, sizeof(scanner), (jbyte *)&scanner);
    int pages = happy_prism_scan(&scanner, now, width, height, rotation, 2,
                                 luma, stride, cb, cr, uv_stride, uv_step, out);
    (*env)->SetByteArrayRegion(env, state, 0, sizeof(scanner), (const jbyte *)&scanner);
    if (pages == 4) {
        (*env)->SetByteArrayRegion(env, prefix, 0, 10, (const jbyte *)out);
    } else if (pages > 0) {
        jint face = happy_prism_wake(&scanner);
        (*env)->SetIntArrayRegion(env, wake, 0, 1, &face);
    }
    return pages;
}
