package com.slopus.happy.push

import android.content.Context
import com.slopus.happy.AppGraph
import com.slopus.happy.HappyApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** The push objects, one per process, built from the app's graph on first use. */
class PushServices(context: Context, graph: AppGraph) {
    val fcm = FcmTokenSource(context)
    val store = RegisteredPushTokenStore(context.getSharedPreferences(RegisteredPushTokenStore.PREFS_NAME, Context.MODE_PRIVATE))
    val registrar = PushRegistrar(
        deviceTokens = fcm,
        expo = ExpoPushTokenClient(
            OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build(),
        ),
        api = PushApi(graph.http),
        store = store,
        installationId = graph.installationId::getOrCreate,
        applicationId = context.packageName,
        unregisters = graph.pushUnregisters,
    )

    init {
        // Removals a sign-out left behind, from this run or an earlier one.
        graph.pushUnregisters.drain()
    }

    /** Background work that outlives a screen (a rotated FCM token). */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    companion object {
        @Volatile private var instance: PushServices? = null

        /** AuthContext.tsx logout: [graph]'s logout hands this device's push token to [PushUnregisterQueue]. */
        fun unregisterOnLogout(context: Context, graph: AppGraph) = graph.beforeAccountRemoval { authToken, serverUrl, open ->
            get(context).registrar.unregisterOnLogout(authToken, serverUrl, forgetCurrentToken = open)
        }

        fun get(context: Context): PushServices = instance ?: synchronized(this) {
            instance ?: run {
                val app = context.applicationContext
                PushServices(app, (app as HappyApplication).graph).also { instance = it }
            }
        }
    }
}
