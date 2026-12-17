LOCAL_PATH := $(call my-dir)
PRISM := ../../../../../happy-prism/Sources/HappyPrism

include $(CLEAR_VARS)
LOCAL_MODULE := happy_prism
LOCAL_SRC_FILES := prism_jni.c $(PRISM)/HappyPrism.c
LOCAL_C_INCLUDES := $(LOCAL_PATH)/$(PRISM)/include
LOCAL_CFLAGS := -std=c11 -Wall -Wextra -fvisibility=hidden
include $(BUILD_SHARED_LIBRARY)
