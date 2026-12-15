package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.time.Instant

/**
 * One device signed in to the person's Happy account (`GET /v0/me/devices`,
 * desktop's Settings › Devices): an install or a family of sessions, with
 * when it last used the account, to the server's 15 minutes.
 */
@Immutable
data class AccountDevice(
    /** `i-<install id>` or `f-<family id>`: opaque, stable. */
    val id: String,
    /** The device making the request: this phone. */
    val current: Boolean,
    val name: String?,
    val kind: Kind?,
    /** `macos`, `windows`, `linux`, `ios`, `android`, or another the server names. */
    val platform: String?,
    val model: String?,
    val osVersion: String?,
    val appVersion: String?,
    /** The Happy Cloud servers it is signed in to, by name. */
    val servers: List<String>,
    /** It holds an account-level session too. */
    val account: Boolean,
    /** Milliseconds. */
    val lastUsedAt: Long,
) {
    enum class Kind(val wire: String) {
        Phone("phone"), Tablet("tablet"), Desktop("desktop"), Web("web");

        companion object {
            fun of(wire: String?): Kind? = entries.firstOrNull { it.wire == wire }
        }
    }

    companion object {
        /** The server keeps last use to this; anything newer reads "Active now". */
        const val PRECISION_MILLIS = 15 * 60_000L

        /** `{ devices: [{ id, current, name, kind, platform, model, osVersion, appVersion, servers, account, lastUsedAt }] }`, as ordered; null when unreadable. */
        fun parse(answer: JsonObject): List<AccountDevice>? {
            val devices = answer["devices"].arr ?: return null
            return devices.mapNotNull { it.obj }.mapNotNull { device ->
                val id = device["id"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                fun text(key: String) = device[key].str?.trim()?.takeIf { it.isNotEmpty() }
                AccountDevice(
                    id = id,
                    current = device["current"].bool == true,
                    name = text("name"),
                    kind = Kind.of(text("kind")),
                    platform = text("platform"),
                    model = text("model"),
                    osVersion = text("osVersion"),
                    appVersion = text("appVersion"),
                    servers = device["servers"].arr.orEmpty().mapNotNull { it.obj?.get("name").str?.takeIf(String::isNotEmpty) },
                    account = device["account"].bool == true,
                    lastUsedAt = text("lastUsedAt")?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: 0L,
                )
            }
        }

        /** How desktop names a platform; null for one it doesn't know, whose own word is shown. */
        fun platformName(platform: String): String? = when (platform.lowercase()) {
            "macos", "darwin" -> "macOS"
            "windows", "win32" -> "Windows"
            "linux" -> "Linux"
            "ios" -> "iOS"
            "ipados" -> "iPadOS"
            "android" -> "Android"
            else -> null
        }
    }
}

/** What reading the devices came to. */
sealed interface AccountDevicesRead {
    data class Loaded(val devices: List<AccountDevice>) : AccountDevicesRead
    /** 503 `unavailable`: the server's directory is kept elsewhere. */
    data object Unavailable : AccountDevicesRead
    /** 404: a server from before the list. */
    data object Unsupported : AccountDevicesRead
    data object Failed : AccountDevicesRead
}

/**
 * Settings › Devices on a Happy Cloud server whose health says
 * `capabilities.accountDevices`: read-only, nothing is signed out from here.
 */
class AccountDevicesSource(private val read: suspend () -> JsonObject, private val health: suspend () -> JsonObject) {
    constructor(client: AgentClient) : this({ client.decode<JsonObject>("GET", "/v0/me/devices") }, { client.health() })

    /** Whether the server lists the account's devices; null when its health couldn't be read. */
    suspend fun offered(): Boolean? {
        val answer = try {
            health()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return null
        }
        return (answer["capabilities"].obj?.get("accountDevices") as? JsonPrimitive)?.booleanOrNull == true
    }

    suspend fun read(): AccountDevicesRead = try {
        AccountDevice.parse(read.invoke())?.let(AccountDevicesRead::Loaded) ?: AccountDevicesRead.Failed
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        when (e.status) {
            503 -> AccountDevicesRead.Unavailable
            404 -> AccountDevicesRead.Unsupported
            else -> AccountDevicesRead.Failed
        }
    } catch (_: Exception) {
        AccountDevicesRead.Failed
    }
}
