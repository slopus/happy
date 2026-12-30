#if canImport(UIKit)
import WebKit

/// Web pages in the app never reach the phone's location themselves: since
/// the app may ask for it (`DeviceLocationSharing`), WebKit would let a
/// page raise iOS's prompt. `navigator.geolocation` answers as denied, in
/// every frame. An artifact or a Space reads what the person shares from
/// the server (`happy.environment`).
@MainActor
enum PageGeolocation {
    static let script = """
    (() => {
        const geolocation = window.Geolocation?.prototype;
        if (!geolocation) return;
        const deny = (_, failed) => {
            if (typeof failed !== 'function') return;
            setTimeout(() => failed({code: 1, message: 'Location is off in Happy pages', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3}), 0);
        };
        Object.defineProperty(geolocation, 'getCurrentPosition', {value: deny, writable: false, configurable: false});
        Object.defineProperty(geolocation, 'watchPosition', {value: (done, failed) => { deny(done, failed); return 0; }, writable: false, configurable: false});
    })();
    """

    /// Again after `removeAllUserScripts`, which takes it out too.
    static func deny(in content: WKUserContentController) {
        content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
}
#endif
