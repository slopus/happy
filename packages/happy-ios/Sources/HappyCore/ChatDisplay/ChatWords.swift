import Foundation

/// The chat's rows' words and the message screen's, in one language: what
/// happy-app reads there with `t('key')`, under that key. The rows are
/// planned off the main thread, where the screens' language
/// (`AppLocalization`) is never read, so a screen makes its words when it is
/// built and hands them to its derivation with its other inputs; a row says
/// its words in the language it was planned in.
///
/// English is written beside each key, as `localized` keeps it, so English
/// never decodes a catalog; `ChatWordsTests` holds it to _default.ts's. Text
/// happy-app writes out as a literal stays English where it is drawn, with
/// the file it comes from. Citations are to happy-app's `sources/`.
public struct ChatWords: Equatable, Sendable {
    /// The language the words are in.
    public let language: String
    private let text: any AppText

    /// `language`'s words.
    public init(language: String) {
        self.init(catalog: TranslationCatalog.catalog(for: language))
    }

    /// A catalog, such as the screens' own (`AppLocalization.screens`), on
    /// any thread; nil is English.
    public init(catalog: TranslationCatalog?) {
        text = catalog?.text ?? EnglishText()
        language = text.language
    }

    public static let english = ChatWords(catalog: nil)

    /// The catalogs are compiled in, so a language always has the same words.
    public static func == (lhs: ChatWords, rhs: ChatWords) -> Bool {
        lhs.language == rhs.language
    }

    // MARK: Messages (components/MessageView.tsx)

    /// message.switchedToMode (334)
    public func switchedToMode(_ mode: String) -> String {
        text.message_switchedToMode(mode: mode)
    }
    /// message.unknownEvent (365)
    public var unknownEvent: String { text.message_unknownEvent }
    /// message.usageLimitUntil (358)
    public func usageLimitUntil(_ time: String) -> String {
        text.message_usageLimitUntil(time: time)
    }
    /// message.unknownTime (351)
    public var unknownTime: String { text.message_unknownTime }
    /// message.sentAsGoal (222)
    public var sentAsGoal: String { text.message_sentAsGoal }
    /// message.sendsAfterThisTurn (115)
    public var sendsAfterThisTurn: String { text.message_sendsAfterThisTurn }
    /// message.sending (115)
    public var sending: String { text.message_sending }
    /// message.sendFailed (113)
    public func sendFailed(_ reason: String) -> String {
        text.message_sendFailed(reason: reason)
    }

    // MARK: Work groups

    /// toolGroup.ran, .edited, .read, .searched, .fetched, .ranTask
    /// (utils/toolDisplay.ts 321-332): what an activity row starts with.
    public var toolActions: ToolActionWords {
        ToolActionWords(
            ran: text.toolGroup_ran,
            edited: text.toolGroup_edited,
            read: text.toolGroup_read,
            searched: text.toolGroup_searched,
            fetched: text.toolGroup_fetched,
            ranTask: text.toolGroup_ranTask
        )
    }
    /// toolGroup.workedFor (components/AgentWorkGroupHeader.tsx 40)
    public func workedFor(_ duration: String) -> String {
        text.toolGroup_workedFor(duration: duration)
    }
    /// toolGroup.hide (components/AgentWorkGroupHeader.tsx 39)
    public var hide: String { text.toolGroup_hide }

    // MARK: Markdown

    /// markdown.codeCopied (components/markdown/MarkdownView.tsx 175)
    public var codeCopied: String { text.markdown_codeCopied }
    /// markdown.copyFailed (components/markdown/MarkdownView.tsx 178)
    public var copyFailed: String { text.markdown_copyFailed }
    /// markdown.mermaidRenderFailed (components/markdown/MermaidRenderer.tsx 65)
    public var mermaidRenderFailed: String { text.markdown_mermaidRenderFailed }

    // MARK: Tools (components/tools)

    /// toolView.input (ToolView.tsx 296, views/BashViewFull.tsx 36)
    public var input: String { text.toolView_input }
    /// toolView.output (ToolView.tsx 302)
    public var output: String { text.toolView_output }
    /// tools.taskView.moreTools (views/TaskView.tsx 112)
    public func moreTools(_ count: Int) -> String {
        text.tools_taskView_moreTools(count: count)
    }
    /// tools.desc.readingFile (views/CodexBashView.tsx 61)
    public func readingFile(_ file: String) -> String {
        text.tools_desc_readingFile(file: file)
    }
    /// tools.desc.writingFile (views/CodexBashView.tsx 78)
    public func writingFile(_ file: String) -> String {
        text.tools_desc_writingFile(file: file)
    }
    /// tools.askUserQuestion.submit (views/InlineQuestionForm.tsx 191)
    public var submitAnswer: String { text.tools_askUserQuestion_submit }
    /// common.message: a message screen's title (ToolHeader.tsx 18).
    public var message: String { text.common_message }

