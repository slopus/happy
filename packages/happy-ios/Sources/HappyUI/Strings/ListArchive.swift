import HappyCore

extension Strings {
    /// Archiving from the person's list (`ListArchive`): out of the list,
    /// still running, and back from the Archived section. happy-app has no
    /// keys for them, so each language is here, as `MessageSelection`'s are.
    enum ListArchive {
        private static let translations: [String: [String]] = [
            "en": ["Archive", "Restore", "Archived", "Archive Selected", "More"],
            "ru": ["Архивировать", "Восстановить", "Архив", "Архивировать выбранные", "Ещё"],
            "pl": ["Archiwizuj", "Przywróć", "Zarchiwizowane", "Archiwizuj zaznaczone", "Więcej"],
            "es": ["Archivar", "Restaurar", "Archivadas", "Archivar seleccionadas", "Más"],
            "it": ["Archivia", "Ripristina", "Archiviate", "Archivia selezionate", "Altro"],
            "pt": ["Arquivar", "Restaurar", "Arquivadas", "Arquivar selecionadas", "Mais"],
            "ca": ["Arxiva", "Restaura", "Arxivades", "Arxiva les seleccionades", "Més"],
            "zh-Hans": ["归档", "恢复", "已归档", "归档所选项", "更多"],
            "zh-Hant": ["封存", "復原", "已封存", "封存所選項目", "更多"],
            "ja": ["アーカイブ", "復元", "アーカイブ済み", "選択項目をアーカイブ", "その他"],
        ]

        private static var words: [String] { translations[AppLocalization.language] ?? translations["en"]! }
        /// Out of the list, still running.
        static var archive: String { words[0] }
        /// Back on the list.
        static var restore: String { words[1] }
        /// The section's heading, with how many can come back.
        static func archived(_ count: Int) -> String { "\(words[2]) · \(count)" }
        static var archiveSelected: String { words[3] }
        /// The conversation's actions, behind its "···".
        static var more: String { words[4] }
        /// Stops picking rows.
        static var cancel: String { localized("common.cancel", "Cancel") }
    }
}
