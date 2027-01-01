package io.github.akb4rezqy.unidrive

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

private const val PICK = 4101
private const val LOCK_METHODS = BIOMETRIC_WEAK or DEVICE_CREDENTIAL

/** What the React side asks of Android. The contract is in src/native/NativeUniDrive.ts. */
@ReactModule(name = UniDriveModule.NAME)
class UniDriveModule(private val context: ReactApplicationContext) : NativeUniDriveSpec(context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var picking: Pair<String?, Promise>? = null

    private val picked: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != PICK) return
            val (folder, promise) = picking ?: return
            picking = null
            val files = if (resultCode != Activity.RESULT_OK) emptyList() else data?.clipData?.let { clip -> List(clip.itemCount) { clip.getItemAt(it).uri } } ?: listOfNotNull(data?.data)
            enqueue(files, folder)
            promise.resolve(files.size.toDouble())
        }
    }

    init {
        context.addActivityEventListener(picked)
        Transfers.onChange = { text -> runCatching { emitOnTransfers(text) } }
        Shared.onChange = { runCatching { emitOnShared("") } }
    }

    override fun getName() = NAME

    override fun invalidate() {
        context.removeActivityEventListener(picked)
        Transfers.onChange = {}
        Shared.onChange = {}
        scope.cancel()
        super.invalidate()
    }

    // Session

    override fun load(promise: Promise) = answer(promise) {
        val keys = listOf("server", "access", "refresh", "user", "theme", "layout", "lock", "google")
        JSONObject().apply {
            for (key in keys) put(key, Session[key] ?: JSONObject.NULL)
            put("suggested", BuildConfig.SERVER)
            put("version", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
        }.toString()
    }

    override fun save(values: String, promise: Promise) = answer(promise) {
        val json = JSONObject(values)
        Session.put(json.keys().asSequence().associateWith { if (json.isNull(it)) null else json.getString(it) })
        if (json.has("refresh") && json.isNull("refresh")) {
            // Signed out: nothing may go on, or stay in the list, for the next person.
            Transfers.cancelAll()
            Transfers.clearFinished()
            context.cacheDir.resolve("opened").deleteRecursively()
            Thumbnails.clear(context)
        }
        null
    }

    override fun checkServer(address: String, promise: Promise) = answer(promise) {
        val url = Server.parse(address) ?: throw Refused("Enter an https:// address. http:// only works with a local IP address.")
        val healthy = try {
            Session.client.newCall(Request.Builder().url(url.newBuilder().addPathSegments("api/health").build()).build()).execute().use {
                it.isSuccessful && runCatching { JSONObject(it.body!!.string()).optString("status") == "ok" }.getOrDefault(false)
            }
        } catch (e: java.io.IOException) {
            throw Refused("Could not reach ${url.host}. Check the address and your connection.")
        }
        if (!healthy) throw Refused("There is no UniDrive server at ${url.host}.")
        url.toString().trimEnd('/')
    }

    // Transfers

    override fun pickAndUpload(folderId: String?, promise: Promise) {
        val activity = context.currentActivity ?: return promise.reject("busy", "Open the app first.")
        picking?.second?.resolve(0.0)
        picking = folderId to promise
        val intent = Intent(Intent.ACTION_GET_CONTENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        try {
            activity.startActivityForResult(intent, PICK)
        } catch (e: ActivityNotFoundException) {
            picking = null
            promise.reject("missing", "This phone has no app to choose files with.")
        }
    }

    private fun enqueue(files: List<Uri>, folderId: String?) {
        if (files.isEmpty()) return
        askForNotices()
        scope.launch(Dispatchers.IO) { Transfers.upload(context, files, folderId) }
    }

    override fun download(path: String, name: String, body: String?) {
        scope.launch {
            askForNotices()
            Transfers.download(context, path, name, body)
        }
    }

    /** Transfers work without this; the person only would not see them in the notification bar. */
    private fun askForNotices() {
        val activity = context.currentActivity ?: return
        if (Build.VERSION.SDK_INT < 33 || Session["askedNotices"] != null) return
        Session.put(mapOf("askedNotices" to "yes"))
        if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun transfers(promise: Promise) = promise.resolve(Transfers.toJson())
    override fun cancel(id: String) = Transfers.cancel(id)
    override fun clearFinished() = Transfers.clearFinished()

    override fun openDownloaded(id: String, promise: Promise) {
        val item = Transfers.find(id)?.takeIf { it.result != null } ?: return promise.reject("gone", "The file is not there any more.")
        try {
            context.startActivity(TransferService.openIntent(item))
            promise.resolve(null)
        } catch (e: ActivityNotFoundException) {
            promise.reject("missing", "No app on this phone opens this file. It is in Downloads/UniDrive.")
        }
    }

    override fun shared(promise: Promise) = answer(promise) {
        JSONArray(Shared.files.map { Transfers.describe(context, it).first }).toString()
    }

    override fun uploadShared(folderId: String?) {
        scope.launch { enqueue(Shared.take(), folderId) }
    }

    override fun dropShared() {
        Shared.take()
    }

    // The phone

    override fun preview(fileId: String, name: String, mimeType: String) {
        val intent = Intent(context, ViewerActivity::class.java).putExtra("id", fileId).putExtra("name", name).putExtra("mime", mimeType)
        context.currentActivity?.startActivity(intent)
    }

    override fun thumbnail(fileId: String, sizeBytes: Double, promise: Promise) {
        scope.launch {
            // Without a picture the list shows its icon, so a failure needs no message.
            promise.resolve(runCatching { Thumbnails.get(context, fileId, sizeBytes.toLong()) }.getOrNull()?.let { Uri.fromFile(it).toString() })
        }
    }

    override fun copy(text: String) {
        context.getSystemService<ClipboardManager>()?.setPrimaryClip(ClipData.newPlainText("UniDrive", text))
    }

    override fun browse(url: String, promise: Promise) {
        val address = Uri.parse(url)
        val activity = context.currentActivity
        if (activity == null || address.scheme !in setOf("https", "http")) return promise.reject("address", "This address cannot be opened.")
        try {
            // Google refuses sign-in inside other apps, so it always opens in the browser.
            CustomTabsIntent.Builder().build().launchUrl(activity, address)
            promise.resolve(null)
        } catch (e: ActivityNotFoundException) {
            promise.reject("missing", "This phone has no browser.")
        }
    }

    override fun canLock(promise: Promise) =
        promise.resolve(BiometricManager.from(context).canAuthenticate(LOCK_METHODS) == BiometricManager.BIOMETRIC_SUCCESS)

    override fun unlock(promise: Promise) {
        scope.launch {
            val activity = context.currentActivity as? FragmentActivity ?: return@launch promise.resolve(false)
            val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = promise.resolve(true)
                override fun onAuthenticationError(code: Int, message: CharSequence) = promise.resolve(false)
            })
            prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle("Unlock UniDrive").setAllowedAuthenticators(LOCK_METHODS).build())
        }
    }

    private fun answer(promise: Promise, work: () -> Any?) {
        scope.launch(Dispatchers.IO) {
            try {
                promise.resolve(work())
            } catch (e: Exception) {
                promise.reject("failed", e.message ?: "Something went wrong.", e)
            }
        }
    }

    companion object {
        const val NAME = "UniDrive"
    }
}

class UniDrivePackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == UniDriveModule.NAME) UniDriveModule(reactContext) else null

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(UniDriveModule.NAME to ReactModuleInfo(UniDriveModule.NAME, UniDriveModule.NAME, false, false, false, true))
    }
}
