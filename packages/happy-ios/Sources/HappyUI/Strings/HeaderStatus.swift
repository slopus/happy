import Foundation
import HappyCore

extension Strings {
    /// Native header copy, shared by home and chat. Every shipped language
    /// has the same states; activity is shown only once the link is online.
    enum HeaderStatus {
        /// Telegram's: "updating…" while it catches up, "connecting…" while it
        /// reaches the server, "waiting for network…" with no way out at all;
        /// "agent restarting…" while the computer's daemon drains to restart;
        /// "Wi-Fi needs sign-in" or "network blocking Happy" when the
        /// network check found what keeps the link away (`Connectivity`).
        typealias State = LinkState

        static let translations: [String: [String]] = [
            "en": ["online", "updating…", "connecting…", "Thinking", "Working", "Waiting for your answer", "waiting for network…", "agent restarting…", "Wi-Fi needs sign-in", "network blocking Happy"],
            "ru": ["в сети", "синхронизация…", "подключение…", "Думает", "Работает", "Ждёт вашего ответа", "ожидание сети…", "агент перезапускается…", "Wi-Fi требует входа", "сеть блокирует Happy"],
            "pl": ["online", "synchronizacja…", "łączenie…", "Myśli", "Pracuje", "Czeka na Twoją odpowiedź", "oczekiwanie na sieć…", "restart agenta…", "Wi-Fi wymaga logowania", "sieć blokuje Happy"],
            "es": ["en línea", "sincronizando…", "conectando…", "Pensando", "Trabajando", "Esperando tu respuesta", "esperando red…", "reiniciando el agente…", "el Wi-Fi pide iniciar sesión", "la red bloquea Happy"],
            "it": ["online", "sincronizzazione…", "connessione…", "Sta pensando", "Al lavoro", "In attesa della tua risposta", "in attesa di rete…", "riavvio dell'agente…", "il Wi-Fi richiede l'accesso", "la rete blocca Happy"],
            "pt": ["online", "sincronizando…", "conectando…", "Pensando", "Trabalhando", "Aguardando sua resposta", "aguardando rede…", "reiniciando o agente…", "o Wi-Fi pede login", "a rede bloqueia o Happy"],
            "ca": ["en línia", "sincronitzant…", "connectant…", "Pensant", "Treballant", "Esperant la teva resposta", "esperant la xarxa…", "reiniciant l'agent…", "la Wi-Fi demana iniciar sessió", "la xarxa bloqueja Happy"],
            "zh-Hans": ["在线", "同步中…", "连接中…", "思考中", "工作中", "等待你的回答", "等待网络…", "Agent 重启中…", "Wi-Fi 需要登录", "网络阻止了 Happy"],
            "zh-Hant": ["在線", "同步中…", "連線中…", "思考中", "工作中", "等待你的回答", "等待網路…", "Agent 重新啟動中…", "Wi-Fi 需要登入", "網路封鎖了 Happy"],
            "ja": ["オンライン", "同期中…", "接続中…", "思考中", "作業中", "あなたの回答を待っています", "ネットワーク待機中…", "エージェント再起動中…", "Wi-Fi のサインインが必要", "ネットワークが Happy をブロック中"],
        ]

        static var all: [String] { translations[AppLocalization.language] ?? translations["en"]! }
        static func text(_ state: State) -> String { all[index(state)] }

        private static func index(_ state: State) -> Int {
            switch state {
            case .online: 0
            case .syncing: 1
            case .connecting: 2
            case .waitingForNetwork: 6
            case .restarting: 7
            case .captivePortal: 8
            case .networkBlocked: 9
            }
        }

        /// The link on its way somewhere: said with the spinner before it.
        static func spins(_ state: State) -> Bool {
            state == .syncing || state == .connecting || state == .restarting || state.isNetworkProblem
        }

        /// The words said with the spinner, in the screens' language.
        static var spinning: [String] { State.allCases.filter { spins($0) }.map { text($0) } }

        /// What home's title says in the account's name's place, the same
        /// words begun with a capital as a title is ("Connecting…"); nil
        /// while the name stands.
        static func title(_ state: State) -> String? {
            guard spins(state) else { return nil }
            let text = text(state)
            let locale = Locale(identifier: AppLocalization.language)
            return text.prefix(1).uppercased(with: locale) + text.dropFirst()
        }
        static func text(_ state: State, activity: Activity?, loaded: Bool) -> String {
            guard state == .online else { return text(state) }
            guard loaded else { return text(.syncing) }
            guard let activity else { return text(.online) }
            return switch activity.phase {
            case .thinking, .waitingForModel: all[3]
            case .awaitingAnswer: all[5]
            default: all[4]
            }
        }
    }
}