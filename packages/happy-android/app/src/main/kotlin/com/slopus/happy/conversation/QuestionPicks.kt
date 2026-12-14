package com.slopus.happy.conversation

// A waiting question's ticks and custom answers, as the screen keeps them
// until Submit or a typed answer sends them (iOS 7f6355041 `ChatItem.Ask`;
// desktop's `toggleValue`, `pendingQuestionAnswer`).

/** Every required prompt has an answer: Submit may go. */
fun Question.complete(answers: Map<String, List<String>>): Boolean =
    prompts.isNotEmpty() && prompts.all { !it.required || !answers[it.id].isNullOrEmpty() }

/** A pick of [label] on prompt [promptId]: one alone, or one more of many, taken back when picked again. */
fun Question.picking(picked: Map<String, List<String>>, promptId: String, label: String): Map<String, List<String>> {
    val current = picked[promptId].orEmpty()
    val many = prompts.firstOrNull { it.id == promptId }?.multiSelect ?: false
    val next = when {
        label in current -> current - label
        many -> current + label
        else -> listOf(label)
    }
    return picked + (promptId to next)
}

/**
 * Each prompt's answer from its ticks and its [custom] words: a custom
 * answer is a value no option is labelled. One choice: the words, when
 * there are any, are the answer in place of a tick; many: they go with
 * the ticks. Blank words are no answer.
 */
fun Question.formAnswers(picked: Map<String, List<String>>, custom: Map<String, String>): Map<String, List<String>> =
    prompts.associate { prompt ->
        val ticked = picked[prompt.id].orEmpty()
        val words = custom[prompt.id]?.trim().orEmpty()
        prompt.id to when {
            words.isEmpty() -> ticked
            prompt.multiSelect -> ticked + words
            else -> listOf(words)
        }
    }

/** What an answered prompt's field shows: its values no option is labelled. */
fun Question.Prompt.customAnswer(values: List<String>): String {
    val labels = options.mapTo(HashSet()) { it.label }
    return values.filterNot { it in labels }.joinToString(", ")
}

/**
 * What a message typed in the composer answers: each prompt its form
 * answer, else the [typed] words; [TypedAnswer.textUsed] when any prompt took them.
 */
fun Question.answers(picked: Map<String, List<String>>, typed: String): TypedAnswer {
    var textUsed = false
    val answers = prompts.associate { prompt ->
        val chosen = picked[prompt.id].orEmpty()
        if (chosen.isEmpty()) {
            textUsed = true
            prompt.id to listOf(typed)
        } else {
            prompt.id to chosen
        }
    }
    return TypedAnswer(answers, textUsed)
}

data class TypedAnswer(val answers: Map<String, List<String>>, val textUsed: Boolean)
