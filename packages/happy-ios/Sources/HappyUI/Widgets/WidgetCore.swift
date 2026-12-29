#if canImport(UIKit)
import Foundation

// Package.swift links the widget core only when happy-cluster's clients/widget-core/build-ios.sh
// has built it into packages/happy-widget-core.
#if canImport(HappyWidgetCore)
import HappyWidgetCore
#else
#warning("Widget scripts are left out: widgets show only what the server drew. Run clients/widget-core/build-ios.sh --into <this checkout> in happy-cluster, then resolve packages again (xcodegen, or File › Packages › Reset Package Caches).")
#endif

/// One running script, as `WidgetScripts` drives it: the widget core's
/// thread, or a test's stand-in.
protocol WidgetProgram: Sendable {
    func tap(_ handler: Int64)
    func setPaused(_ paused: Bool)
    /// Ends the script and its thread.
    func close()
}

/// Starts a script after its server's preamble. What it draws, as render JSON (and the sidebar's own,
/// where the card differs there), and its errors are told
/// on the script's own thread.
typealias WidgetProgramStart = @Sendable (_ preamble: String, _ code: String, _ ui: String?, _ images: String?,
                                          _ onRender: @escaping @Sendable (_ card: String, _ sidebar: String?) -> Void,
                                          _ onError: @escaping @Sendable (String) -> Void) -> any WidgetProgram

enum WidgetCore {
    /// The widget core; nil in a build without it.
    static var start: WidgetProgramStart? {
        #if canImport(HappyWidgetCore)
        return { preamble, code, ui, images, onRender, onError in
            Program(thread: WidgetThread.start(preamble: preamble, code: code, ui: ui, images: images, listener: Listener(onRender: onRender, onError: onError)))
        }
        #else
        return nil
        #endif
    }

    #if canImport(HappyWidgetCore)
    private struct Program: WidgetProgram {
        let thread: WidgetThread
        func tap(_ handler: Int64) { thread.tap(handler: handler) }
        func setPaused(_ paused: Bool) { thread.setPaused(paused: paused) }
        func close() { thread.close() }
    }

    private final class Listener: WidgetListener {
        private let render: @Sendable (String, String?) -> Void
        private let error: @Sendable (String) -> Void

        init(onRender: @escaping @Sendable (String, String?) -> Void, onError: @escaping @Sendable (String) -> Void) {
            render = onRender
            error = onError
        }

        func onRender(render: String, sidebar: String?) { self.render(render, sidebar) }
        func onError(message: String) { error(message) }
    }
    #endif
}
#endif
