import Foundation
import XCTest
@testable import HappyCore

/// Happy Cloud's network and device, faked: each thing the runner asks
/// waits until the test answers it, in whatever order the test likes, and
/// everything done on the device is written down.
@MainActor
private final class FakeCloud: CloudFlowWork {
    typealias Server = String
    typealias Name = String
    typealias Pass = String
    typealias Account = String

    enum Asked: Equatable {
        case load
        case create(String)
        case ask(String)
        case enter(String, pass: String)
        /// Kept with the pass, under the list of this email ("-": none).
        case keep(String, pass: String, email: String)
    }

    /// Everything asked, in order, answered or not.
    private(set) var asked: [Asked] = []
    private var pending: [(what: Asked, answer: CheckedContinuation<Answer, Never>)] = []
    /// What was done on the device, in order: "open s", "signOut", "close".
    private(set) var did: [String] = []

    private func wait(_ what: Asked) async -> Answer {
        asked.append(what)
        return await withCheckedContinuation { pending.append((what, $0)) }
    }

    func load() async -> Answer { await wait(.load) }
    func create(_ name: String, ticket: Model.Ticket) async -> Answer { await wait(.create(name)) }
    func ask(_ server: String) async -> Answer { await wait(.ask(server)) }
    /// The clock each `enter` was given, by its server.
    private(set) var clocks: [String: CloudFlowClock] = [:]
    func enter(_ server: String, with pass: String, ticket: Model.Ticket, clock: CloudFlowClock) async -> Answer {
        clocks[server] = clock
        return await wait(.enter(server, pass: pass))
    }
    func keep(_ server: String, with pass: String, under home: Model.Home?, ticket: Model.Ticket) async -> Answer {
        await wait(.keep(server, pass: pass, email: home?.account ?? "-"))
    }
    func kept(_ server: String) -> Int { asked.filter { if case .keep(server, _, _) = $0 { true } else { false } }.count }
    func open(_ server: String) { did.append("open \(server)") }
    func signOut() { did.append("signOut") }
    func close() { did.append("close") }

    var waiting: [Asked] { pending.map(\.what) }

    /// Answers the oldest unanswered `what`; false when nothing asked it.
    func answer(_ what: Asked, _ result: Model.Result, why: (any Error)? = nil) -> Bool {
        guard let index = pending.firstIndex(where: { $0.what == what }) else { return false }
        pending.remove(at: index).answer.resume(returning: CloudFlowAnswer(result, why: why))
        return true
    }
}

/// The runner over the fake, with every step it took.
@MainActor
private final class Bench {
    typealias Model = FakeCloud.Model
    let cloud = FakeCloud()
    let runner: CloudFlowRunner<FakeCloud>
    private(set) var steps: [CloudFlowRunner<FakeCloud>.Step] = []

    init() {
        runner = CloudFlowRunner(work: cloud)
        runner.onStep = { [unowned self] in steps.append($0) }
    }

    var screen: Model.Screen { runner.screen }

    /// A tap, taken at once; what it asks of the network has been asked
    /// by the time this returns.
    func tap(_ event: Model.Event) async {
        let asked = cloud.asked.count
        let taken = steps.count
        runner.send(event)
        let started = steps[taken...].flatMap(\.effects).filter { $0.ticket != nil }.count
        await until { cloud.asked.count == asked + started }
    }

    func until(_ done: () -> Bool) async {
        for _ in 0..<2000 where !done() { await Task.yield() }
        for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
    }

    /// The network answers `what`, and the runner takes it: one more step.
    func answer(_ what: FakeCloud.Asked, _ result: Model.Result, why: (any Error)? = nil, file: StaticString = #filePath, line: UInt = #line) async {
        await until { cloud.waiting.contains(what) }
        let taken = steps.count
        let asked = cloud.asked.count
        guard cloud.answer(what, result, why: why) else { return XCTFail("\(what) was never asked; waiting: \(cloud.waiting)", file: file, line: line) }
        await until { steps.count > taken }
        XCTAssertGreaterThan(steps.count, taken, "the answer to \(what) never reached the flow", file: file, line: line)
        // What the answer went on to ask has been asked by now.
        let started = steps[taken...].flatMap(\.effects).filter { $0.ticket != nil }.count
        await until { cloud.asked.count == asked + started }
    }

    /// Signed in, the list on its way.
    func signIn() async {
        await tap(.opened(account: false))
        await tap(.signedIn)
    }
}

@MainActor
final class CloudFlowRunnerTests: XCTestCase {
    private typealias Model = FakeCloud.Model

    private func home(_ servers: [String], waitlist: Bool, email: String = "alex@example.com") -> Model.Home {
        Model.Home(waitlist: waitlist, servers: servers, account: email)
    }

