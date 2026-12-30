package com.slopus.happy.location

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/** Where a person is, as the server says it. Coordinates and accuracy are only ever the reader's own. */
@Immutable
data class PersonLocation(
    /** The device's own location service; false for an estimate from the network, which a VPN makes wrong. */
    val fromDevice: Boolean,
    val exact: Boolean = false,
    val accuracyMeters: Double? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val city: String? = null,
    val region: String? = null,
    /** ISO 3166-1 alpha-2. */
    val country: String? = null,
) {
    companion object {
        fun parse(location: JsonObject): PersonLocation? {
            val fromDevice = when (location["source"].str) {
                "device" -> true
                "network" -> false
                else -> return null
            }
            fun text(key: String) = location[key].str?.trim()?.takeIf { it.isNotEmpty() }
            return PersonLocation(
                fromDevice = fromDevice,
                exact = location["precision"].str == "exact",
                accuracyMeters = location["accuracyMeters"].number,
                latitude = location["latitude"].number,
                longitude = location["longitude"].number,
                city = text("city"),
                region = text("region"),
                country = text("country"),
            )
        }
    }
}

/** A person's last active device and what it says of them (`environment` on their profile); anything unknown is null. */
@Immutable
data class PersonEnvironment(
    /** `phone`, `tablet`, `desktop`, `web`, or another the server names. */
    val deviceKind: String? = null,
    val lastActiveAt: Long? = null,
    val timeZone: String? = null,
    val languages: List<String> = emptyList(),
    val location: PersonLocation? = null,
) {
    companion object {
        /** Private to the person: their own [PATH] is worth reading again. */
        const val UPDATED = "user_environment.current.updated"
        const val PATH = "/v0/environment"

        fun parse(environment: JsonObject) = PersonEnvironment(
            deviceKind = environment["deviceKind"].str,
            lastActiveAt = environment["lastActiveAt"].number?.toLong()?.takeIf { it > 0 },
            timeZone = environment["timeZone"].str?.takeIf { it.isNotEmpty() },
            languages = environment["languages"].arr.orEmpty().mapNotNull { it.str?.takeIf(String::isNotEmpty) },
            location = environment["location"].obj?.let(PersonLocation::parse),
        )
    }
}

private val JsonElement?.number: Double? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

/** "Show my location on my profile" (`profileLocation`), the person's own on every device: read, and changed once the server answers. */
class ProfileLocation(private val client: AgentClient) {
    sealed interface State {
        data object Loading : State
        data object Failed : State
        data class Loaded(val shown: Boolean, val saving: Boolean = false) : State
    }

    private val mutable = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = mutable.asStateFlow()
    private val lock = Mutex()

    /** A failed read keeps what was read before. */
    suspend fun refresh() = lock.withLock {
        try {
            mutable.value = loaded(client.decode<JsonObject>("GET", PersonEnvironment.PATH))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            if (mutable.value !is State.Loaded) mutable.value = State.Failed
        }
    }

    /** False when it couldn't be saved: it stays as it was. */
    suspend fun set(shown: Boolean): Boolean = lock.withLock {
        val before = mutable.value as? State.Loaded ?: return@withLock false
        mutable.value = State.Loaded(shown, saving = true)
        try {
            mutable.value = loaded(client.decode<JsonObject>("PUT", "${PersonEnvironment.PATH}/sharing", buildJsonObject { put("profileLocation", shown) }))
            true
        } catch (e: CancellationException) {
            mutable.value = before
            throw e
        } catch (_: Exception) {
            mutable.value = before
            false
        }
    }

    private fun loaded(answer: JsonObject) = State.Loaded(answer["profileLocation"].bool == true)
}
