import Foundation
import HappyWire

/// Where a scan started, which decides what a computer's code adds.
public enum ScanIntent: Equatable, Sendable {
    /// Connect something to the account in use: Link New Device, Pair
    /// computer.
    case connect
    /// Add an account beside the ones there are: a computer's code makes a
    /// new Happy account for it.
    case addAccount
    /// Moving to a direct connection (the migration screen's Scan QR
    /// code): a computer's Happy server code beside a Happy account here
    /// links that account, once the person confirms they meant the Happy
    /// server; otherwise as `addAccount`.
    case migrate
}

/// What a scanned or pasted code leads to. Every code has a route, a
/// wrong one included: a scan never ends in silence.
public enum ScanRoute: Equatable, Sendable {
    /// Pair with the computer directly; it joins the accounts and opens.
    case connectAgent(PairingLink)
    /// Sign in to the Happy Cloud account and server Happy Desktop offers,
    /// once the person confirms the emoji on the computer.
    case phonePairing(PhonePairingLink)
    /// Sign the computer in to the Happy Cloud server open here, once the
    /// person confirms its emoji (`ComputerSignIn`): from every scan,
    /// whatever account is shown; with no server open, it says so.
    case approveSignIn(SignInRequestLink)
    /// Hand the computer the Happy account in use.
    case connectComputer(publicKey: Data)
    /// Ask first, since a direct code was wanted, then hand the computer
    /// the Happy account in use as `connectComputer` does.
    case confirmConnectComputer(publicKey: Data)
    /// With an agent connection shown, hand the computer the Happy
    /// account here that was used last, shown first, rather than make
    /// another.
    case connectComputerSwitching(account: String, publicKey: Data)
    /// Make a Happy account, add it beside the others, and hand it to the
    /// computer: when adding an account, or when there is none here yet.
    case newAccountForComputer(publicKey: Data)
    /// Hand the other device the Happy account in use.
    case linkDevice(publicKey: Data)
    /// Sign in to the team server Happy Desktop's code names.
    case signInToServer(ServerLink)
    case problem(ScanProblem)

    /// `hasAccount`: a Happy (relay) account is in use, not only a
    /// directly paired computer. `canShareAccount`: that account is a legacy
    /// one, whose secret may go to another device; one made for a computer
    /// never leaves it and this phone. `lastAccount`: with none in use, the
    /// Happy account signed in here that was used last, if any.
    public static func route(_ code: HappyCode, intent: ScanIntent, hasAccount: Bool, canShareAccount: Bool = true, lastAccount: String? = nil) -> ScanRoute {
        switch code {
        case .agentConnection(let link):
            return .connectAgent(link)
        case .phonePairing(let link):
            return .phonePairing(link)
        case .signInRequest(let link):
            return .approveSignIn(link)
        case .server(let link):
            return .signInToServer(link)
        case .terminal(let key):
            guard hasAccount else {
                // A link opened or a code scanned to connect, over an agent
                // connection: the Happy account there already takes it. A
                // new one is made only when there is none.
                if intent == .connect, let lastAccount { return .connectComputerSwitching(account: lastAccount, publicKey: key) }
                return .newAccountForComputer(publicKey: key)
            }
            switch intent {
            case .connect: return .connectComputer(publicKey: key)
            case .migrate: return .confirmConnectComputer(publicKey: key)
            case .addAccount: return .newAccountForComputer(publicKey: key)
            }
        case .account(let key):
            guard hasAccount else { return .problem(.deviceNeedsAccount) }
            return canShareAccount ? .linkDevice(publicKey: key) : .problem(.accountNotShareable)
        case .invalid(.terminal):
            return .problem(.invalidTerminal)
        case .invalid(.account):
            return .problem(.invalidAccount)
        case .invalid(.agentConnection(let error)):
            return .problem(.agentConnection(error))
        case .invalid(.server):
            return .problem(.invalidServer)
        case .invalid(.phonePairing):
            return .problem(.invalidPhonePairing)
        case .invalid(.signInRequest):
            return .problem(.invalidSignInRequest)
        case .invalid(.retiredDesktopSignIn):
            return .problem(.retiredDesktopSignIn)
        case .download:
            return .problem(.downloadCode)
        case .notHappy:
            return .problem(.notHappy)
        }
    }
}

public enum ScanProblem: Equatable, Sendable {
    case notHappy
    /// Where to download this app, which is already here.
    case downloadCode
    case invalidTerminal
    case invalidAccount
    case agentConnection(PairingError)
    /// A team server's code that isn't well-formed.
    case invalidServer
    /// Another device's account link, with no Happy account here to give.
    case deviceNeedsAccount
    /// Another device's account link, while the account in use was made
    /// for a computer: its secret is never handed on.
    case accountNotShareable
    /// Happy Desktop's phone sign-in code that isn't well-formed.
    case invalidPhonePairing
    /// A computer's sign-in request that isn't well-formed.
    case invalidSignInRequest
    /// Happy Desktop's old code for approving its Happy Cloud sign-in on
    /// the phone, which no longer approves one.
    case retiredDesktopSignIn
}