    /// No server, the waitlist off: Create your server, made, let in, opened.
    func testAFirstServerIsMadeLetInAndOpened() async {
        let bench = Bench()
        await bench.signIn()
        XCTAssertEqual(bench.screen, .loading(0))
        await bench.answer(.load, .home(home([], waitlist: false)))
        XCTAssertEqual(bench.screen, .naming(home([], waitlist: false), problem: nil))
        XCTAssertEqual(bench.screen.form, .create)
        await bench.tap(.submitted("acme"))
        XCTAssertEqual(bench.screen.form, .create, "the form changed while its name was on its way")
        await bench.answer(.create("acme"), .created("s-acme"))
        // In the list at once: Back from here is a list that has it.
        XCTAssertEqual(bench.screen, .connecting(home(["s-acme"], waitlist: false), "s-acme", 2))
        await bench.answer(.ask("s-acme"), .admitted(.active, "pass-1"))
        XCTAssertEqual(bench.screen, .entering(home(["s-acme"], waitlist: false), "s-acme", 3))
        XCTAssertEqual(bench.cloud.did, [], "opened before the device was in")
        await bench.answer(.enter("s-acme", pass: "pass-1"), .ready)
        XCTAssertEqual(bench.screen, .entered("s-acme"))
        XCTAssertEqual(bench.cloud.did, ["open s-acme"])
        XCTAssertEqual(bench.cloud.asked, [.load, .create("acme"), .ask("s-acme"), .enter("s-acme", pass: "pass-1")], "one of each, the pass the answer's")
    }

