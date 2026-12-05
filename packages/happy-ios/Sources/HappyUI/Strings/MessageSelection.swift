import HappyCore

extension Strings {
    /// A lifted message's menu and its selection's menu, in iOS's own
    /// words as Telegram words them (happy-app has no keys for them). Copy
    /// is `common.copy`.
    enum MessageSelection {
        private static let translations: [String: [String]] = [
            "en": ["Select", "Select All", "Share", "Copy Selection", "Copy Command", "Copy Response"],
            "ru": ["Выбрать", "Выбрать все", "Поделиться", "Копировать выделенное", "Копировать команду", "Копировать ответ"],
            "pl": ["Zaznacz", "Zaznacz wszystko", "Udostępnij", "Kopiuj zaznaczenie", "Kopiuj polecenie", "Kopiuj odpowiedź"],
            "es": ["Seleccionar", "Seleccionar todo", "Compartir", "Copiar selección", "Copiar comando", "Copiar respuesta"],
            "it": ["Seleziona", "Seleziona tutto", "Condividi", "Copia selezione", "Copia comando", "Copia risposta"],
            "pt": ["Selecionar", "Selecionar tudo", "Compartilhar", "Copiar seleção", "Copiar comando", "Copiar resposta"],
            "ca": ["Selecciona", "Selecciona-ho tot", "Comparteix", "Copia la selecció", "Copia l'ordre", "Copia la resposta"],
            "zh-Hans": ["选择", "全选", "分享", "拷贝所选内容", "拷贝命令", "拷贝回复"],
            "zh-Hant": ["選取", "全選", "分享", "拷貝所選內容", "拷貝指令", "拷貝回覆"],
            "ja": ["選択", "すべてを選択", "共有", "選択部分をコピー", "コマンドをコピー", "返答をコピー"],
        ]

        private static var words: [String] { translations[AppLocalization.language] ?? translations["en"]! }
        static var select: String { words[0] }
        static var selectAll: String { words[1] }
        static var share: String { words[2] }
        /// The selection's own copy: what is selected, as drawn.
        static var copySelection: String { words[3] }
        /// A code block's text, exactly as it stands between its fences.
        static var copyCommand: String { words[4] }
        /// An agent's whole message, exactly as it came.
        static var copyResponse: String { words[5] }
    }
}
