extension TranslationCatalog {
    /// What a connection that failed says of the network
    /// (`ConnectivityProblem`), in each language, under
    /// `native.connectivity.` keys. They blame the network, never Happy's
    /// servers.
    static let connectivitySources: [String: [String: String]] = [
        "en": [
            "native.connectivity.offline": "You’re offline. Happy will reconnect when you’re back online.",
            "native.connectivity.captivePortal": "This Wi-Fi needs you to sign in before Happy can connect.",
            "native.connectivity.blocked": "Your network is blocking Happy. Try cellular or another Wi-Fi, or turn off your VPN.",
            "native.connectivity.unknown": "Happy couldn’t connect. Check your internet connection and try again.",
            "native.connectivity.openPortal": "Sign In to Wi-Fi",
        ],
        "ru": [
            "native.connectivity.offline": "Нет подключения к интернету. Happy переподключится, когда сеть вернётся.",
            "native.connectivity.captivePortal": "Эта сеть Wi-Fi требует входа, прежде чем Happy сможет подключиться.",
            "native.connectivity.blocked": "Ваша сеть блокирует Happy. Попробуйте мобильную сеть или другой Wi-Fi либо отключите VPN.",
            "native.connectivity.unknown": "Happy не удалось подключиться. Проверьте подключение к интернету и попробуйте ещё раз.",
            "native.connectivity.openPortal": "Войти в Wi-Fi",
        ],
        "pl": [
            "native.connectivity.offline": "Jesteś offline. Happy połączy się ponownie, gdy wrócisz do sieci.",
            "native.connectivity.captivePortal": "Ta sieć Wi-Fi wymaga zalogowania, zanim Happy będzie mogło się połączyć.",
            "native.connectivity.blocked": "Twoja sieć blokuje Happy. Spróbuj sieci komórkowej lub innej sieci Wi-Fi albo wyłącz VPN.",
            "native.connectivity.unknown": "Happy nie mogło się połączyć. Sprawdź połączenie z internetem i spróbuj ponownie.",
            "native.connectivity.openPortal": "Zaloguj się do Wi-Fi",
        ],
        "es": [
            "native.connectivity.offline": "No tienes conexión. Happy se volverá a conectar cuando vuelvas a estar en línea.",
            "native.connectivity.captivePortal": "Este Wi-Fi te pide iniciar sesión antes de que Happy pueda conectarse.",
            "native.connectivity.blocked": "Tu red está bloqueando Happy. Prueba con datos móviles u otro Wi-Fi, o desactiva tu VPN.",
            "native.connectivity.unknown": "Happy no pudo conectarse. Revisa tu conexión a internet y vuelve a intentarlo.",
            "native.connectivity.openPortal": "Iniciar sesión en el Wi-Fi",
        ],
        "it": [
            "native.connectivity.offline": "Sei offline. Happy si ricollegherà quando tornerai online.",
            "native.connectivity.captivePortal": "Questo Wi-Fi richiede l’accesso prima che Happy possa connettersi.",
            "native.connectivity.blocked": "La tua rete sta bloccando Happy. Prova con la rete cellulare o un altro Wi-Fi, oppure disattiva la VPN.",
            "native.connectivity.unknown": "Happy non è riuscito a connettersi. Controlla la connessione a internet e riprova.",
            "native.connectivity.openPortal": "Accedi al Wi-Fi",
        ],
        "pt": [
            "native.connectivity.offline": "Você está offline. O Happy vai se reconectar quando você voltar a ficar online.",
            "native.connectivity.captivePortal": "Este Wi-Fi pede que você faça login antes que o Happy possa se conectar.",
            "native.connectivity.blocked": "Sua rede está bloqueando o Happy. Tente os dados móveis ou outro Wi-Fi, ou desative sua VPN.",
            "native.connectivity.unknown": "O Happy não conseguiu se conectar. Verifique sua conexão com a internet e tente de novo.",
            "native.connectivity.openPortal": "Fazer login no Wi-Fi",
        ],
        "ca": [
            "native.connectivity.offline": "No tens connexió. Happy es tornarà a connectar quan tornis a estar en línia.",
            "native.connectivity.captivePortal": "Aquesta Wi-Fi et demana iniciar sessió abans que Happy es pugui connectar.",
            "native.connectivity.blocked": "La teva xarxa està bloquejant Happy. Prova amb les dades mòbils o una altra Wi-Fi, o desactiva la VPN.",
            "native.connectivity.unknown": "Happy no s’ha pogut connectar. Comprova la connexió a internet i torna-ho a provar.",
            "native.connectivity.openPortal": "Inicia sessió a la Wi-Fi",
        ],
        "zh-Hans": [
            "native.connectivity.offline": "你已离线。恢复联网后，Happy 会自动重新连接。",
            "native.connectivity.captivePortal": "此 Wi-Fi 需要先登录，Happy 才能连接。",
            "native.connectivity.blocked": "你的网络阻止了 Happy。请尝试蜂窝网络或其他 Wi-Fi，或关闭 VPN。",
            "native.connectivity.unknown": "Happy 无法连接。请检查你的互联网连接，然后重试。",
            "native.connectivity.openPortal": "登录 Wi-Fi",
        ],
        "zh-Hant": [
            "native.connectivity.offline": "你已離線。恢復連線後，Happy 會自動重新連線。",
            "native.connectivity.captivePortal": "此 Wi-Fi 需要先登入，Happy 才能連線。",
            "native.connectivity.blocked": "你的網路封鎖了 Happy。請試試行動網路或其他 Wi-Fi，或關閉 VPN。",
            "native.connectivity.unknown": "Happy 無法連線。請檢查你的網際網路連線，然後再試一次。",
            "native.connectivity.openPortal": "登入 Wi-Fi",
        ],
        "ja": [
            "native.connectivity.offline": "オフラインです。オンラインに戻ると Happy は自動的に再接続します。",
            "native.connectivity.captivePortal": "この Wi-Fi では、Happy が接続する前にサインインが必要です。",
            "native.connectivity.blocked": "ネットワークが Happy をブロックしています。モバイル通信や別の Wi-Fi を試すか、VPN をオフにしてください。",
            "native.connectivity.unknown": "Happy に接続できませんでした。インターネット接続を確認して、もう一度お試しください。",
            "native.connectivity.openPortal": "Wi-Fi にサインイン",
        ],
    ]
}
