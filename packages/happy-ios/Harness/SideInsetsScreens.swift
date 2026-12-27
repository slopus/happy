#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit

/// Screens no other harness opens, for looking at them beside the system's
/// controls at a side (iPhone Duo's clock and Back button): with
/// `-screen fileExport -show <screen>` a computer's, and with
/// `-screen split -show <screen>` the seeded Happy CLI account's.
@MainActor
enum SideInsetsScreens {
    /// `connection`, `widgets`, `policies`, `policy`, `workspacePicture`,
    /// `vaultMessage`, `artifactMessage`, `artifactOpen`, `browserFailed`,
    /// `qr`, `photoColor`, `library`, `chatPreview`, `todoUndo`. False for any other.
    static func open(_ show: String, session: Session, context: AppContext, connection: String, navigation: UINavigationController, picture: Data) async -> Bool {
        func push(_ page: UIViewController) { navigation.pushViewController(page, animated: false) }
        switch show {
        case "connection": push(ConnectionViewController(context: context, source: .agent(id: connection)))
        case "widgets":
            push(WidgetsViewController(session: session))
            // After the server's own (empty) answer.
            try? await Task.sleep(for: .seconds(2))
            var home = session.home
            home.loaded = true
            home.widgets = WidgetLibrary.State(loaded: true, widgets: ["Launch countdown", "Open reviews"].map { name in
                Widget(id: name, name: name, description: "Kept up to date by the team’s agents through the day, for everyone on the server.",
                       document: GenUIRenderDocument(fallback: "Three days left: the changelog, the screenshots and a note to support are still open.", root: nil, elements: [:]), version: "1")
            })
            session.receive(home: home)
        case "policies": push(PoliciesViewController(session: session))
        case "policy":
            let list = PoliciesViewController(session: session)
            push(list)
            try? await Task.sleep(for: .seconds(1.5))
            if let policy = list.shown?.policies.first { list.open(PolicyCards.rowId(policy)) }
        case "workspacePicture":
            push(WorkspaceFileViewController(session: session, file: HappyLink.File(target: .workspace("w"), path: "assets/sunset.png"), media: .image, bytes: picture))
        case "vaultMessage":
            let entry = VaultEntry(id: "gone", surfaceId: "team-docs", parentId: nil, name: "archive.txt", kind: .file, latestVersion: 1, size: 12, sha256: "gone", mediaType: "text/plain", version: "v1")
            push(VaultPreviewViewController(session: session, surfaceId: "team-docs", vaultName: "Team docs", entry: entry))
        case "artifactMessage": push(ArtifactViewController(session: session, artifact: Artifact(id: "gone", version: 1, type: "markdown", title: "Old brief", followsLatest: true)))
        case "artifactOpen":
            let page = ArtifactViewController(session: session, artifact: Artifact(id: "gone", version: 1, type: "html", title: "Tetris", followsLatest: true))
            push(page)
            try? await Task.sleep(for: .seconds(1))
            page.showOpenButton()
        case "browserFailed": push(BrowserViewController(url: URL(string: "http://127.0.0.1:9/")!))
        case "qr": navigation.present(QRSheetViewController(name: "Studio Mac", image: nil, isAgentConnection: true), animated: false)
        case "photoColor": navigation.present(PhotoColorSheet(color: RGBA(red: 0.2, green: 0.5, blue: 0.9, alpha: 1)), animated: false)
        case "library": LibraryPicker.present(from: navigation) { _ in }
        case "chatPreview":
            // As a hold on the conversation's row in home shows it.
            try? await Task.sleep(for: .seconds(1))
            guard let window = navigation.view.window else { return true }
            let chat = ChatViewController(session: session, agentId: "harness", title: "Launch assets", spaceId: nil, intro: nil, previewing: true)
            let insets = window.safeAreaInsets
            chat.preferredContentSize = PreviewLayout.size(screen: window.bounds.size, top: insets.top, bottom: insets.bottom, sides: ChatScreenLayout.sides(size: window.bounds.size, safeArea: LayoutInsets(insets)), regular: window.traitCollection.horizontalSizeClass == .regular)
            let items = [[MenuItem(title: "Rename", icon: "pencil-outline"), MenuItem(title: "Archive", icon: "archive-outline")]]
            HoldOverlay(window: window, items: items, preview: chat, source: CGRect(x: 16, y: 200, width: window.bounds.width - 120, height: 60), snapshot: nil).present()
        case "todoUndo":
            let list = ArtifactScreens.make(session: session, artifact: Artifact(id: "todos", version: 1, type: "todo", title: "Launch checklist", followsLatest: true))
            push(list)
            try? await Task.sleep(for: .seconds(4))
            for _ in 0..<20 {
                (list as? TodoListViewController)?.undoBar.show(Strings.Todos.deleted("Write the note to support")) {}
                try? await Task.sleep(for: .seconds(4))
            }
        default: return false
        }
        return true
    }

