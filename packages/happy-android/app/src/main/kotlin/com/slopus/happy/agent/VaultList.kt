package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull

/** What the person may do in a vault (its `access`); a server that doesn't say allows writing. */
enum class VaultAccess {
    None, Read, Write;

    companion object {
        fun of(value: String?): VaultAccess = when (value) {
            "none" -> None
            "read" -> Read
            else -> Write
        }
    }
}

/**
 * One vault, as home, Files and its own page draw it: the same on Happy
 * Cloud (`GET /v0/vaults`) and on a local daemon, whose vaults are Surfaces.
 */
data class Vault(
    val id: String,
    val name: String,
    val access: VaultAccess = VaultAccess.Write,
    /** The team's Policy vault (`policyVault`): its instructions and security rules, which keep their places. */
    val policyVault: Boolean = false,
    val updatedAt: Long = 0,
    /** Its own picture on Happy Cloud (`GET /v0/vaults/:id/image`), over its [thumbhash]; null draws the folder. */
    val picture: String? = null,
    val thumbhash: String? = null,
) {
    /** A Policy vault is marked even for its writers; an ordinary inaccessible vault is marked too. */
    val showsLock: Boolean get() = policyVault || access == VaultAccess.None

    companion object {
        /** Reads one vault as the wire sends it; null without an id. */
        fun parse(value: JsonObject, cloud: Boolean = false): Vault? {
            val id = value.string("id") ?: return null
            val image = (value["image"] as? JsonObject)?.takeIf { cloud }
            return Vault(
                id = id,
                name = value.string("name").orEmpty(),
                access = VaultAccess.of(value.string("access")),
                policyVault = (value["policyVault"] as? JsonPrimitive)?.booleanOrNull == true,
                updatedAt = (value["updatedAt"] as? JsonPrimitive)?.longOrNull ?: 0,
                picture = image?.let { "/v0/vaults/${AgentClient.escape(id)}/image" },
                thumbhash = image?.string("thumbhash"),
            )
        }
    }
}

/** The connection's vaults the person sees, by name as people sort it, then id. */
data class VaultList(
    val vaults: List<Vault> = emptyList(),
    /** They were read, from the phone or the server. */
    val loaded: Boolean = false,
) {
    operator fun get(id: String): Vault? = vaults.firstOrNull { it.id == id }

    /** The team's Policy vault: the server's marker, never the name or the reader's access; null with none, or more than one. */
    val policy: Vault? get() = vaults.singleOrNull { it.policyVault }

    companion object {
        private val collator = java.text.Collator.getInstance().apply { strength = java.text.Collator.SECONDARY }
        private val byName = Comparator<Vault> { a, b -> collator.compare(a.name, b.name).takeIf { it != 0 } ?: a.id.compareTo(b.id) }

        /** From [catalog]: Happy Cloud's vaults ([AgentCatalog.vaults]) or, on a local daemon ([cloud] false), its vault Surfaces. */
        fun of(catalog: AgentCatalog, cloud: Boolean): VaultList {
            val rows = if (cloud) catalog.vaults.values else catalog.surfaces.values.filter { it.string("type") == SurfaceType.VAULT }
            return VaultList(
                vaults = rows.filter { !it.isArchived() }.mapNotNull { Vault.parse(it, cloud) }.sortedWith(byName),
                loaded = if (cloud) catalog.vaultsRead else catalog.loaded,
            )
        }
    }
}

/** The vaults whose contents the person may read: listed, and not closed to them. */
internal val AgentCatalog.readableVaults: Set<String>
    get() = vaults.filterValues { !it.isArchived() && VaultAccess.of(it.string("access")) != VaultAccess.None }.keys

/** Whether this names a vault; `surface` is how an earlier build kept one. */
internal val Intent.renamesVault: Boolean get() = kind == Intent.RENAME && (of == "vault" || of == "surface")

/** What looking a vault up by its ID found ([AgentSession.findVault]). */
enum class VaultLookup {
    Found,
    /** None by that ID, or none the person may read (`404`, `403`): the same words for both. */
    None,
    /** It couldn't be asked. */
    Failed,
}

/** A vault's name given here and not yet taken. */
internal fun AgentCatalog.withVaultIntents(intents: List<Intent>): AgentCatalog = intents.fold(this) { catalog, intent ->
    if (!intent.renamesVault) catalog
    else intent.value.string("title")?.let { catalog.withName("vault", intent.target, it) } ?: catalog
}
