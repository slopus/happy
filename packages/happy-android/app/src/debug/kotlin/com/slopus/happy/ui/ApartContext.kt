package com.slopus.happy.ui

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import com.slopus.happy.auth.AndroidKeyStoreKeys
import com.slopus.happy.auth.SecureStoreKeys
import java.io.File

/** The app's context with preferences and files of its own under [name], so a fixture that runs the whole app never touches a real sign-in. */
class ApartContext(base: Context, private val name: String) : ContextWrapper(base) {
    private val root = File(base.filesDir, name)
    private val names = File(root, "prefs")
    private fun folder(name: String) = File(root, name).also { it.mkdirs() }

    override fun getApplicationContext(): Context = this
    override fun getSharedPreferences(name: String?, mode: Int): SharedPreferences {
        names.mkdirs()
        File(names, name.orEmpty()).createNewFile()
        return super.getSharedPreferences("${this.name}.$name", mode)
    }
    override fun getFilesDir(): File = folder("files")
    override fun getNoBackupFilesDir(): File = folder("no-backup")
    override fun getCacheDir(): File = folder("cache")

    fun clear() {
        names.list()?.forEach { super.getSharedPreferences("$name.$it", Context.MODE_PRIVATE).edit().clear().commit() }
        root.deleteRecursively()
    }
}

/** Keys under names of their own: the app starts in this process too, and deletes keys it has no use for. */
class ApartKeys(private val name: String, private val keys: SecureStoreKeys = AndroidKeyStoreKeys()) : SecureStoreKeys {
    override fun secretKey(alias: String) = keys.secretKey("$name.$alias")
    override fun createSecretKey(alias: String) = keys.createSecretKey("$name.$alias")
    override fun privateKey(alias: String) = keys.privateKey("$name.$alias")
    override fun delete(alias: String) = keys.delete("$name.$alias")
}
