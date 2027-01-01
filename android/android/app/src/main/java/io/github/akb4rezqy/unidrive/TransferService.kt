package io.github.akb4rezqy.unidrive

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Keeps uploads and downloads going, one after the other, when the app is not on screen. */
class TransferService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val notices by lazy { getSystemService(NotificationManager::class.java) }
    private var worker: Job? = null
    private var ticker: Job? = null
    private var newest = 0
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        newest = startId
        notices.createNotificationChannel(NotificationChannel(RUNNING, "Transfers in progress", NotificationManager.IMPORTANCE_LOW))
        notices.createNotificationChannel(NotificationChannel(FINISHED, "Finished transfers", NotificationManager.IMPORTANCE_DEFAULT))
        ServiceCompat.startForeground(this, 1, progress(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        if (intent?.action == CANCEL) Transfers.cancelAll()
        if (worker == null) worker = scope.launch { work() }
        return START_NOT_STICKY
    }

    private suspend fun work() {
        awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "unidrive:transfer").apply { acquire(TimeUnit.HOURS.toMillis(6)) }
        ticker = scope.launch { while (true) { delay(1000); notices.notify(1, progress()) } }
        while (true) {
            val item = Transfers.next()
            if (item != null) {
                withContext(Dispatchers.IO) { perform(item) }
                finished(item)
            } else if (stopSelfResult(newest)) {
                // A newer start would have made this false, and the loop goes on with it.
                ticker?.cancel()
                return
            } else delay(50)
        }
    }

    private fun perform(item: Transfer) {
        var error: String? = null
        try {
            Runner(applicationContext, item).run()
        } catch (e: Refused) {
            error = e.message
        } catch (e: IOException) {
            android.util.Log.w("UniDrive", "Transfer stopped", e)
            error = if (e.message?.contains("ENOSPC") == true) "Not enough space on this phone." else "The connection was lost."
        } catch (e: Exception) {
            error = e.message ?: "Something went wrong."
        }
        synchronized(Transfers) {
            if (item.state == State.Running) {
                item.state = if (error == null) State.Done else State.Failed
                item.error = error
            }
        }
        item.call = null
        Transfers.changed()
    }

    private fun finished(item: Transfer) {
        if (item.state != State.Done && item.state != State.Failed) return
        val text = item.error ?: if (item.upload) "Uploaded to UniDrive" else "Saved in Downloads/UniDrive"
        val tap = if (item.state == State.Done && item.result != null) openIntent(item) else appIntent()
        val notice = NotificationCompat.Builder(this, FINISHED)
            .setSmallIcon(R.drawable.ic_transfer).setColor(getColor(R.color.brand))
            .setContentTitle(item.name).setContentText(text).setAutoCancel(true).setSilent(true)
            .setContentIntent(PendingIntent.getActivity(this, item.id.toInt(), tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED || android.os.Build.VERSION.SDK_INT < 33) {
            notices.notify(100 + item.id.toInt(), notice)
        }
    }

    private fun appIntent() = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private fun progress() = NotificationCompat.Builder(this, RUNNING).run {
        val left = Transfers.all().filter { it.active }
        val now = left.firstOrNull { it.state == State.Running } ?: left.firstOrNull()
        setSmallIcon(R.drawable.ic_transfer).setColor(getColor(R.color.brand)).setOngoing(true).setOnlyAlertOnce(true)
        setContentTitle(now?.name ?: "Transfers")
        setContentText(if (now == null) "Finishing" else (if (now.upload) "Uploading" else "Downloading") + if (left.size > 1) ", ${left.size - 1} waiting" else "")
        if (now != null && now.total > 0) setProgress(1000, (now.done * 1000 / now.total).toInt(), false) else setProgress(0, 0, true)
        setContentIntent(PendingIntent.getActivity(this@TransferService, 0, appIntent(), PendingIntent.FLAG_IMMUTABLE))
        addAction(0, "Cancel", PendingIntent.getService(this@TransferService, 0, Intent(this@TransferService, TransferService::class.java).setAction(CANCEL), PendingIntent.FLAG_IMMUTABLE))
        setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        build()
    }

    // Android 15 and later stop this kind of service after six hours in a day.
    override fun onTimeout(startId: Int, fgsType: Int) {
        Transfers.cancelAll("Android stopped this after six hours. Start it again.")
        stopSelf()
    }

    override fun onDestroy() {
        // Without this service Android may end the app at any time, so nothing may look as if it still runs.
        Transfers.cancelAll()
        awake?.takeIf { it.isHeld }?.release()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val RUNNING = "running"
        private const val FINISHED = "finished"
        private const val CANCEL = "cancel"

        fun openIntent(item: Transfer): Intent = Intent(Intent.ACTION_VIEW).setDataAndType(item.result, item.mime)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
