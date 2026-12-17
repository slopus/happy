package com.slopus.happy.analytics

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.auth.AuthRepository
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.CredentialStorageException
import com.slopus.happy.auth.InvalidSecretKeyException
import com.slopus.happy.auth.UnreadableApprovalException
import com.slopus.happy.auth.UnreadableCredentials
import com.slopus.happy.auth.UnreadableItem
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.conversation.ConversationApiException
import com.slopus.happy.net.ConnectionStatus
import com.slopus.happy.net.HttpStatusException
import com.slopus.happy.sync.SendFailure
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerializationException
import java.io.IOException
import java.io.InterruptedIOException

/**
 * The app's typed reasons as the catalog's closed sets, in one place. Only
 * a reason's kind or an HTTP status is read here, never a message.
 */
object AnalyticsReasons {
    /** How the pairing code reached the phone, as `mobile_pairing_*`'s `start`. */
    fun start(start: com.slopus.happy.connection.PairingStart): PairingStart = when (start) {
        com.slopus.happy.connection.PairingStart.Scan -> PairingStart.Scan
        com.slopus.happy.connection.PairingStart.PasteLink -> PairingStart.PasteLink
        com.slopus.happy.connection.PairingStart.OpenedLink -> PairingStart.OpenedLink
    }

    fun pairing(reason: AgentConnectionException.Reason): PairingError = when (reason) {
        AgentConnectionException.Reason.InvalidCode -> PairingError.InvalidCode
        AgentConnectionException.Reason.UpdateRequired -> PairingError.UpdateRequired
        // The shared catalog has no word for a used code: it ran out for this phone.
        AgentConnectionException.Reason.Expired, AgentConnectionException.Reason.Used -> PairingError.Expired
        AgentConnectionException.Reason.Rejected -> PairingError.Rejected
        AgentConnectionException.Reason.InvalidProof -> PairingError.InvalidProof
        AgentConnectionException.Reason.InvalidResponse -> PairingError.InvalidResponse
        AgentConnectionException.Reason.Unavailable -> PairingError.Unavailable
        AgentConnectionException.Reason.Revoked -> PairingError.Revoked
        AgentConnectionException.Reason.Disabled -> PairingError.Disabled
        AgentConnectionException.Reason.ProfileRequired -> PairingError.ProfileRequired
        AgentConnectionException.Reason.SignInRequired -> PairingError.SignInRequired
        // A Happy Cloud server's refusal of a member, never a pairing's: the catalog has no word for it.
        AgentConnectionException.Reason.ServerWaitlisted, AgentConnectionException.Reason.ServerBanned -> PairingError.Unknown
    }

    fun signIn(reason: ServerAuthException.Reason): SignInError = when (reason) {
        ServerAuthException.Reason.InvalidAddress -> SignInError.InvalidAddress
        ServerAuthException.Reason.NoSignIn -> SignInError.NoSignIn
        ServerAuthException.Reason.EdgeBlocked -> SignInError.EdgeBlocked
        ServerAuthException.Reason.Unreachable, ServerAuthException.Reason.TimedOut -> SignInError.Unreachable
        ServerAuthException.Reason.Denied -> SignInError.Denied
        ServerAuthException.Reason.Expired, ServerAuthException.Reason.SignInRequired -> SignInError.Expired
        ServerAuthException.Reason.InvalidToken -> SignInError.InvalidToken
        ServerAuthException.Reason.Rejected -> SignInError.Rejected
        ServerAuthException.Reason.WrongServer, ServerAuthException.Reason.CrossOrigin, ServerAuthException.Reason.WrongAudience -> SignInError.WrongServer
    }

    /** The way the Happy Cloud account was signed in to, as `sign_in_provider`; null for none of them (a test account). */
    fun provider(way: CloudLastSignIn.Method?): SignInProvider? = when (way) {
        CloudLastSignIn.Method.Apple -> SignInProvider.Apple
        CloudLastSignIn.Method.Google -> SignInProvider.Google
        CloudLastSignIn.Method.GitHub -> SignInProvider.GitHub
        CloudLastSignIn.Method.Email -> SignInProvider.Email
        null -> null
    }

