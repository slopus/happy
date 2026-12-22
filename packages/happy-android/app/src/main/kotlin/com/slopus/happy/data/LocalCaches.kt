package com.slopus.happy.data

import android.content.Context
import com.slopus.happy.attachments.RecentFiles
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.ui.attachments.attachmentCacheDir
import com.slopus.happy.ui.components.HappyImageLoader

/**
 * The files this app keeps outside the database: images picked to attach
 * (normalized copies), what other apps shared, and the image loader's caches, which hold decrypted
 * attachments in memory and downloaded pictures on disk, and the attachment
 * sheet's Recent files with their read grants. Logout wipes them with the
 * account.
 */
object LocalCaches {
    fun wipe(context: Context) {
        attachmentCacheDir(context).deleteRecursively()
        SharedInbox.wipe(context)
        HappyImageLoader.clear(context)
        RecentFiles(context).clear()
    }
}
