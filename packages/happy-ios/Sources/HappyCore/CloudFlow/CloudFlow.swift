import Foundation

/// Why a name wasn't taken on (`Problem` in the model).
public enum CloudFlowProblem: Equatable, Sendable {
    /// Another account's.
    case taken
    /// The API's own refusal: one server per account while the waitlist is
    /// on, an invalid name.
    case refused
    /// Not answered: offline, a timeout.
    case failed
}

/// Which name form shows (`Form` in the model).
public enum CloudFlowForm: Equatable, Sendable {
    case reserve, create
}

/// Happy Cloud's connect flow: one state machine for iOS, Android and
/// desktop, from Happy Cloud's sign-in to a server opened, or held on the
/// waitlist. The app keeps one `Flow`, gives `step` every tap and every
/// answer from the network, runs the effects it returns, and draws
/// `Flow.screen`. Nothing else navigates.
///
/// This is `packages/happy-cloud-flow/CloudFlow/Model.lean`, ported line
/// for line: the same screens, events, results and effects, with the same
/// branches in the same order. The model is the source of truth and its
/// proofs are about that file; a change to the flow starts there, and
/// `CloudFlowVectorsTests` replays every trace of
/// `packages/happy-cloud-flow/vectors/cloud_flow.json` against this
/// `step`. Don't change one without the other.
///
/// The rules that keep it sound:
/// - **One wait, one ticket.** An effect that will answer later carries a
///   ticket, and a screen that waits holds the ticket it waits for. An
///   answer with any other ticket changes nothing: a reply to a screen
///   the person left, or to an account they signed out of, cannot move,
///   save or open anything.
/// - **Tickets are never reused**, so an old answer never matches a new
///   wait.
/// - **What is saved or opened comes only from `step`**: `keep` and `open`
///   are effects of the step that took the answer. You're on the waitlist
///   shows only once `keep` has answered that the sign-in is stored.
/// - **Nothing is derived twice.** Whether the name form reserves or
///   creates is `Home.waitlist` of the list just read (`Screen.form`), and
///   where Back goes is whether that list has a server (`leave`).
///
/// The model's servers, names and passes are numbers; here they are the
/// type parameters, so the vectors replay it with numbers and the app
/// runs it with its own values. `Account` is what `GET /v1/servers` says
/// of who is signed in (the email): it travels with the list it came
/// with and `step` never reads it.
public enum CloudFlow<Server: Equatable & Sendable, Name: Equatable & Sendable, Pass: Equatable & Sendable, Account: Equatable & Sendable> {
    /// Names one effect waiting for its answer.
    public typealias Ticket = Int
    /// What a server says of the account: `GET /v0/server/access`.
    public typealias Access = CloudServer.Access
    public typealias Problem = CloudFlowProblem
    public typealias Form = CloudFlowForm

    /// One answer of `GET /v1/servers`: the account's servers, and whether
    /// a server it creates now starts on the waitlist. Its email travels
    /// with it (`account`), so no screen shows another account's.
    public struct Home: Equatable, Sendable {
        public var waitlist: Bool
        public var servers: [Server]
        public var account: Account?

        public init(waitlist: Bool, servers: [Server], account: Account? = nil) {
            self.waitlist = waitlist
            self.servers = servers
            self.account = account
        }

        /// The list with `s` in it: a server just made is in the list at once.
        public func having(_ s: Server) -> Home {
            if servers.contains(s) { return self }
            var h = self
            h.servers = servers + [s]
            return h
        }
    }