    /// tools.fullView.description (ToolFullView.tsx 49)
    public var fullDescription: String { text.tools_fullView_description }
    /// tools.fullView.inputParams (ToolFullView.tsx 59)
    public var fullInputParams: String { text.tools_fullView_inputParams }
    /// tools.fullView.output (ToolFullView.tsx 70, 111)
    public var fullOutput: String { text.tools_fullView_output }
    /// tools.fullView.error (ToolFullView.tsx 83, 109; views/BashViewFull.tsx 29)
    public var fullError: String { text.tools_fullView_error }
    /// tools.fullView.completed (ToolFullView.tsx 96)
    public var fullCompleted: String { text.tools_fullView_completed }
    /// tools.fullView.noOutput (ToolFullView.tsx 97)
    public var fullNoOutput: String { text.tools_fullView_noOutput }
    /// tools.fullView.rawJsonDevMode (ToolFullView.tsx 122)
    public var fullRawJson: String { text.tools_fullView_rawJsonDevMode }

    /// tools.multiEdit.editNumber (views/MultiEditViewFull.tsx 38)
    public func editNumber(_ index: Int, of total: Int) -> String {
        text.tools_multiEdit_editNumber(index: index, total: total)
    }
    /// tools.multiEdit.replaceAll (views/MultiEditViewFull.tsx 42)
    public var replaceAll: String { text.tools_multiEdit_replaceAll }

    /// tools.names (knownTools.tsx).
    public func name(_ name: ToolName) -> String {
        switch name {
        case .task: text.tools_names_task // 81
        case .terminal: text.tools_names_terminal // 109
        case .searchFiles: text.tools_names_searchFiles // 149
        case .search: text.tools_names_search // 161
        // Spelled out, not read (169).
        case .searchContent: "Search Content"
        case .listFiles: text.tools_names_listFiles // 202
        case .planProposal: text.tools_names_planProposal // 220
        case .readFile: text.tools_names_readFile // 244
        case .editFile: text.tools_names_editFile // 294
        case .writeFile: text.tools_names_writeFile // 345
        case .fetchUrl: text.tools_names_fetchUrl // 361
        case .readNotebook: text.tools_names_readNotebook // 390
        case .editNotebook: text.tools_names_editNotebook // 405
        case .todoList: text.tools_names_todoList // 426
        case .webSearch: text.tools_names_webSearch // 462
        case .reasoning: text.tools_names_reasoning // 556
        case .applyChanges: text.tools_names_applyChanges // 73, 739
        case .viewDiff: text.tools_names_viewDiff // 851
        case .question: text.tools_names_question // 926, 959
        }
    }

    /// A tool header's copy (knownTools.tsx).
    public func text(_ tool: ToolText) -> String {
        switch tool {
        case .literal(let string):
            string
        case .name(let name):
            self.name(name)
        case .multiEditEdits(let path, let count): // 311, 332
            text.tools_desc_multiEditEdits(path: path, count: count)
        case .modifyingMultipleFiles(let file, let count): // 52, 824
            text.tools_desc_modifyingMultipleFiles(file: file, count: count)
        case .multipleQuestions(let count): // 948
            text.tools_askUserQuestion_multipleQuestions(count: count)
        }
    }

    /// A permission button's label (PermissionFooter.tsx).
    public func permission(_ kind: PermissionButton.Kind) -> String {
        switch kind {
        case .allow, .codexAllow: text.common_yes // 439, 508
        case .allowAllEdits: text.claude_permissions_yesAllowAllEdits // 528
        case .allowEverything: text.claude_permissions_yesAllowEverything // 550
        case .allowForTool: text.claude_permissions_yesForTool // 572
        case .deny: text.claude_permissions_noTellClaude // 592
        case .codexAllowForSession: text.codex_permissions_yesForSession // 457
        case .codexAbort: text.codex_permissions_stopAndExplain // 476
        }
    }
}
