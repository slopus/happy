import Foundation

// The camera's own copy: happy-app hands photos and QR codes to the
// system's camera and scanner, so there is nothing of its to copy. The
// words follow the system camera's.
extension Strings {
    public enum Camera {
        /// Why the picture stopped (`AVCaptureSession.InterruptionReason`).
        public static var inUse: String { L.native_camera_inUse }
        public static var multitasking: String { L.native_camera_multitasking }
        public static var systemPressure: String { L.native_camera_systemPressure }
        public static var audio: String { L.native_camera_audio }
        public static var restricted: String { L.native_camera_restricted }
        public static var denied: String { L.native_camera_denied }
        public static var noCamera: String { L.native_camera_noCamera }
        public static var openSettings: String { L.native_camera_openSettings }

        // The buttons, as VoiceOver reads them.
        public static var close: String { L.native_camera_close }
        public static var shutter: String { L.native_camera_shutter }
        public static var flip: String { L.native_camera_flip }
        public static var flash: String { L.native_camera_flash }
        public static var flashAuto: String { L.native_camera_flashAuto }
        public static var timer: String { L.native_camera_timer }
        public static func timerSeconds(_ seconds: Int) -> String { L.native_camera_timerSeconds(seconds: seconds) }
        public static var aspect: String { L.native_camera_aspect }
        public static var grid: String { L.native_camera_grid }
        public static var on: String { L.native_camera_on }
        public static var off: String { L.native_camera_off }
        public static func lens(_ label: String) -> String { L.native_camera_lens(label: label) }
        public static var preview: String { L.native_camera_preview }
        public static var previewHint: String { L.native_camera_previewHint }

        /// The long press's hold.
        public static var locked: String { L.native_camera_locked }

        // The review.
        public static var retake: String { L.native_camera_retake }
        public static var usePhoto: String { L.native_camera_usePhoto }
        public static var photo: String { L.native_camera_photo }
    }
}