    /// What is on screen. `home` is nil only for a kept waitlisted server
    /// opened on its own (the switcher's Waitlist row), where no account's
    /// list is under it.
    public enum Screen: Equatable, Sendable {
        /// Not on screen.
        case closed
        /// The welcome, with its sign-in.
        case signedOut
        /// Signed in, the list being read.
        case loading(Ticket)
        /// Only the first list after a normal sign-in may request a starter.
        case loadingFirst(Ticket), firstLoadFailed, starting(Home, Ticket)
        /// The list couldn't be read: Try again.
        case loadFailed
        /// Your servers; `reload` while it is being read again.
        case list(Home, reload: Ticket?)
        /// The name form: Reserve server handle, or Create your server (`form`).
        case naming(Home, problem: Problem?)
        /// The name sent.
        case creating(Home, name: Name, Ticket)
        /// Connecting: the server asked whether the account may use it.
        case connecting(Home?, Server, Ticket)
        /// Connecting: let in, the device signing in (the member's profile, if asked for).
        case entering(Home?, Server, Ticket)
        /// Connecting: on the waitlist, the sign-in being saved on the device.
        case keeping(Home?, Server, Ticket)
        /// Connecting didn't go through: Try again.
        case failed(Home?, Server)
        /// You're on the waitlist; `asking` while the server is being asked again.
        case reserved(Home?, Server, asking: Ticket?)
        /// This server is unavailable.
        case banned(Home?, Server)
        /// The server is open; the flow is over.
        case entered(Server)

        /// The ticket a screen waits for.
        public var waits: Ticket? {
            switch self {
            case .loading(let t), .loadingFirst(let t), .starting(_, let t), .creating(_, _, let t), .connecting(_, _, let t), .entering(_, _, let t), .keeping(_, _, let t): t
            case .list(_, let r): r
            case .reserved(_, _, let a): a
            default: nil
            }
        }

        /// Which name form shows.
        public var form: Form? {
            switch self {
            case .naming(let h, _), .creating(let h, _, _): h.waitlist ? .reserve : .create
            default: nil
            }
        }
    }

    /// An answer from the network. Every effect with a ticket is answered
    /// exactly once, within its time limit; a timeout is `failed`.
    public enum Result: Equatable, Sendable {
        case home(Home)
        case created(Server)
        case rejected(Problem)
        case admitted(Access, Pass)
        /// The device is signed in to the server and the connection saved
        /// (`enter`), or the waitlisted server's sign-in is saved (`keep`).
        case ready
        case failed
        /// The account's session ended.
        case expired
    }

    public enum Event: Equatable, Sendable {
        /// The flow comes on screen; `account`: a live session is held.
        case opened(account: Bool)
        /// A kept waitlisted server's own screen (the switcher's row).
        case openedKept(Server)
        /// The flow is taken off screen without a choice made: Close,
        /// another flow in its place.
        case dismissed
        case signedIn, signedInForStarter
        case back
        /// Try again.
        case retry
        case serverTapped(Server)
        /// The list's +.
        case createTapped
        case submitted(Name)
        /// Use another account.
        case anotherAccount
        /// The account's session was found ended by something outside the
        /// flow's own effects: the name check as the person types.
        case sessionEnded
        /// Time to ask again: the screen appeared, its timer fired, the app came back.
        case tick
        case answer(Ticket, Result)
    }

    public enum Effect: Equatable, Sendable {
        /// `GET /v1/servers`.
        case load(Ticket)
        /// `POST /v1/servers`; repeating it for a server the account made answers that server.
        case create(Name, Ticket)
        case starter(Ticket)
        /// A token for the server, then its answer: `admitted`, with the pass.
        case ask(Server, Ticket)
        /// Sign the device in with the pass and save the connection: `ready`.
        case enter(Server, Pass, Ticket)
        /// Save the server on the device, waitlisted, with the pass: `ready`
        /// once it is stored where a restart finds it, `failed` when it
        /// couldn't be.
        case keep(Server, Pass, Ticket)
        /// Open the server and end the flow.
        case open(Server)
        case signOut
        /// Take the flow off screen.
        case close

        /// The ticket an effect waits on.
        public var ticket: Ticket? {
            switch self {
            case .load(let t), .starter(let t), .create(_, let t), .ask(_, let t), .enter(_, _, let t), .keep(_, _, let t): t
            default: nil
            }
        }
    }

    public struct Flow: Equatable, Sendable {
        public var screen: Screen
        /// The next ticket to give out.
        public var next: Ticket