    /// `sessionFile`, `sessionDiff`, `sessionChanges`, `newSession`,
    /// `newSessionPicker`, `newSessionSettings`, `homeDock`, `duplicate`.
    static func openLegacy(_ show: String, home: UIViewController, session: AccountSession, context: AppContext) async {
        let id = "seeded-main"
        switch show {
        case "sessionFile", "sessionDiff":
            let path = "Sources/App/LaunchPlan.swift"
            let lines = (1...40).map { "    let step\($0) = \"Run the store screenshots on every phone size, then submit both builds\"" }
            let diff = "diff --git a/\(path) b/\(path)\n--- a/\(path)\n+++ b/\(path)\n@@ -1,3 +1,4 @@\n struct LaunchPlan {\n-    var steps = [String]()\n+    var steps = [\"Freeze the release branch\", \"Run the store screenshots\"]\n+    var done = false\n }\n"
            for file in [path, SeededAccount.project + "/" + path] {
                session.fileCache.set(sessionId: id, path: file, .init(content: .init(content: "struct LaunchPlan {\n\(lines.joined(separator: "\n"))\n}\n", isBinary: false), diff: show == "sessionDiff" ? diff : nil))
            }
            home.push(.sessionFile(id: id, path: path), context: context)
            // The account is no server's: its read of the file fails, over the one kept.
            for _ in 0..<20 {
                try? await Task.sleep(for: .milliseconds(500))
                home.navigationController?.topViewController?.presentedViewController?.dismiss(animated: false)
            }
        case "sessionChanges": home.push(.sessionChanges(id: id), context: context)
        case "newSession", "newSessionPicker", "newSessionSettings":
            home.push(.newSession(machineId: nil, path: nil, prompt: nil), context: context)
            try? await Task.sleep(for: .seconds(2))
            guard show != "newSession", let page = home.navigationController?.topViewController?.view else { return }
            page.endEditing(true)
            try? await Task.sleep(for: .seconds(1))
            if show == "newSessionPicker" { all(NewSessionConfigRowView.self, in: page).first?.sendActions(for: .touchUpInside) }
            else { all(NewSessionComposerView.self, in: page).first?.settingsButton.sendActions(for: .touchUpInside) }
        case "homeDock": all(HomeDockView.self, in: home.view).first?.entryButton.sendActions(for: .touchUpInside)
        case "duplicate": home.presentDuplicateSheet(sessionId: id, context: context)
        default: print("SIDE-INSETS no screen \(show)")
        }
    }

    private static func all<V: UIView>(_ type: V.Type, in view: UIView) -> [V] {
        (view as? V).map { [$0] } ?? view.subviews.flatMap { all(type, in: $0) }
    }

    nonisolated static func answer(_ route: String) -> HTTP1Response? {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func policy(_ id: String, _ category: String, _ words: String, _ mode: String) -> String {
            #"{"id":"\#(id)","category":"\#(category)","document":{"mode":"\#(mode)","targets":{"all":true},"rules":[{"actors":["any"],"tools":{"except":["delete_repository","merge_pull_request"]},"personal":true}]},"targets":{"kind":"\#(category)","all":true},"description":"\#(words)","mode":"\#(mode)","enabled":true,"version":2,"updatedBy":{"userId":"ada","agentId":null},"updatedAt":1766000000000}"#
        }
        switch route {
        case "/v0/policies/schema":
            return ok(#"{"kinds":[{"kind":"plugin","label":"Plugins","description":"","example":{}},{"kind":"computer","label":"Computers","description":"","example":{}}],"teams":[]}"#)
        case "/v0/policies":
            return ok(#"{"policies":[\#(policy("p1", "plugin", "Everyone’s agents may use GitHub, except to delete a repository or merge a pull request.", "allow")),\#(policy("p2", "plugin", "Nobody’s agents merge pull requests on their own.", "deny")),\#(policy("c1", "computer", "Everyone may join the build Macs.", "allow"))],"ignored":[],"canChange":false}"#)
        case "/v0/artifacts/todos/todos":
            return ok(#"{"todos":[{"id":"a","artifactId":"todos","text":"Finish the changelog","status":"active","version":"1"},{"id":"b","artifactId":"todos","text":"Retake the store screenshots","status":"active","version":"1"}]}"#)
        default: return nil
        }
    }
}
#endif