    /** Why the React Native app's credential item can't be opened. */
    fun rnImport(why: UnreadableCredentials): AnalyticsEvent.RnImportFailed = when (why) {
        is UnreadableCredentials.Item -> AnalyticsEvent.RnImportFailed(
            when (why.reason) {
                UnreadableItem.KeyMissing -> RnImportError.KeyMissing
                UnreadableItem.KeyInvalidated -> RnImportError.KeyInvalidated
                UnreadableItem.DecryptFailed -> RnImportError.DecryptFailed
                UnreadableItem.AuthRequired -> RnImportError.AuthRequired
                UnreadableItem.Malformed -> RnImportError.MalformedItem
            },
        )
        // Past the envelope, all a read does is ask the Keystore and decrypt.
        is UnreadableCredentials.Failed -> AnalyticsEvent.RnImportFailed.of(RnImportError.Keystore, why.error)
        UnreadableCredentials.Invalid -> AnalyticsEvent.RnImportFailed(RnImportError.InvalidCredentials)
    }

    /**
     * A Happy (relay) sign-in's failure, by the step that failed: a key that
     * isn't one; the server's answer (a refusal, too many requests, its own
     * error, or a body that isn't its JSON); no network; an approval from the
     * other phone that doesn't open; credentials this phone couldn't keep.
     */
    fun relaySignIn(error: Throwable): SignInError = when (error) {
        is InvalidSecretKeyException -> SignInError.InvalidToken
        is UnreadableApprovalException -> SignInError.InvalidResponse
        is CredentialStorageException -> SignInError.StorageFailed
        is HttpStatusException -> when {
            error.status == 429 -> SignInError.RateLimited
            error.status >= 500 -> SignInError.ServerError
            else -> SignInError.Rejected
        }
        is IOException -> SignInError.Unreachable
        is SerializationException -> SignInError.InvalidResponse
        else -> SignInError.Unknown
    }

    /** An agent connection's link: null while it talks to the agent. */
    fun link(status: AgentLinkStatus): ConnectionCode? = when (status) {
        AgentLinkStatus.Connected -> null
        AgentLinkStatus.Connecting -> ConnectionCode.Unreachable
        AgentLinkStatus.Revoked -> ConnectionCode.Revoked
        AgentLinkStatus.UpdateRequired -> ConnectionCode.VersionMismatch
        AgentLinkStatus.SignInRequired -> ConnectionCode.AuthExpired
    }

    /** A Happy account's updates socket: null while connected. Its error is any failed connection, so the server is unreachable too. */
    fun link(status: ConnectionStatus): ConnectionCode? = when (status) {
        ConnectionStatus.CONNECTED -> null
        ConnectionStatus.DISCONNECTED, ConnectionStatus.CONNECTING, ConnectionStatus.ERROR -> ConnectionCode.Unreachable
    }

    /**
     * A Happy CLI send's failed row in front of the person: `error_shown`
     * with why it failed, the first time that row is seen ([Analytics.errorSeen]).
     * A row failed for a reason the catalog doesn't tell tells nothing.
     */
    fun sendFailureSeen(localId: String, failure: SendFailure?) {
        val code = when (failure) {
            SendFailure.TimedOut -> ErrorCode.Timeout
            is SendFailure.Refused -> ErrorCode.ofStatus(failure.status)
            null -> return
        }
        Analytics.errorSeen("send:$localId", ErrorArea.MessageSend, code)
    }