        public init(screen: Screen, next: Ticket) {
            self.screen = screen
            self.next = next
        }

        public static var start: Flow { Flow(screen: .closed, next: 0) }
    }

    public typealias Out = (flow: Flow, effects: [Effect])

    static func go(_ f: Flow, _ sc: Screen, _ fx: [Effect] = []) -> Out {
        (Flow(screen: sc, next: f.next), fx)
    }

    /// A screen that waits, and the effect it waits for, under a new ticket.
    static func issue(_ f: Flow, _ sc: (Ticket) -> Screen, _ fx: (Ticket) -> Effect) -> Out {
        (Flow(screen: sc(f.next), next: f.next + 1), [fx(f.next)])
    }

    /// Back from a server's screen or the name form: the list where the
    /// account has a server, read again as it shows; the sign-in where it
    /// has none; off screen for a kept server.
    static func leave(_ f: Flow, _ home: Home?) -> Out {
        guard let h = home else { return go(f, .closed, [.close]) }
        if h.servers.isEmpty { return go(f, .signedOut, [.signOut]) }
        return issue(f, { t in .list(h, reload: t) }, { .load($0) })
    }

    /// A list read: never an empty list, the name form in its place.
    static func listed(_ f: Flow, _ h: Home) -> Out {
        if h.servers.isEmpty { go(f, .naming(h, problem: nil)) } else { go(f, .list(h, reload: nil)) }
    }

    /// The answer the screen waits for.
    static func answered(_ f: Flow, _ r: Result) -> Out {
        if r == .expired { return go(f, .signedOut, [.signOut]) }
        switch (f.screen, r) {
        case (.loadingFirst, .home(let h)):
            if h.servers.isEmpty && !h.waitlist { return issue(f, { .starting(h, $0) }, { .starter($0) }) }
            return listed(f, h)
        case (.loadingFirst, _): return go(f, .firstLoadFailed)
        case (.starting(let h, _), .created(let s)): return issue(f, { .connecting(h.having(s), s, $0) }, { .ask(s, $0) })
        case (.starting(let h, _), .rejected): return go(f, .naming(h, problem: nil))
        // A lost success is recovered by an ordinary read, never a second starter.
        case (.starting, _): return issue(f, { .loading($0) }, { .load($0) })
        case (.loading, .home(let h)): return listed(f, h)
        case (.loading, _): return go(f, .loadFailed)
        case (.list, .home(let h)): return listed(f, h)
        // Not read again: the list stays as it was.
        case (.list(let h, _), _): return go(f, .list(h, reload: nil))
        case (.creating(let h, _, _), .created(let s)): return issue(f, { .connecting(h.having(s), s, $0) }, { .ask(s, $0) })
        case (.creating(let h, _, _), .rejected(let p)): return go(f, .naming(h, problem: p))
        case (.creating(let h, _, _), _): return go(f, .naming(h, problem: .failed))
        case (.connecting(let home, let s, _), .admitted(.active, let p)): return issue(f, { .entering(home, s, $0) }, { .enter(s, p, $0) })
        case (.connecting(let home, let s, _), .admitted(.waitlisted, let p)): return issue(f, { .keeping(home, s, $0) }, { .keep(s, p, $0) })
        case (.connecting(let home, let s, _), .admitted(.banned, _)): return go(f, .banned(home, s))
        case (.connecting(let home, let s, _), _): return go(f, .failed(home, s))
        case (.entering(_, let s, _), .ready): return go(f, .entered(s), [.open(s)])
        case (.entering(let home, let s, _), _): return go(f, .failed(home, s))
        // Saved: only now is it You're on the waitlist.
        case (.keeping(let home, let s, _), .ready): return go(f, .reserved(home, s, asking: nil))
        case (.keeping(let home, let s, _), _): return go(f, .failed(home, s))
        case (.reserved(let home, let s, _), .admitted(.active, let p)): return issue(f, { .entering(home, s, $0) }, { .enter(s, p, $0) })
        case (.reserved(let home, let s, _), .admitted(.banned, _)): return go(f, .banned(home, s))
        // Still waitlisted, or not answered: asked again on the next tick.
        case (.reserved(let home, let s, _), _): return go(f, .reserved(home, s, asking: nil))
        default: return (f, [])
        }
    }

