package com.slopus.happy.onboarding

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test

class OnboardingVectorsTest {
    private val file = File("../../../docs/onboarding-flow/vectors.json")
    private val scenarios = mapOf(
        "walk" to "read:steps opened shown:home shown:walk settled leave:profile leave:inference completed:1:chief landed shown:other",
        "joined" to "opened:join shown:home read:finished settled completed:0:late completed:1:chief landed shown:other settled",
        "profileSaved" to "opened:profiled shown:home read:steps shown:walk settled leave:inference completed:1 shown:home completed:1:late",
        "exit" to "shown:home read:steps shown:walk exit shown:home read:steps read:block shown:walk exit shown:home read:block shown:other opened shown:home",
        "quiet" to "shown:home read:empty completed:1:chief read:empty shown:other shown:home read:steps",
        "offline" to "opened:join shown:home settled read:empty completed:1",
        "legacy" to "opened:join shown:home read:legacy",
        "chatFirst" to "opened:join shown:home read:chat read:chat settled completed:0:late completed:1:chief landed read:started settled",
        "chatReturning" to "opened:join shown:home read:started shown:home",
        "chatRecover" to "opened shown:home read:chat completed:1:chief landed read:started settled",
    )

    private fun event(text: String): Event {
        val parts = text.split(':')
        val arg = parts.getOrNull(1)
        return when (parts.first()) {
            "opened" -> Event.Opened(arg != null, arg == "profiled")
            "shown" -> Event.Shown(Top.entries.single { it.name.lowercase() == arg })
            "read" -> Event.Read(when (arg) {
                "steps" -> CloudOnboarding(false, gates = listOf(
                    OnboardingGate("profile", kind = OnboardingGate.Kind.Profile),
                    OnboardingGate("inference", kind = OnboardingGate.Kind.Inference(emptyList(), false)),
                ))
                "block" -> CloudOnboarding(false, gates = listOf(OnboardingGate("profile", blocking = true, requirement = OnboardingGate.Requirement.Required, kind = OnboardingGate.Kind.Profile)))
                "empty" -> CloudOnboarding(false)
                "finished" -> CloudOnboarding(true)
                "legacy" -> CloudOnboarding(true, legacy = true)
                "chat", "started" -> CloudOnboarding.parse(Json.parseToJsonElement("""{
                    "gates":[],"finished":true,"person":{"finished":${arg == "started"}},
                    "chatFirst":{"version":1,"model":"fable","prompt":"ask"},
                    "desktopHandoff":{"state":"${if (arg == "started") "complete" else "none"}","required":false}
                }""").jsonObject).withComputerStep(null)
                else -> error(text)
            })
            "leave" -> Event.Leave(parts[1])
            "completed" -> Event.Completed(parts[1].toInt(), parts.getOrNull(2))
            "exit" -> Event.Exit
            "landed" -> Event.Landed
            "settled" -> Event.Settled
            else -> error(text)
        }
    }

    private fun replay(events: List<String>): List<JsonObject> {
        var flow = OnboardingFlow()
        return events.map { text ->
            val next = step(flow, event(text))
            flow = next.flow
            buildJsonObject {
                put("event", text)
                put("screen", when (val screen = flow.screen) {
                    Screen.Away -> "away"
                    Screen.Walking -> "walking"
                    is Screen.Finishing -> "finishing:${screen.ticket}"
                    is Screen.Landing -> "landing:${screen.agent}"
                    Screen.Intro -> "intro"
                })
                flow.pinned?.let { put("gate", it) }
                put("covered", flow.covered)
                next.complete?.let { put("complete", it.ticket) }
            }
        }
    }

    @Test
    fun sharedTraces() {
        val traces = scenarios.mapValues { replay(it.value.split(' ')) }
        if (System.getenv("UPDATE_ONBOARDING_VECTORS") == "1") {
            file.writeText(traces.entries.joinToString(",\n", "{\n  \"start\":{\"screen\":\"away\",\"covered\":false},\n  \"scenarios\":{\n", "\n  }\n}\n") { (name, rows) ->
                rows.joinToString(",\n      ", "    \"$name\":[\n      ", "\n    ]")
            })
        }
        val json = Json.parseToJsonElement(file.readText()).jsonObject
        assertEquals(Json.parseToJsonElement("""{"screen":"away","covered":false}"""), json.getValue("start"))
        val saved = json.getValue("scenarios").jsonObject.mapValues { it.value.jsonArray }
        assertEquals(traces, saved)
        for ((name, rows) in saved) assertEquals(name, rows, replay(rows.map { it.jsonObject.getValue("event").jsonPrimitive.content }))
    }
}