    /** What failed a request, as `error_shown`'s code. */
    fun error(error: Throwable): ErrorCode = when (error) {
        is ConversationApiException -> ErrorCode.ofStatus(error.status)
        is AgentApiException -> ErrorCode.ofStatus(error.status)
        is HttpStatusException -> ErrorCode.ofStatus(error.status)
        is AgentConnectionException -> when (error.reason) {
            AgentConnectionException.Reason.Unavailable -> ErrorCode.Offline
            AgentConnectionException.Reason.Revoked, AgentConnectionException.Reason.SignInRequired -> ErrorCode.Unauthorized
            AgentConnectionException.Reason.UpdateRequired -> ErrorCode.VersionMismatch
            AgentConnectionException.Reason.InvalidResponse -> ErrorCode.InvalidResponse
            AgentConnectionException.Reason.Disabled -> ErrorCode.Unsupported
            AgentConnectionException.Reason.ProfileRequired, AgentConnectionException.Reason.ServerWaitlisted, AgentConnectionException.Reason.ServerBanned -> ErrorCode.Forbidden
            else -> ErrorCode.Unknown
        }
        is InterruptedIOException -> ErrorCode.Timeout
        is IOException -> ErrorCode.Offline
        is SerializationException -> ErrorCode.InvalidResponse
        else -> ErrorCode.Unknown
    }

    /**
     * Runs a Happy (relay) sign-in [block], begun from [surface]: when it
     * worked, `sign_in_completed` as the account [auth] then holds (its
     * `anonId`); when it failed, `sign_in_failed`; nothing when it was left.
     */
    suspend fun <T> signingIn(method: SignInMethod, surface: OnboardingSurface, auth: AuthRepository, block: suspend () -> T): T {
        val result = try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Analytics.record(AnalyticsEvent.SignInFailed(method, relaySignIn(e)), AnalyticsAccount.HappyRelay(null))
            throw e
        }
        val made = method == SignInMethod.RelayCreate
        val anonId = (auth.state.value as? AuthState.SignedIn)?.encryption?.anonId
        Analytics.record(
            AnalyticsEvent.SignInCompleted(if (made) SignedInWith.HappyRelayCreate else SignedInWith.HappyRelayRestore, isNewAccount = made, surface),
            AnalyticsAccount.HappyRelay(anonId),
        )
        return result
    }

    /**
     * Makes a Happy Cloud server with [create] (`POST /v1/servers`):
     * `cloud_server_created` once it answered or failed, with how long that
     * took; nothing when it was left.
     */
    fun starterCreated(began: Long) {
        val took = DurationBucket.of((System.nanoTime() - began) / 1_000_000)
        Analytics.record(AnalyticsEvent.CloudServerCreated(null, took), AnalyticsAccount.HappyCloud(null, null, null))
    }

    suspend fun <T> creatingCloudServer(create: suspend () -> T): T {
        val began = System.nanoTime()
        fun took() = DurationBucket.of((System.nanoTime() - began) / 1_000_000)
        val server = AnalyticsAccount.HappyCloud(null, null, null)
        val made = try {
            create()
        } catch (e: CancellationException) {
            throw e
        } catch (e: CloudException) {
            val code = if (e.reason == CloudException.Reason.Unreachable) CreateError.Offline else CreateError.Refused
            Analytics.record(AnalyticsEvent.CloudServerCreated(code, took()), server)
            throw e
        }
        Analytics.record(AnalyticsEvent.CloudServerCreated(null, took()), server)
        return made
    }

    /**
     * An invite the server made, from [surface]: a [link] or an email's, as
     * [account]'s, the server it was asked of, read as the ask began. The
     * phone never asks for an owner's invite.
     */
    fun inviteCreated(link: Boolean, surface: InviteSurface, account: AnalyticsAccount) {
        Analytics.record(AnalyticsEvent.InviteCreated(if (link) InviteMethod.Link else InviteMethod.Email, InviteRole.Member, surface), account)
    }

    /** A failed create's reason, as desktop's: the agent said no, wasn't reached, or anything else. */
    fun create(error: Throwable): CreateError = when {
        error is ConversationApiException || error is AgentApiException || error is HttpStatusException -> CreateError.Refused
        error is AgentConnectionException && error.reason == AgentConnectionException.Reason.Unavailable -> CreateError.Offline
        error is IOException -> CreateError.Offline
        else -> CreateError.Unknown
    }
}
