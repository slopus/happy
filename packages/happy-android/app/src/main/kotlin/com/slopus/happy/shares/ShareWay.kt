package com.slopus.happy.shares

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind

/**
 * A private document as the reader has it: its task and [owner], and whether
 * it is [open] to be shared at all (published, and not archived).
 */
@Immutable
data class PrivateDocument(val taskId: String, val owner: String?, val open: Boolean)

/**
 * What Share does with a thing, wherever it is pressed. A folder of the
 * sidebar and a private document are opened up to people ([People]); anything
 * else is sent to a chat as a link ([SendTo]).
 */
@Immutable
sealed interface ShareWay {
    /** Send to…: the link in a chat's draft, copied, or in another app. */
    data object SendTo : ShareWay

    /** The people sheet: those picked get [item] itself. Nothing is written or sent. */
    data class People(val item: PeopleItem) : ShareWay

    /** No Share is offered. */
    data object Nowhere : ShareWay

    companion object {
        /**
         * How [link] is shared. [document] is the private document it opens, null for anything else;
         * [folders] and [documents] are what the server shares with people (`capabilities.sidebarFolderShares`,
         * `privateDocumentShares`). A link to a private document or a folder opens nothing for whoever it is
         * sent to, or opens it to whoever finds it, so where the server doesn't share one it has no Share at
         * all, and only its owner shares a document.
         */
        fun of(link: HappyLink?, document: PrivateDocument?, me: String?, folders: Boolean, documents: Boolean): ShareWay = when {
            link is HappyLink.Folder -> if (folders) People(ShareItem.Folder(link.id)) else Nowhere
            document != null && link is HappyLink.Reference && link.kind == HappyReferenceKind.Agent ->
                if (documents && document.open && document.owner != null && document.owner == me) People(PeopleItem.Document(document.taskId)) else Nowhere
            else -> SendTo
        }
    }
}
