import Foundation
import HappyCore

extension Strings {
    /// Settings › Connection: how the account reaches its server or
    /// computer, and what went over it in the last ten minutes. A
    /// diagnostics page, in English as Data and Storage is; the link's
    /// state is the headers' own words (`HeaderStatus`).
    enum Connection {
        static var title: String { L.native_connection_title }
        static var status: String { L.native_connection_status }
        static var lastTenMinutes: String { L.native_connection_lastTenMinutes }
        static var tailcat: String { L.native_connection_tailcat }

        static var type: String { L.native_connection_type }
        static var state: String { L.native_connection_state }
        static var computer: String { L.native_connection_computer }
        static var node: String { L.native_connection_node }
        static var port: String { L.native_connection_port }
        static var relay: String { L.native_connection_relay }
        static var relayServer: String { L.native_connection_relayServer }
        static var endpoint: String { L.native_connection_endpoint }
        static var protocolTitle: String { L.native_connection_protocolTitle }
        static var engine: String { L.native_connection_engine }
        static var path: String { L.native_connection_path }
        static var server: String { L.native_connection_server }
        static var realtime: String { L.native_connection_realtime }
        static var connectedFor: String { L.native_connection_connectedFor }
        static var network: String { L.native_connection_network }

        static var sent: String { L.native_connection_sent }
        static var received: String { L.native_connection_received }
        static var requests: String { L.native_connection_requests }
        static var failed: String { L.native_connection_failed }
        static var connectionsOpened: String { L.native_connection_connectionsOpened }
        static var connectionsClosed: String { L.native_connection_connectionsClosed }
        static var webSocketsOpened: String { L.native_connection_webSocketsOpened }
        static var webSocketsClosed: String { L.native_connection_webSocketsClosed }
        static var eventStreamsOpened: String { L.native_connection_eventStreamsOpened }
        static var eventStreamsClosed: String { L.native_connection_eventStreamsClosed }
        static var reconnects: String { L.native_connection_reconnects }
        static var latencyP50: String { L.native_connection_latencyP50 }
        static var latencyP95: String { L.native_connection_latencyP95 }
        static var bytesPerMinute: String { L.native_connection_bytesPerMinute }

        static var liveFlows: String { L.native_connection_liveFlows }
        static var closingFlows: String { L.native_connection_closingFlows }
        static var tunnels: String { L.native_connection_tunnels }
        static var lastError: String { L.native_connection_lastError }
        static var errorAge: String { L.native_connection_errorAge }
        static var none: String { L.native_connection_none }
        static var notConnected: String { L.native_connection_notConnected }
        static let dash = "—"

        static var copy: String { L.native_connection_copy }
        static var copied: String { L.native_connection_copied }
        static var copyFooter: String { L.native_connection_copyFooter }

        static var tailcatFooter: String { L.native_connection_tailcatFooter }
        static var httpConnectionsFooter: String { L.native_connection_httpConnectionsFooter }

        static func since(_ duration: String) -> String { L.native_connection_since(duration: duration) }

        // The connection in plain words, a row each.
        static var tailcatUp: String { L.native_connection_tailcatUp }
        static var happyServer: String { L.native_connection_happyServer }
        static var httpsSocketIO: String { L.native_connection_httpsSocketIO }
        static var httpSocketIO: String { L.native_connection_httpSocketIO }
        static var relayed: String { L.native_connection_relayed }
        static var direct: String { L.native_connection_direct }
        static var connecting: String { L.native_connection_connecting }

        static func traffic(_ channel: String) -> String { L.native_connection_traffic(channel: channel) }
        static func peak(_ size: String) -> String { L.native_connection_peak(size: size) }
        static func of(_ count: String, _ limit: String) -> String { L.native_connection_of(count: count, limit: limit) }
        static func ago(_ age: String) -> String { L.native_connection_ago(age: age) }
    }
}