    /// The whole flow: what `event` makes of `f`, and what to do about it.
    public static func step(_ f: Flow, _ event: Event) -> Out {
        switch event {
        case .opened(let account):
            switch f.screen {
            case .closed, .entered: return account ? issue(f, { .loading($0) }, { .load($0) }) : go(f, .signedOut)
            default: return (f, [])
            }
        case .openedKept(let s):
            switch f.screen {
            case .closed, .entered: return issue(f, { t in .reserved(nil, s, asking: t) }, { .ask(s, $0) })
            default: return (f, [])
            }
        case .dismissed:
            return go(f, .closed)
        case .signedInForStarter:
            guard case .signedOut = f.screen else { return (f, []) }
            return issue(f, { .loadingFirst($0) }, { .load($0) })
        case .signedIn:
            switch f.screen {
            case .signedOut: return issue(f, { .loading($0) }, { .load($0) })
            default: return (f, [])
            }
        case .back:
            switch f.screen {
            case .closed, .entered: return (f, [])
            case .signedOut: return go(f, .closed, [.close])
            case .loadingFirst, .firstLoadFailed, .starting, .loading, .loadFailed, .list: return go(f, .signedOut, [.signOut])
            case .naming(let h, _): return leave(f, h)
            // The name is the person's again; what the create answers now changes nothing.
            case .creating(let h, _, _): return go(f, .naming(h, problem: nil))
            case .connecting(let home, _, _), .entering(let home, _, _), .keeping(let home, _, _), .failed(let home, _),
                 .reserved(let home, _, _), .banned(let home, _):
                return leave(f, home)
            }
        case .retry:
            switch f.screen {
            case .firstLoadFailed: return issue(f, { .loadingFirst($0) }, { .load($0) })
            case .loadFailed: return issue(f, { .loading($0) }, { .load($0) })
            case .failed(let home, let s): return issue(f, { .connecting(home, s, $0) }, { .ask(s, $0) })
            default: return (f, [])
            }
        case .serverTapped(let s):
            switch f.screen {
            case .list(let h, _): return h.servers.contains(s) ? issue(f, { .connecting(h, s, $0) }, { .ask(s, $0) }) : (f, [])
            default: return (f, [])
            }
        case .createTapped:
            switch f.screen {
            case .list(let h, _): return go(f, .naming(h, problem: nil))
            default: return (f, [])
            }
        case .submitted(let n):
            switch f.screen {
            case .naming(let h, _): return issue(f, { .creating(h, name: n, $0) }, { .create(n, $0) })
            default: return (f, [])
            }
        case .anotherAccount:
            switch f.screen {
            case .loadingFirst, .firstLoadFailed, .starting, .loading, .loadFailed, .list: return go(f, .signedOut, [.signOut])
            default: return (f, [])
            }
        case .sessionEnded:
            switch f.screen {
            case .loadingFirst, .firstLoadFailed, .starting, .loading, .loadFailed, .list, .naming, .creating:
                return go(f, .signedOut, [.signOut])
            // A kept server's own screen has no account under it.
            case .connecting(.some, _, _), .entering(.some, _, _), .keeping(.some, _, _),
                 .failed(.some, _), .reserved(.some, _, _), .banned(.some, _):
                return go(f, .signedOut, [.signOut])
            default: return (f, [])
            }
        case .tick:
            switch f.screen {
            case .list(let h, nil): return issue(f, { t in .list(h, reload: t) }, { .load($0) })
            case .reserved(let home, let s, nil): return issue(f, { t in .reserved(home, s, asking: t) }, { .ask(s, $0) })
            default: return (f, [])
            }
        case .answer(let t, let r):
            return f.screen.waits == t ? answered(f, r) : (f, [])
        }
    }
}
