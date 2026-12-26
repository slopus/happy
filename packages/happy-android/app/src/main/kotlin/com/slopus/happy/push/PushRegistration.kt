package com.slopus.happy.push

import android.content.SharedPreferences
import android.util.Log
import kotlinx.coroutines.CancellationException

/** Where this device's FCM token comes from. Null when push can't work here. */
fun interface DevicePushTokenSource {
    suspend fun token(): String?
}

/** persistence.ts `registered-push-token`: the Expo token last registered with happy-server. */
class RegisteredPushTokenStore(private val prefs: SharedPreferences) {
    fun load(): String? = prefs.getString(KEY, null)
    fun save(token: String) = prefs.edit().putString(KEY, token).apply()
    fun clear() = prefs.edit().remove(KEY).apply()

    companion object {
        const val PREFS_NAME = "push"
        private const val KEY = "registered-push-token"
    }
}

sealed interface PushSyncResult {
    data class Registered(val token: String) : PushSyncResult

    /** No Firebase in this build, or no FCM token on this device (no Play services). */
    data object Unsupported : PushSyncResult
}

/**
 * pushRegistration.ts syncCurrentPushToken, once notifications are allowed
 * (the permission is the UI's: [PushRegistrationEffect]). Gets the Expo
 * token for this device's FCM token, registers it with happy-server,
 * remembers it, and drops the previously registered token if it changed.
 * Throws when the FCM token or the Expo exchange fails.
 */
class PushRegistrar(
    private val deviceTokens: DevicePushTokenSource,
    private val expo: ExpoPushTokenClient,
    private val api: PushApi,
    private val store: RegisteredPushTokenStore,
    private val installationId: () -> String,
    private val applicationId: String,
    private val unregisters: PushUnregisterQueue,
) {
    /** getCurrentExpoPushToken, without the permission check. */
    suspend fun currentExpoToken(): String? {
        val fcm = deviceTokens.token() ?: return store.load()
        return expo.exchange(fcm, installationId(), applicationId)
    }

    suspend fun sync(authToken: String): PushSyncResult {
        val fcm = deviceTokens.token() ?: return PushSyncResult.Unsupported
        val current = expo.exchange(fcm, installationId(), applicationId)
        val previous = store.load()
        api.register(authToken, current)
        store.save(current)
        if (previous != null && previous != current) {
            try {
                api.unregister(authToken, previous)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "Failed to unregister previous push token", e)
            }
        }
        return PushSyncResult.Registered(current)
    }

    /** removePushToken: Settings › Account's per-device remove. */
    suspend fun remove(authToken: String, token: String) {
        api.unregister(authToken, token)
        if (store.load() == token) store.clear()
    }

    /** Signing out forgets the registration, as logout's `mmkv.clearAll()` does. */
    fun forget() = store.clear()

    /**
     * AuthContext.tsx logout: this device's token is dropped on [serverUrl]
     * with the account's token, so the account stops pushing here. The
     * sign-out doesn't wait for it ([PushUnregisterQueue], iOS c7d74a4e8);
     * the registration is forgotten at once for the open account. Removing
     * an inactive account leaves the open account's token bookkeeping alone.
     */
    fun unregisterOnLogout(authToken: String, serverUrl: String, forgetCurrentToken: Boolean = true) {
        val token = store.load() ?: return
        unregisters.add(PendingPushRemoval(serverUrl, authToken, token))
        if (forgetCurrentToken) store.clear()
    }

    companion object {
        private const val TAG = "PushRegistrar"
    }
}
