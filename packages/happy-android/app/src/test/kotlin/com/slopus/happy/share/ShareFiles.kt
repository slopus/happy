package com.slopus.happy.share

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import org.robolectric.Robolectric
import java.io.File
import java.io.FileNotFoundException

/** Another app's provider: files by their path, each with the name, type and size it claims. */
internal class ShareFiles : ContentProvider() {
    class Item(val bytes: ByteArray, val name: String?, val type: String?, val size: Long? = bytes.size.toLong(), val refuses: Boolean = false)

    val items = HashMap<String, Item>()
    /** How often each was opened. */
    val opened = ArrayList<String>()
    /** Runs before one is read, off the main thread: holds a share's copying. */
    @Volatile var beforeOpen: () -> Unit = {}

    override fun onCreate() = true
    override fun getType(uri: Uri): String? = items[uri.path]?.type
    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, sort: String?): Cursor? {
        val item = items[uri.path] ?: return null
        return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any?>(item.name, item.size)) }
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        beforeOpen()
        opened += uri.path!!
        val item = items[uri.path] ?: throw FileNotFoundException()
        if (item.refuses) throw SecurityException("No grant")
        val file = File.createTempFile("shared", null, context!!.cacheDir).apply { writeBytes(item.bytes) }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0

    /** Offers [item] at [path], and says its address. */
    fun put(path: String, bytes: ByteArray, name: String?, type: String?, size: Long? = bytes.size.toLong(), refuses: Boolean = false): Uri {
        items["/$path"] = Item(bytes, name, type, size, refuses)
        return Uri.parse("content://$AUTHORITY/$path")
    }

    companion object {
        const val AUTHORITY = "com.example.photos.files"

        fun install(authority: String = AUTHORITY): ShareFiles = Robolectric.buildContentProvider(ShareFiles::class.java).create(authority).get()
    }
}
