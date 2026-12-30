package com.slopus.happy.artifacts

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient

/**
 * Where an artifact is: in the catalog, or held by a task
 * ([com.slopus.happy.content.ContentKind.Artifact]), under its agent's ID.
 * Both have the same versions, files, page API and actions, each under its
 * own [route], and neither route answers the other's IDs.
 *
 * Agents' and artifacts' IDs share one alphabet and an artifact's can be
 * chosen, so an ID alone says neither which artifact is meant nor who may
 * read it. Whatever is read, kept, granted or remembered of one goes by its
 * source: [route] on the wire, [key] and [fileKey] on this phone, and never
 * the ID in an answer, which a task's versions have in `artifactId` too.
 */
@Immutable
sealed interface ArtifactSource {
    val id: String

    /** Its route, which every other of its routes begins with. */
    val route: String

    /** Its name on this phone, unlike any other's of either source. */
    val key: String

    /** [key] as a file name says it: what is staged of it for other apps. */
    val fileKey: String

    /** The catalog's artifact [id]: everyone's on the server. */
    data class Catalog(override val id: String) : ArtifactSource {
        override val route: String get() = "/v0/artifacts/${AgentClient.escape(id)}"
        override val key: String get() = "artifact/$id"
        override val fileKey: String get() = "artifact-$id"
    }

    /** The one the task of agent [id] holds: whoever may read the task may read it. */
    data class Task(override val id: String) : ArtifactSource {
        override val route: String get() = "/v0/task-artifacts/${AgentClient.escape(id)}"
        override val key: String get() = "task-artifact/$id"
        override val fileKey: String get() = "task-artifact-$id"

        companion object {
            /** The event of a new version, whose agent is `taskArtifactId`; the catalog's are `artifact.…`. */
            const val UPDATED = "taskArtifact.updated"
        }
    }
}