    /// No server, the waitlist on: Reserve server handle, kept on the
    /// device with the pass its answer brought, asked until let in.
    func testAFirstServerOnTheWaitlistIsKeptAndAskedUntilLetIn() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: true)))
        XCTAssertEqual(bench.screen.form, .reserve)
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        await bench.answer(.ask("s-acme"), .admitted(.waitlisted, "pass-1"))
        let listed = home(["s-acme"], waitlist: true)
        // Connecting still, until the device says it is stored.
        XCTAssertEqual(bench.screen, .keeping(listed, "s-acme", 3))
        XCTAssertEqual(bench.cloud.asked.last, .keep("s-acme", pass: "pass-1", email: "alex@example.com"), "kept with the answer's pass, and the list's own email")
        await bench.answer(.keep("s-acme", pass: "pass-1", email: "alex@example.com"), .ready)
        XCTAssertEqual(bench.screen, .reserved(listed, "s-acme", asking: nil))
        XCTAssertEqual(bench.cloud.did, [])

        // Asked on each tick, one ask at a time.
        await bench.tap(.tick)
        await bench.tap(.tick)
        XCTAssertEqual(bench.screen, .reserved(listed, "s-acme", asking: 4))
        await bench.answer(.ask("s-acme"), .admitted(.waitlisted, "pass-2"))
        XCTAssertEqual(bench.screen, .reserved(listed, "s-acme", asking: nil))
        XCTAssertEqual(bench.cloud.kept("s-acme"), 1, "kept again on a later answer")
        XCTAssertEqual(bench.cloud.asked.filter { $0 == .ask("s-acme") }.count, 2, "a tick while asking asked again")

        // Not answered: still the waitlist, asked on the next tick.
        await bench.tap(.tick)
        await bench.answer(.ask("s-acme"), .failed)
        XCTAssertEqual(bench.screen, .reserved(listed, "s-acme", asking: nil))

        await bench.tap(.tick)
        await bench.answer(.ask("s-acme"), .admitted(.active, "pass-4"))
        XCTAssertEqual(bench.screen, .entering(listed, "s-acme", 7))
        await bench.answer(.enter("s-acme", pass: "pass-4"), .ready)
        XCTAssertEqual(bench.screen, .entered("s-acme"))
        XCTAssertEqual(bench.cloud.did, ["open s-acme"])
        XCTAssertEqual(bench.cloud.kept("s-acme"), 1)
        XCTAssertEqual(bench.cloud.asked.filter { $0 == .create("acme") }.count, 1, "made once")
    }

    /// After reserving a first server, Back is Your servers, which lists
    /// it: nobody is signed out, and nothing offers to make it again.
    func testBackFromAFirstReservationIsTheListThatHasIt() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: true)))
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        await bench.answer(.ask("s-acme"), .admitted(.waitlisted, "pass-1"))
        await bench.answer(.keep("s-acme", pass: "pass-1", email: "alex@example.com"), .ready)
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(home(["s-acme"], waitlist: true), reload: 4))
        XCTAssertFalse(bench.cloud.did.contains("signOut"))
        await bench.answer(.load, .home(home(["s-acme"], waitlist: true)))
        XCTAssertEqual(bench.screen, .list(home(["s-acme"], waitlist: true), reload: nil))
    }

    /// The list's + shows the form the list's own flag says, the same an
    /// account with no server gets: nothing is read for it, so nothing
    /// stale can pick it.
    func testPlusShowsTheFormTheListSays() async {
        for waitlist in [false, true] {
            let bench = Bench()
            await bench.signIn()
            await bench.answer(.load, .home(home(["one", "two"], waitlist: waitlist)))
            await bench.tap(.createTapped)
            XCTAssertEqual(bench.screen, .naming(home(["one", "two"], waitlist: waitlist), problem: nil))
            XCTAssertEqual(bench.screen.form, waitlist ? .reserve : .create)
            XCTAssertEqual(bench.cloud.asked, [.load], "+ asked the network something")

            // The same form an account with none gets for the same flag.
            let first = Bench()
            await first.signIn()
            await first.answer(.load, .home(home([], waitlist: waitlist)))
            XCTAssertEqual(first.screen.form, bench.screen.form)

            // Made from +: Back from it is the list, with it in.
            await bench.tap(.submitted("acme"))
            await bench.answer(.create("acme"), .created("s-acme"))
            await bench.answer(.ask("s-acme"), .admitted(waitlist ? .waitlisted : .active, "pass"))
            if waitlist { await bench.answer(.keep("s-acme", pass: "pass", email: "alex@example.com"), .ready) }
            await bench.tap(.back)
            XCTAssertEqual(bench.screen, .list(home(["one", "two", "s-acme"], waitlist: waitlist), reload: 4))
            XCTAssertEqual(bench.cloud.did, [])
            XCTAssertEqual(bench.cloud.kept("s-acme"), waitlist ? 1 : 0)
        }
    }

    /// The list said the waitlist was off, the server says waitlisted: the
    /// waitlist all the same, kept, asked, and let in.
    func testAPlainCreateThatComesBackWaitlistedIsKeptPolledAndLetIn() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: false)))
        XCTAssertEqual(bench.screen.form, .create)
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        await bench.answer(.ask("s-acme"), .admitted(.waitlisted, "pass-1"))
        let listed = home(["s-acme"], waitlist: false)
        XCTAssertEqual(bench.screen, .keeping(listed, "s-acme", 3))
        await bench.answer(.keep("s-acme", pass: "pass-1", email: "alex@example.com"), .ready)
        XCTAssertEqual(bench.screen, .reserved(listed, "s-acme", asking: nil))
        await bench.tap(.tick)
        await bench.answer(.ask("s-acme"), .admitted(.active, "pass-2"))
        XCTAssertEqual(bench.cloud.asked.last, .enter("s-acme", pass: "pass-2"), "the device signs in with the pass that let it in")
        await bench.answer(.enter("s-acme", pass: "pass-2"), .ready)
        XCTAssertEqual(bench.screen, .entered("s-acme"))
        XCTAssertEqual(bench.cloud.did, ["open s-acme"])
        XCTAssertEqual(bench.cloud.kept("s-acme"), 1, "kept once, then opened: never kept again once let in")
    }

    /// The first server is made, then connecting fails: Try again asks the
    /// server and never makes it again; Back is a list that has it.
    func testAServerMadeButNotConnectedIsNeverMadeAgain() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: false)))
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        await bench.answer(.ask("s-acme"), .failed, why: URLError(.notConnectedToInternet))
        let listed = home(["s-acme"], waitlist: false)
        XCTAssertEqual(bench.screen, .failed(listed, "s-acme"))
        XCTAssertTrue(bench.steps.last?.why is URLError, "why it failed is told with the step")

        await bench.tap(.retry)
        XCTAssertEqual(bench.screen, .connecting(listed, "s-acme", 3))
        await bench.answer(.ask("s-acme"), .admitted(.active, "pass-1"))
        await bench.answer(.enter("s-acme", pass: "pass-1"), .failed)
        XCTAssertEqual(bench.screen, .failed(listed, "s-acme"))
        XCTAssertEqual(bench.cloud.did, [], "opened, though the device never got in")

        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(listed, reload: 5), "Back is the list with the server in it: not the sign-in, not the form")
        XCTAssertFalse(bench.cloud.did.contains("signOut"))
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("s-acme"))
        await bench.answer(.ask("s-acme"), .admitted(.active, "pass-2"))
        await bench.answer(.enter("s-acme", pass: "pass-2"), .ready)
        XCTAssertEqual(bench.screen, .entered("s-acme"))
        XCTAssertEqual(bench.cloud.did, ["open s-acme"])
        XCTAssertEqual(bench.cloud.asked.filter { $0 == .create("acme") }.count, 1, "Try again or Back made the server a second time")
    }

    /// The list is being read again when + is tapped: its late answer,
    /// whatever it says, doesn't take the form's place or change which
    /// form it is.
    func testALateListAnswerKeepsTheForm() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one", "two"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.tick)
        XCTAssertEqual(bench.screen, .list(listed, reload: 1))
        await bench.tap(.createTapped)
        XCTAssertEqual(bench.screen, .naming(listed, problem: nil))
        let before = bench.runner.flow
        await bench.answer(.load, .home(home(["one", "two", "three"], waitlist: true, email: "late@example.com")))
        XCTAssertEqual(bench.runner.flow, before, "the late list moved the form")
        XCTAssertEqual(bench.screen.form, .create)
        XCTAssertEqual(bench.steps.last?.changed, false)
        // An empty one doesn't either.
        await bench.tap(.submitted("acme"))
        XCTAssertEqual(bench.cloud.asked.last, .create("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        XCTAssertEqual(bench.screen, .connecting(home(["one", "two", "s-acme"], waitlist: false), "s-acme", 3))
    }

    /// Signed out and in again while the first account's list is on its
    /// way: its answer is nobody's. Neither its servers, its flag nor its
    /// email reach the next account's screens.
    func testAPreviousAccountsAnswerIsNobodys() async {
        let bench = Bench()
        await bench.signIn()
        XCTAssertEqual(bench.screen, .loading(0))
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut"])
        await bench.tap(.signedIn)
        XCTAssertEqual(bench.screen, .loading(1))
        XCTAssertEqual(bench.cloud.waiting, [.load, .load])

        // The first account's list, late: a waitlisted account with servers.
        await bench.answer(.load, .home(home(["old-1", "old-2"], waitlist: true, email: "old@example.com")))
        XCTAssertEqual(bench.screen, .loading(1), "the previous account's list was shown")
        XCTAssertEqual(bench.steps.last?.changed, false)

        // The second account's own: no server, no waitlist.
        await bench.answer(.load, .home(home([], waitlist: false, email: "new@example.com")))
        XCTAssertEqual(bench.screen, .naming(home([], waitlist: false, email: "new@example.com"), problem: nil))
        XCTAssertEqual(bench.screen.form, .create)
        guard case .naming(let shown, _) = bench.screen else { return XCTFail("\(bench.screen)") }
        XCTAssertEqual(shown.account, "new@example.com", "the previous account's email")
    }

    /// A server tapped, then Back: its late waitlisted answer keeps
    /// nothing, its late let-in signs nothing in, and a late ready opens
    /// nothing over the list.
    func testBackWhileConnectingLeavesTheLateAnswerNothingToDo() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one", "two"], waitlist: false)
        await bench.answer(.load, .home(listed))

        await bench.tap(.serverTapped("one"))
        XCTAssertEqual(bench.screen, .connecting(listed, "one", 1))
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(listed, reload: 2), "Back was held while connecting")
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        XCTAssertEqual(bench.screen, .list(listed, reload: 2))
        XCTAssertEqual(bench.cloud.kept("one"), 0, "a late waitlisted answer kept the server")
        await bench.answer(.load, .home(listed))

        await bench.tap(.serverTapped("two"))
        await bench.tap(.back)
        await bench.answer(.ask("two"), .admitted(.active, "pass-2"))
        XCTAssertFalse(bench.cloud.asked.contains(.enter("two", pass: "pass-2")), "a late let-in signed the device in")
        await bench.answer(.load, .home(listed))

        // Let in, signing in, then Back: the late ready opens nothing.
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.active, "pass-3"))
        XCTAssertEqual(bench.screen, .entering(listed, "one", 6))
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(listed, reload: 7))
        await bench.answer(.enter("one", pass: "pass-3"), .ready)
        XCTAssertEqual(bench.screen, .list(listed, reload: 7))
        XCTAssertEqual(bench.cloud.did, [], "a late ready opened the server over the list")
    }

    /// Back while the name is on its way: the form again, its late answer
    /// nobody's; the name sent again is the same server, connected once.
    func testBackWhileCreatingGivesTheNameBack() async {
        let bench = Bench()
        await bench.signIn()
        let none = home([], waitlist: false)
        await bench.answer(.load, .home(none))
        await bench.tap(.submitted("acme"))
        XCTAssertEqual(bench.screen, .creating(none, name: "acme", 1))
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .naming(none, problem: nil), "Back was held while creating")
        await bench.answer(.create("acme"), .created("s-acme"))
        XCTAssertEqual(bench.screen, .naming(none, problem: nil))
        XCTAssertFalse(bench.cloud.asked.contains(.ask("s-acme")), "a late create went on to connect")
        // Sent again: the API answers the server already made.
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .created("s-acme"))
        XCTAssertEqual(bench.screen, .connecting(home(["s-acme"], waitlist: false), "s-acme", 3))
    }

    /// A name the API refuses, one that is taken, one that didn't go
    /// through: the form stays, with why.
    func testANameThatIsNotTakenOnStaysOnTheForm() async {
        let bench = Bench()
        await bench.signIn()
        let none = home([], waitlist: true)
        await bench.answer(.load, .home(none))
        for (name, answer, problem) in [("one", Model.Result.rejected(.refused), CloudFlowProblem.refused), ("two", .rejected(.taken), .taken),
                                        ("three", .failed, .failed)] {
            await bench.tap(.submitted(name))
            await bench.answer(.create(name), answer)
            XCTAssertEqual(bench.screen, .naming(none, problem: problem))
            XCTAssertEqual(bench.screen.form, .reserve)
        }
        XCTAssertEqual(bench.cloud.did, [])
    }

    /// The session ends under the list's reload, the create and the
    /// waitlist's ask: the sign-in each time, signed out once each.
    func testTheSessionEndingGoesToTheSignIn() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home(["one"], waitlist: true)))
        await bench.tap(.tick)
        await bench.answer(.load, .expired)
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut"])

        await bench.tap(.signedIn)
        await bench.answer(.load, .home(home([], waitlist: true)))
        await bench.tap(.submitted("acme"))
        await bench.answer(.create("acme"), .expired)
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut", "signOut"])

        await bench.tap(.signedIn)
        let listed = home(["one"], waitlist: true)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .ready)
        await bench.tap(.tick)
        await bench.answer(.ask("one"), .expired)
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut", "signOut", "signOut"])

        // An expiry nobody waits for signs nobody out.
        await bench.tap(.signedIn)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.tap(.back)
        await bench.answer(.ask("one"), .expired)
        XCTAssertEqual(bench.screen, .list(listed, reload: 10))
        XCTAssertEqual(bench.cloud.did.filter { $0 == "signOut" }.count, 3, "a late expiry signed the account out")
    }

    /// A kept waitlisted server's own screen (the switcher's row): asked
    /// as it opens, on each tick, let in, opened. There is no account, so
    /// nothing is kept again and nobody is signed out; Back takes it off
    /// screen.
    func testAKeptWaitlistedServerOpensFromTheSwitcher() async {
        let bench = Bench()
        await bench.tap(.openedKept("kept"))
        XCTAssertEqual(bench.screen, .reserved(nil, "kept", asking: 0))
        XCTAssertEqual(bench.cloud.asked, [.ask("kept")], "asked as it opens")
        await bench.answer(.ask("kept"), .admitted(.waitlisted, "pass-1"))
        XCTAssertEqual(bench.screen, .reserved(nil, "kept", asking: nil))
        await bench.tap(.tick)
        await bench.answer(.ask("kept"), .failed)
        await bench.tap(.tick)
        await bench.answer(.ask("kept"), .admitted(.active, "pass-3"))
        XCTAssertEqual(bench.screen, .entering(nil, "kept", 3))
        await bench.answer(.enter("kept", pass: "pass-3"), .ready)
        XCTAssertEqual(bench.screen, .entered("kept"))
        XCTAssertEqual(bench.cloud.did, ["open kept"], "kept again, or signed out")

        // Back: off screen, and its late answer opens nothing.
        let closed = Bench()
        await closed.tap(.openedKept("kept"))
        await closed.tap(.back)
        XCTAssertEqual(closed.screen, .closed)
        XCTAssertEqual(closed.cloud.did, ["close"])
        await closed.answer(.ask("kept"), .admitted(.active, "pass-1"))
        XCTAssertEqual(closed.screen, .closed)
        XCTAssertEqual(closed.cloud.asked, [.ask("kept")], "a late let-in signed the device in")
    }

    /// A banned server: its screen, nothing kept, and Back is the list;
    /// one banned while it waited is the same.
    func testABannedServerShowsItsScreenAndKeepsNothing() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one", "two"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("two"))
        await bench.answer(.ask("two"), .admitted(.banned, ""))
        XCTAssertEqual(bench.screen, .banned(listed, "two"))
        XCTAssertEqual(bench.cloud.did, [])
        // It never asks again, and has nothing to try.
        await bench.tap(.tick)
        await bench.tap(.retry)
        XCTAssertEqual(bench.screen, .banned(listed, "two"))
        XCTAssertEqual(bench.cloud.waiting, [])
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(listed, reload: 2))
        await bench.answer(.load, .home(listed))

        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .ready)
        await bench.tap(.tick)
        await bench.answer(.ask("one"), .admitted(.banned, ""))
        XCTAssertEqual(bench.screen, .banned(listed, "one"))
        XCTAssertEqual(bench.cloud.did, [])
        XCTAssertEqual(bench.cloud.kept("one"), 1)
    }

    /// The list fails, Try again, then loads; a reload that fails leaves
    /// the list as it was; one that comes back empty is the name form.
    func testAListThatCannotBeReadOffersTryAgain() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .failed, why: URLError(.timedOut))
        XCTAssertEqual(bench.screen, .loadFailed)
        XCTAssertTrue(bench.steps.last?.why is URLError)
        await bench.tap(.retry)
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        XCTAssertEqual(bench.screen, .list(listed, reload: nil))
        await bench.tap(.tick)
        await bench.answer(.load, .failed)
        XCTAssertEqual(bench.screen, .list(listed, reload: nil))
        await bench.tap(.tick)
        await bench.answer(.load, .home(home([], waitlist: true)))
        XCTAssertEqual(bench.screen, .naming(home([], waitlist: true), problem: nil))
        XCTAssertEqual(bench.screen.form, .reserve)
    }

    /// Close while the name is on its way: its late answer does nothing,
    /// and nobody is signed out; opened again, the list is read.
    func testCloseEndsEveryWait() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: false)))
        await bench.tap(.submitted("acme"))
        await bench.tap(.dismissed)
        XCTAssertEqual(bench.screen, .closed)
        await bench.answer(.create("acme"), .created("s-acme"))
        XCTAssertEqual(bench.screen, .closed)
        XCTAssertEqual(bench.cloud.did, [])
        await bench.tap(.opened(account: true))
        XCTAssertEqual(bench.screen, .loading(2))
    }

    // MARK: What the runner itself owes the model

    /// An effect that isn't answered in time is `failed`, once; the work's
    /// own answer, when it comes after all, is dropped.
    func testAnEffectPastItsLimitFailsOnceAndItsLateAnswerIsDropped() async {
        let bench = Bench()
        bench.runner.limits.ask = .milliseconds(30)
        await bench.signIn()
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.until { bench.screen == .failed(listed, "one") }
        XCTAssertEqual(bench.screen, .failed(listed, "one"), "never answered, and never said so")
        XCTAssertTrue(bench.steps.last?.why is CloudFlowTimedOut)
        let taken = bench.steps.count

        // Try again, on a new ticket; the first ask answers only now.
        bench.runner.limits.ask = .seconds(30)
        await bench.tap(.retry)
        XCTAssertEqual(bench.screen, .connecting(listed, "one", 2))
        XCTAssertTrue(bench.cloud.answer(.ask("one"), .admitted(.active, "late")))
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(bench.screen, .connecting(listed, "one", 2), "the first ask's late answer was taken for the second's")
        XCTAssertEqual(bench.steps.count, taken + 1, "an effect answered twice")
        await bench.answer(.ask("one"), .admitted(.active, "pass-2"))
        XCTAssertEqual(bench.cloud.asked.last, .enter("one", pass: "pass-2"))
    }

    /// An answer in time ends the wait for good: its limit passing later
    /// says nothing.
    func testAnAnswerInTimeIsNotFollowedByItsLimit() async {
        let bench = Bench()
        bench.runner.limits.load = .milliseconds(40)
        await bench.signIn()
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        let taken = bench.steps.count
        try? await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(bench.steps.count, taken, "the limit answered an effect already answered")
        XCTAssertEqual(bench.screen, .list(listed, reload: nil))
    }

    /// Every ticketed effect the model returns is started, with its own
    /// ticket, and each is answered under that ticket: two asks in flight
    /// never cross.
    func testEachAnswerGoesToItsOwnTicket() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one"], waitlist: true)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .ready)
        await bench.tap(.tick)
        await bench.tap(.back)
        // The waitlist's ask (ticket 3) and the list's reload (ticket 4) are both out.
        XCTAssertEqual(bench.cloud.waiting, [.ask("one"), .load])
        await bench.answer(.load, .home(listed))
        XCTAssertEqual(bench.screen, .list(listed, reload: nil))
        await bench.answer(.ask("one"), .admitted(.active, "pass-2"))
        XCTAssertEqual(bench.screen, .list(listed, reload: nil), "let in late: nothing opens over the list")
        XCTAssertEqual(bench.steps.suffix(2).map(\.event), [.answer(4, .home(listed)), .answer(3, .admitted(.active, "pass-2"))])
    }

    /// An event sent from inside an effect's work is taken after the one
    /// being taken, never in the middle of it.
    func testEventsSentWhileSteppingAreTakenInOrder() async {
        @MainActor final class Reentrant: CloudFlowWork {
            typealias Server = String
            typealias Name = String
            typealias Pass = String
            typealias Account = String
            var runner: CloudFlowRunner<Reentrant>?
            func load() async -> Answer { CloudFlowAnswer(.failed) }
            func create(_ name: String, ticket: Model.Ticket) async -> Answer { CloudFlowAnswer(.failed) }
            func ask(_ server: String) async -> Answer { CloudFlowAnswer(.failed) }
            func enter(_ server: String, with pass: String, ticket: Model.Ticket, clock: CloudFlowClock) async -> Answer { CloudFlowAnswer(.failed) }
            func keep(_ server: String, with pass: String, under home: Model.Home?, ticket: Model.Ticket) async -> Answer { CloudFlowAnswer(.failed) }
            func open(_ server: String) {}
            // Signing out, the app opens the flow's sign-in again at once.
            func signOut() { runner?.send(.signedIn) }
            func close() {}
        }
        let work = Reentrant()
        let runner = CloudFlowRunner(work: work)
        work.runner = runner
        var events: [Reentrant.Model.Event] = []
        var screens: [Reentrant.Model.Screen] = []
        runner.onStep = { events.append($0.event); screens.append($0.after.screen) }
        runner.send(.opened(account: true))
        runner.send(.back)
        XCTAssertEqual(events, [.opened(account: true), .back, .signedIn])
        XCTAssertEqual(screens, [.loading(0), .signedOut, .loading(1)])
    }

    // MARK: Model v2: the keep answers, the session found ended, Use another account while loading

    /// A keep that couldn't store the sign-in is Try again, never You're on
    /// the waitlist: the screen never says "Secured" for a server a restart
    /// wouldn't find. Try again asks the server again and keeps again.
    func testAKeepThatFailsIsTryAgainNeverTheWaitlist() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one"], waitlist: true)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        XCTAssertEqual(bench.screen, .keeping(listed, "one", 2))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .failed)
        XCTAssertEqual(bench.screen, .failed(listed, "one"))
        XCTAssertFalse(bench.steps.contains { if case .reserved = $0.after.screen { true } else { false } }, "the waitlist showed for a server not kept")
        await bench.tap(.retry)
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-2"))
        await bench.answer(.keep("one", pass: "pass-2", email: "alex@example.com"), .ready)
        XCTAssertEqual(bench.screen, .reserved(listed, "one", asking: nil))
        XCTAssertEqual(bench.cloud.kept("one"), 2)

        // A keep past its limit is the same Try again.
        let slow = Bench()
        slow.runner.limits.keep = .milliseconds(30)
        await slow.signIn()
        await slow.answer(.load, .home(listed))
        await slow.tap(.serverTapped("one"))
        await slow.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await slow.until { slow.screen == .failed(listed, "one") }
        XCTAssertEqual(slow.screen, .failed(listed, "one"))
        XCTAssertTrue(slow.steps.last?.why is CloudFlowTimedOut)
    }

    /// Back while the sign-in is being stored: the list, and the store's
    /// late ready shows nothing.
    func testBackWhileKeepingLeavesAndTheLateReadyShowsNothing() async {
        let bench = Bench()
        await bench.signIn()
        let listed = home(["one"], waitlist: true)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await bench.tap(.back)
        XCTAssertEqual(bench.screen, .list(listed, reload: 3))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .ready)
        XCTAssertEqual(bench.screen, .list(listed, reload: 3), "a late keep showed the waitlist over the list")
    }

    /// The name check finding the session ended (`sessionEnded`): the
    /// sign-in, signed out once, from the name form and from a server's
    /// screen over the list; a kept server's own screen, which has no
    /// account under it, stays.
    func testTheSessionFoundEndedGoesToTheSignIn() async {
        let bench = Bench()
        await bench.signIn()
        await bench.answer(.load, .home(home([], waitlist: true)))
        await bench.tap(.sessionEnded)
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut"])

        let kept = Bench()
        await kept.tap(.openedKept("kept"))
        await kept.tap(.sessionEnded)
        XCTAssertEqual(kept.screen, .reserved(nil, "kept", asking: 0))
        XCTAssertEqual(kept.cloud.did, [])
    }

    /// The session found ended outside the flow is held while the flow
    /// is covered, like an answer; put away meanwhile, it is nobody's.
    func testTheSessionFoundEndedWaitsWhileCovered() async {
        let bench = Bench()
        var covered = false
        bench.runner.covered = { covered }
        await bench.signIn()
        let listed = home([], waitlist: true)
        await bench.answer(.load, .home(listed))
        covered = true
        bench.runner.send(.sessionEnded)
        XCTAssertTrue(bench.runner.holding)
        XCTAssertEqual(bench.screen, .naming(listed, problem: nil))
        XCTAssertEqual(bench.cloud.did, [])
        covered = false
        bench.runner.release()
        XCTAssertEqual(bench.screen, .signedOut)
        XCTAssertEqual(bench.cloud.did, ["signOut"])

        let dismissed = Bench()
        await dismissed.signIn()
        await dismissed.answer(.load, .home(listed))
        dismissed.runner.covered = { true }
        dismissed.runner.send(.sessionEnded)
        dismissed.runner.send(.dismissed)
        XCTAssertFalse(dismissed.runner.holding)
        XCTAssertEqual(dismissed.cloud.did, [])
    }

    /// Use another account is there while the list loads and when it
    /// couldn't be read.
    func testUseAnotherAccountWhileTheListLoadsOrFailed() async {
        let loading = Bench()
        await loading.signIn()
        await loading.tap(.anotherAccount)
        XCTAssertEqual(loading.screen, .signedOut)
        XCTAssertEqual(loading.cloud.did, ["signOut"])
        await loading.answer(.load, .home(home(["one"], waitlist: false)))
        XCTAssertEqual(loading.screen, .signedOut, "the signed-out account's list showed")

        let failed = Bench()
        await failed.signIn()
        await failed.answer(.load, .failed)
        await failed.tap(.anotherAccount)
        XCTAssertEqual(failed.screen, .signedOut)
        XCTAssertEqual(failed.cloud.did, ["signOut"])
    }

    // MARK: What the runner owes the screens

    /// While something covers the flow's screen, answers and ticks wait,
    /// in order, and are taken once it is on top again; one that comes
    /// meanwhile waits behind them. Dismissed, they are dropped.
    func testAnswersAndTicksWaitWhileTheScreenIsCovered() async {
        let bench = Bench()
        var covered = false
        var heard = 0
        bench.runner.covered = { covered }
        bench.runner.onHold = { heard += 1 }
        await bench.signIn()
        let listed = home(["one"], waitlist: true)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.waitlisted, "pass-1"))
        await bench.answer(.keep("one", pass: "pass-1", email: "alex@example.com"), .ready)
        await bench.tap(.tick)
        XCTAssertEqual(bench.screen, .reserved(listed, "one", asking: 3))

        // Set up Happy on my machine over the waitlist; the server lets the account in.
        covered = true
        XCTAssertTrue(bench.cloud.answer(.ask("one"), .admitted(.active, "pass-2")))
        await bench.until { heard == 1 }
        bench.runner.send(.tick)
        XCTAssertEqual(heard, 2)
        XCTAssertEqual(bench.screen, .reserved(listed, "one", asking: 3), "an answer moved the flow under what covers it")
        XCTAssertTrue(bench.runner.holding)
        XCTAssertFalse(bench.cloud.asked.contains(.enter("one", pass: "pass-2")))

        // Still covered: nothing goes.
        bench.runner.release()
        XCTAssertEqual(bench.screen, .reserved(listed, "one", asking: 3))

        // On top again: the answer, then the tick.
        covered = false
        bench.runner.release()
        XCTAssertFalse(bench.runner.holding)
        XCTAssertEqual(bench.screen, .entering(listed, "one", 4))
        XCTAssertEqual(bench.steps.suffix(2).map(\.event), [.answer(3, .admitted(.active, "pass-2")), .tick])

        // Covered, then dismissed: what was held is dropped.
        covered = true
        bench.runner.send(.tick)
        XCTAssertTrue(bench.runner.holding)
        bench.runner.send(.dismissed)
        XCTAssertFalse(bench.runner.holding)
        covered = false
        bench.runner.release()
        XCTAssertEqual(bench.screen, .closed)
    }

    /// The model takes an answer it waited for: `onAccepted` hears it, under
    /// its ticket, before that step's effects run. A late answer is never
    /// accepted.
    func testOnlyTheAwaitedAnswerIsAccepted() async {
        let bench = Bench()
        var accepted: [(Int, Model.Result, Model.Screen)] = []
        bench.runner.onAccepted = { ticket, result, _ in accepted.append((ticket, result, bench.runner.screen)) }
        await bench.signIn()
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.tap(.back)
        await bench.answer(.ask("one"), .admitted(.active, "late"))
        XCTAssertEqual(accepted.map(\.0), [0], "a late answer was accepted")
        XCTAssertEqual(accepted.first?.2, .loading(0), "heard before its step changes the flow")
        await bench.answer(.load, .home(listed))
        XCTAssertEqual(accepted.map(\.0), [0, 2])
    }

    /// `enter`'s limit stands still while its work waits on the person,
    /// however long, and runs on once they have answered.
    func testEntersLimitStopsWhileItWaitsOnThePerson() async {
        let bench = Bench()
        bench.runner.limits.enter = .milliseconds(80)
        await bench.signIn()
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        await bench.answer(.ask("one"), .admitted(.active, "pass-1"))
        let clock = try? XCTUnwrap(bench.cloud.clocks["one"])
        // Create your profile: the person takes their time.
        clock?.stop()
        try? await Task.sleep(for: .milliseconds(250))
        XCTAssertEqual(bench.screen, .entering(listed, "one", 2), "the limit ran while the person was typing")
        // Continue: the save is limited again, and never answers.
        clock?.start()
        await bench.until { bench.screen == .failed(listed, "one") }
        XCTAssertEqual(bench.screen, .failed(listed, "one"), "a save that never answers held Connecting for good")
        XCTAssertTrue(bench.steps.last?.why is CloudFlowTimedOut)
    }

    /// The same account signed in again (`renewed`): an `expired` held
    /// from before is not given but asked again, in the same effect; what
    /// it then answers is taken. An ended session held is dropped; other
    /// answers held stay, in order.
    func testRenewedAsksAgainWhatTheOldSessionWasRefused() async {
        let bench = Bench()
        var covered = false
        bench.runner.covered = { covered }
        await bench.signIn()
        let listed = home(["one"], waitlist: false)
        await bench.answer(.load, .home(listed))
        await bench.tap(.serverTapped("one"))
        covered = true
        XCTAssertTrue(bench.cloud.answer(.ask("one"), .expired))
        await bench.until { bench.runner.holding }
        bench.runner.send(.sessionEnded)
        XCTAssertTrue(bench.runner.holding)

        bench.runner.renewed()
        await bench.until { bench.cloud.waiting.contains(.ask("one")) }
        XCTAssertEqual(bench.cloud.asked.filter { $0 == .ask("one") }.count, 2, "not asked again")
        XCTAssertFalse(bench.runner.holding, "the old session's refusals still held")
        XCTAssertTrue(bench.cloud.answer(.ask("one"), .admitted(.active, "p")))
        await bench.until { bench.runner.holding }
        XCTAssertEqual(bench.screen, .connecting(listed, "one", 1), "taken under the cover")
        covered = false
        bench.runner.release()
        XCTAssertEqual(bench.screen, .entering(listed, "one", 2))
        XCTAssertEqual(bench.cloud.did, [], "signed out by the old session's expired")
    }

    /// An `expired` held from before the same account signed in again,
    /// whose limit has passed meanwhile, can't be asked again within it:
    /// `failed`, never `expired`.
    func testRenewedPastTheLimitIsFailedNeverExpired() async {
        let bench = Bench()
        bench.runner.limits.load = .milliseconds(40)
        var covered = false
        bench.runner.covered = { covered }
        await bench.signIn()
        covered = true
        XCTAssertTrue(bench.cloud.answer(.load, .expired))
        await bench.until { bench.runner.holding }
        try? await Task.sleep(for: .milliseconds(120))

        bench.runner.renewed()
        XCTAssertEqual(bench.cloud.asked.filter { $0 == .load }.count, 1, "asked again past its limit")
        covered = false
        bench.runner.release()
        XCTAssertEqual(bench.screen, .loadFailed)
        XCTAssertEqual(bench.cloud.did, [])
    }
}
