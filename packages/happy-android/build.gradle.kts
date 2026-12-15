import java.nio.file.Files
import java.util.concurrent.ConcurrentLinkedQueue

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.android.test) apply false
    alias(libs.plugins.androidx.baselineprofile) apply false
    // AGP 9 compiles Kotlin itself. Declaring KGP here pins the Kotlin version
    // AGP uses to the catalog's, so the compose and serialization plugins match it.
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}

// Keep JVM and Robolectric scratch on the workspace disk, including on test failure.
abstract class TestScratch : BuildService<BuildServiceParameters.None>, AutoCloseable {
    private val folders = ConcurrentLinkedQueue<File>()

    fun create(parent: File): File = Files.createTempDirectory(parent.toPath(), "run-").toFile().also { folders.add(it) }

    override fun close() {
        folders.forEach { it.deleteRecursively() }
    }
}

val testScratch = gradle.sharedServices.registerIfAbsent("happyTestScratch", TestScratch::class) {}
subprojects {
    tasks.withType<Test>().configureEach {
        usesService(testScratch)
        // A local, so the action captures the service and not the script (configuration cache).
        val scratch = testScratch
        doFirst {
            val folder = scratch.get().create(temporaryDir).absolutePath
            systemProperty("java.io.tmpdir", folder)
            environment("TMPDIR", folder)
            environment("TEMP", folder)
            environment("TMP", folder)
        }
    }
}
