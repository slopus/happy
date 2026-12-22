package com.slopus.happy.memory

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The team's memory (happy-cluster docs/memory.md, `/v0/memory`), read-only
 * on the phone: a graph of entities, each a record of a class, with typed
 * fields and links between them. These are its wire shapes
 * (`hc_store::memory`), as the server answers them to one reader.
 */
object Memory {
    const val GRAPH = "/v0/memory/graph"
    fun entityPath(id: String) = "/v0/memory/entities/${AgentClient.escape(id)}"

    /** Announced for every write to memory; it names IDs only, so the page reads what it shows again. */
    const val CHANGED = "memory.changed"

    /** The feature plugin memory is (`Feature::Memory`): its routes answer `403 feature_not_installed` without it. */
    const val FEATURE = "memory"

    /** The built-in predicates' IDs this app reads. */
    const val NAME = "core:name"
    const val CLASS = "core:class"
    const val DESCRIPTION = "core:description"

    /** `crm/billing_contact` (or an ID, `crm:billing_contact`) as people read it: "Billing contact", as the server labels a card's field. */
    fun labelOf(name: String): String {
        val last = name.substringAfterLast('/').substringAfterLast(':').replace('_', ' ').trim()
        return if (last.isEmpty()) name else last.replaceFirstChar { it.uppercase() }
    }
}

/** What an entity mirrors, when it does: a reflected object, or a definition. */
enum class MemoryBase { Session, User, Computer, Repository, Predicate, Class }

/** One entity: its ID, its name and classes as the server resolved them, and whether it is disabled. */
@Immutable
data class MemoryEntity(
    val id: String,
    val name: String?,
    val classes: List<String>,
    val types: List<String>,
    val base: MemoryBase?,
    val updatedAt: Long,
    val disabled: Boolean,
) {
    /** What to call it: its name, else its ID. */
    val label: String get() = name?.takeIf { it.isNotBlank() } ?: id

    /** A class's own entity. */
    val isClass: Boolean get() = base == MemoryBase.Class

    /** The class it is drawn and listed under: its first, or for a class its kind. */
    val primaryClass: String? get() = if (isClass) null else classes.firstOrNull()

    companion object {
        fun parse(json: JsonObject): MemoryEntity? {
            val id = json["id"].str ?: return null
            return MemoryEntity(
                id = id,
                name = json["name"].str,
                classes = json["classes"].strings.orEmpty(),
                types = json["types"].strings.orEmpty(),
                base = json["baseType"].str?.let { wire -> MemoryBase.entries.firstOrNull { it.name.equals(wire, ignoreCase = true) } },
                updatedAt = json["updatedAt"].long ?: 0L,
                disabled = json["disabled"].bool == true,
            )
        }
    }
}

/** A value's type: a literal, or [Entity], a link to another entity. */
enum class MemoryValueType { Text, Number, Boolean, Timestamp, Json, Entity }

/** One field a class declares: a predicate, by its ID and name. */
@Immutable
data class MemoryField(val predicateId: String, val name: String, val valueType: MemoryValueType, val many: Boolean, val required: Boolean, val description: String) {
    /** The name as people read it, as the server labels a card's field: `crm/billing_contact` is "Billing contact". */
    val label: String get() = Memory.labelOf(name)

    companion object {
        fun parse(json: JsonObject): MemoryField? {
            val id = json["predicateId"].str ?: json["id"].str ?: return null
            return MemoryField(
                predicateId = id,
                name = json["name"].str ?: id,
                valueType = valueType(json["valueType"].str),
                many = json["cardinality"].str == "many",
                required = json["required"].bool == true,
                description = json["description"].str.orEmpty(),
            )
        }

        fun valueType(wire: String?): MemoryValueType = MemoryValueType.entries.firstOrNull { it.name.equals(wire, ignoreCase = true) } ?: MemoryValueType.Text
    }
}

/** A class: its name, what it is for and the fields its records hold. */
@Immutable
data class MemoryClass(val id: String, val name: String, val description: String, val fields: List<MemoryField>, val builtIn: Boolean, val disabled: Boolean) {
    companion object {
        fun parse(json: JsonObject): MemoryClass? {
            val id = json["id"].str ?: return null
            return MemoryClass(
                id, json["name"].str ?: id, json["description"].str.orEmpty(),
                json["fields"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryField::parse) },
                json["builtIn"].bool == true, json["disabled"].bool == true,
            )
        }
    }
}

/**
 * One statement about [subjectId]: [predicateId] with a literal [value], or
 * the entity [objectId] names (a link). [retractedAt] is set once it no
 * longer holds; it stays as history.
 */
@Immutable
data class MemoryAssertion(
    val id: String,
    val subjectId: String,
    val predicateId: String,
    val value: JsonElement?,
    val objectId: String?,
    val assertedAt: Long,
    val retractedAt: Long?,
    val evidence: String?,
    /** Who said it: `system`, `agent` or `user`, and their ID. */
    val sourceKind: String?,
    val sourceId: String?,
) {
    val live: Boolean get() = retractedAt == null
    val isLink: Boolean get() = objectId != null

    companion object {
        fun parse(json: JsonObject): MemoryAssertion? {
            val id = json["id"].str ?: return null
            val subject = json["subjectId"].str ?: return null
            val predicate = json["predicateId"].str ?: return null
            val source = json["source"].obj
            return MemoryAssertion(
                id, subject, predicate,
                json["value"].takeUnless { it == null || it is JsonNull }, json["objectId"].str,
                json["assertedAt"].long ?: 0L, json["retractedAt"].long, json["evidence"].str,
                source?.get("kind").str, source?.get("id").str,
            )
        }
    }
}

