package com.slopus.happy.fixture

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.slopus.happy.HappyApplication
import com.slopus.happy.R
import com.slopus.happy.call.CallActivity
import com.slopus.happy.call.CallState
import com.slopus.happy.ui.connect.QrScannerActivity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.regex.Pattern

/**
 * The QR scanner, an activity of its own, under the app's call bar. The app's
 * controller draws the bar from a fixture, with no call, microphone or
 * provider. The bar is on top and the scanner's close button sits below it.
 * The camera is granted first, so no system dialog shows. There is no
 * Compose rule here: one would take over the scanner's camera effects. The
 * shot goes to the app's external files under `call-bar/`.
 */
@RunWith(AndroidJUnit4::class)
class CallBarScannerShot {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val app = instrumentation.targetContext
    private val dir = File(app.getExternalFilesDir(null), "call-bar").apply { mkdirs() }

    @Test
    fun overScanner() {
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, android.Manifest.permission.CAMERA)
        val graph = runBlocking { (app.applicationContext as HappyApplication).graphReady.await() }
        instrumentation.runOnMainSync { graph.calls.showFixture(CallState.Active(CallActivity.Listening, false, SystemClock.elapsedRealtime() - 42_000), 0f) }
        try {
            ActivityScenario.launch(QrScannerActivity::class.java).use {
                device.wait(Until.hasObject(By.desc(app.getString(R.string.call_end))), 5_000)
                device.wait(Until.hasObject(By.desc(app.getString(R.string.scan_close))), 5_000)
                device.waitForIdle()
                device.takeScreenshot(File(dir, "light-over-scanner.png"))
                // Accessibility nodes are replaced while the scanner appears.
                // Read immutable geometry after it settles, never from stale objects.
                val end = checkNotNull(device.findObject(By.desc(app.getString(R.string.call_end)))) { "the scanner shows the bar's End" }.visibleBounds
                val close = checkNotNull(device.findObject(By.desc(app.getString(R.string.scan_close)))) { "the scanner's close is there" }.visibleBounds
                val summary = checkNotNull(device.findObject(By.desc(Pattern.compile("Voice call.*")))) { "the bar's summary is read" }.visibleBounds
                android.util.Log.i("CallBarShots", "scanner: summary=$summary end=$end close=$close")
                assertTrue("close starts below the bar ($close vs $end)", close.top >= end.bottom)
            }
        } finally {
            instrumentation.runOnMainSync { graph.calls.close() }
        }
    }
}
