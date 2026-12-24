package com.slopus.happy.connection

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Whether a Happy Cloud server lets its members in (the server's own
 * `GET /v0/server/access`): active as ever, on its waitlist, or banned.
 * A member holds a token in any state; a waitlisted or banned server
 * refuses every other route with `403 {"code":"server_waitlisted"}` or
 * `{"code":"server_banned"}`, which is never a sign-out: the tokens stay.
 */
@Serializable
enum class ServerAccess {
    Active,
    Waitlisted,
    Banned,
    ;

    companion object {
        /** `GET /v0/server/access`'s `access`: one this app doesn't know waits, as a waitlist does. */
        fun of(value: String?): ServerAccess = when (value) {
            "active" -> Active
            "banned" -> Banned
            else -> Waitlisted
        }

        /** The answer to `GET /v0/server/access`: a server without the route (404) lets everyone in. Null: not an answer to read. */
        fun answer(status: Int, contentType: String?, body: ByteArray): ServerAccess? = when (status) {
            200 -> code(body, "access")?.let(::of) ?: Waitlisted
            404 -> Active
            else -> refusal(status, contentType, body)
        }

        /** A route's refusal for the server's state (a JSON 403 with its `code`, `error` beside it or not), or null for any other answer. */
        fun refusal(status: Int, contentType: String?, body: ByteArray): ServerAccess? {
            if (status != 403 || contentType?.substringBefore(';')?.trim()?.equals("application/json", ignoreCase = true) != true) return null
            return when (code(body, "code")) {
                "server_waitlisted" -> Waitlisted
                "server_banned" -> Banned
                else -> null
            }
        }

        fun refusal(response: TransportResponse): ServerAccess? = refusal(response.status, response.headers["content-type"], response.body)

        private fun code(body: ByteArray, key: String): String? {
            val root = runCatching { Json.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
            return (root?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
        }
    }
}