/** A predicate's definition: its name and type, so a value can be labelled and shown. */
@Immutable
data class MemoryPredicate(val id: String, val name: String, val valueType: MemoryValueType, val description: String, val label: String = Memory.labelOf(name)) {
    companion object {
        fun parse(json: JsonObject): MemoryPredicate? {
            val id = json["id"].str ?: return null
            val name = json["name"].str ?: id
            // Its hint's label where it has one, as the card has it.
            val label = json["ui"].obj?.get("label").str?.takeIf { it.isNotBlank() } ?: Memory.labelOf(name)
            return MemoryPredicate(id, name, MemoryField.valueType(json["valueType"].str), json["description"].str.orEmpty(), label)
        }
    }
}

/**
 * The graph as `GET /v0/memory/graph` answers it: every entity the reader
 * sees, every class, the predicates in use and the live assertions among
 * them. [truncated]: the server left some out to stay within its bounds.
 */
@Immutable
data class MemoryGraph(
    val entities: List<MemoryEntity>,
    val classes: List<MemoryClass>,
    val predicates: List<MemoryPredicate>,
    val assertions: List<MemoryAssertion>,
    val truncated: Boolean,
) {
    val byId: Map<String, MemoryEntity> = entities.associateBy { it.id }
    private val predicatesById = predicates.associateBy { it.id }
    private val classesById = classes.associateBy { it.id }
    private val bySubject: Map<String, List<MemoryAssertion>> = assertions.groupBy { it.subjectId }

    fun predicate(id: String): MemoryPredicate? = predicatesById[id]

    /** [field]'s label: its predicate's, hint included, else its name's. */
    fun label(field: MemoryField): String = predicate(field.predicateId)?.label ?: field.label
    fun memoryClass(id: String): MemoryClass? = classesById[id]

    /** The links drawn between two entities both shown: every live link, a record's to its class included. */
    val links: List<MemoryAssertion> = assertions.filter { it.live && it.objectId != null && it.subjectId in byId && it.objectId in byId && it.subjectId != it.objectId }

    /**
     * The classes the table offers, those with a record first, most records
     * first, then by name; a disabled class with no record is left out.
     */
    val tableClasses: List<Pair<MemoryClass, Int>> by lazy {
        val counts = HashMap<String, Int>()
        for (entity in entities) if (!entity.isClass) for (c in entity.classes.distinct()) counts[c] = (counts[c] ?: 0) + 1
        classes.filter { !it.disabled || (counts[it.id] ?: 0) > 0 }
            .map { it to (counts[it.id] ?: 0) }
            .sortedWith(compareByDescending<Pair<MemoryClass, Int>> { it.second }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.first.name })
    }

    /** [classId]'s records, by name. */
    fun records(classId: String): List<MemoryEntity> =
        entities.filter { !it.isClass && classId in it.classes }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })

    /** The live values [entityId] holds for [predicateId], oldest first. */
    fun values(entityId: String, predicateId: String): List<MemoryAssertion> =
        bySubject[entityId].orEmpty().filter { it.live && it.predicateId == predicateId }

    companion object {
        fun parse(json: JsonObject): MemoryGraph? {
            val entities = json["entities"].arr ?: return null
            return MemoryGraph(
                entities.mapNotNull { it.obj?.let(MemoryEntity::parse) },
                json["classes"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryClass::parse) },
                json["predicates"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryPredicate::parse) },
                json["assertions"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryAssertion::parse) },
                json["truncated"].bool == true,
            )
        }
    }
}

/**
 * One entity as `GET /v0/memory/entities/:id` answers it: what is said
 * about it (retracted statements too, as history), what links to it, the
 * entities and predicates those name, and its card ([ui], a Gen UI render
 * document the server laid out from the predicates' hints).
 */
@Immutable
data class MemoryEntityPage(
    val entity: MemoryEntity,
    val assertions: List<MemoryAssertion>,
    val incoming: List<MemoryAssertion>,
    val related: Map<String, MemoryEntity>,
    val predicates: Map<String, MemoryPredicate>,
    val ui: JsonObject?,
) {
    /** What it links to and what links to it, live: each with the predicate's name and the entity on the other end. */
    val outgoingLinks: List<MemoryAssertion> get() = assertions.filter { it.live && it.objectId != null && it.predicateId != Memory.CLASS }
    val incomingLinks: List<MemoryAssertion> get() = incoming.filter { it.live && it.predicateId != Memory.CLASS }

    /** Every statement, newest first: its history. */
    val history: List<MemoryAssertion> get() = assertions.sortedByDescending { it.retractedAt ?: it.assertedAt }

    fun predicateLabel(id: String): String = predicates[id]?.label ?: Memory.labelOf(id)

    companion object {
        fun parse(json: JsonObject): MemoryEntityPage? {
            val entity = json["entity"].obj?.let(MemoryEntity::parse) ?: return null
            return MemoryEntityPage(
                entity,
                json["assertions"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryAssertion::parse) },
                json["incoming"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryAssertion::parse) },
                json["related"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryEntity::parse) }.associateBy { it.id },
                json["predicates"].arr.orEmpty().mapNotNull { it.obj?.let(MemoryPredicate::parse) }.associateBy { it.id },
                json["ui"].obj,
            )
        }
    }
}

/** A literal value as text: a string as it is, a number or boolean as JSON writes it, anything else compact JSON. */
fun MemoryAssertion.literal(): String = when (val v = value) {
    null -> ""
    is JsonPrimitive -> v.content
    else -> v.toString()
}
