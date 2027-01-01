package io.github.akb4rezqy.unidrive

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.core.content.IntentCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {
    override fun getMainComponentName() = "UniDrive"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun onCreate(savedInstanceState: Bundle?) {
        // React Native rebuilds its own screens, so old view state is not restored.
        super.onCreate(null)
        if (savedInstanceState == null) takeShared(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeShared(intent)
    }

    private fun takeShared(intent: Intent?) {
        val files = when (intent?.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return
        }
        // Only what other apps offer; a file:// address could point at this app's own data.
        val offered = files.filter { it.scheme == "content" && it.authority?.startsWith(packageName) != true }
        if (offered.isNotEmpty()) Shared.offer(offered)
    }
}

/** Files another app handed over, waiting for a folder. */
object Shared {
    @Volatile var files: List<Uri> = emptyList()
        private set
    var onChange: () -> Unit = {}

    fun offer(list: List<Uri>) {
        files = list
        onChange()
    }

    fun take(): List<Uri> = files.also { files = emptyList() }
}
