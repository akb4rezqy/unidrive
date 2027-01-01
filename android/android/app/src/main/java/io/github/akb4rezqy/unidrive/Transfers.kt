package io.github.akb4rezqy.unidrive

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import okhttp3.Call
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URLDecoder
import java.util.concurrent.atomic.AtomicLong

enum class State { Waiting, Running, Done, Failed, Cancelled }

/** One upload or download. Everything that changes is written by the service's worker, apart from cancelling. */
class Transfer(val id: Long, val upload: Boolean, @Volatile var name: String, val source: Uri?, val folderId: String?, val path: String?, val body: String?) {
    @Volatile var state = State.Waiting
    @Volatile var done = 0L
    @Volatile var total = -1L
    @Volatile var error: String? = null
    @Volatile var result: Uri? = null
    @Volatile var mime: String? = null
    @Volatile var call: Call? = null
    val active get() = state == State.Waiting || state == State.Running

    fun toJson(): JSONObject = JSONObject().put("id", id.toString()).put("upload", upload).put("name", name)
        .put("state", state.name.lowercase()).put("done", done).put("total", total).put("error", error ?: JSONObject.NULL)
}

object Transfers {
    private val ids = AtomicLong()
    private val list = ArrayList<Transfer>()
    private var told = 0L
    var onChange: (String) -> Unit = {}

    @Synchronized fun all(): List<Transfer> = list.toList()
    fun toJson(): String = JSONArray(all().map { it.toJson() }).toString()
    @Synchronized fun next(): Transfer? = list.firstOrNull { it.state == State.Waiting }?.also { it.state = State.Running }
    fun find(id: String): Transfer? = all().firstOrNull { it.id.toString() == id }

    fun upload(context: Context, files: List<Uri>, folderId: String?) =
        add(context, files.map { Transfer(ids.incrementAndGet(), true, describe(context, it).first, it, folderId, null, null) })

    fun download(context: Context, path: String, name: String, body: String?) =
        add(context, listOf(Transfer(ids.incrementAndGet(), false, name, null, null, path, body)))

    private fun add(context: Context, items: List<Transfer>) {
        if (items.isEmpty()) return
        synchronized(this) { list += items }
        changed()
        ContextCompat.startForegroundService(context, Intent(context, TransferService::class.java))
    }

    fun cancel(id: String) {
        val item = find(id) ?: return
        synchronized(this) { if (item.active) item.state = State.Cancelled }
        item.call?.cancel()
        changed()
    }

    fun cancelAll(reason: String? = null) {
        for (item in all().filter { it.active }) {
            synchronized(this) { item.state = if (reason == null) State.Cancelled else State.Failed; item.error = reason }
            item.call?.cancel()
        }
        changed()
    }

    fun clearFinished() {
        synchronized(this) { list.removeAll { !it.active } }
        changed()
    }

    fun changed() = onChange(toJson())

    /** For progress, which comes far more often than anyone can read. */
    fun progressed() {
        val now = SystemClock.elapsedRealtime()
        if (now - told < 300) return
        told = now
        changed()
    }

    fun describe(context: Context, uri: Uri): Pair<String, Long> {
        var name: String? = null
        var size = -1L
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) {
                    name = it.getString(0)
                    if (!it.isNull(1)) size = it.getLong(1)
                }
            }
        }
        return (name?.ifBlank { null } ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file") to size
    }
}

private class Cancelled : IOException("Cancelled")

private const val CHUNK = 8L * 1024 * 1024
private const val TRIES = 5
private val OCTETS = "application/octet-stream".toMediaTypeOrNull()!!

/** The name in Content-Disposition; the encoded form carries any language. */
fun fileNameFrom(header: String?): String? {
    if (header == null) return null
    Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE).find(header)?.let { match ->
        runCatching { URLDecoder.decode(match.groupValues[1].replace("+", "%2B"), "UTF-8") }.getOrNull()?.let { return it }
    }
    return Regex("filename=\"([^\"]+)\"").find(header)?.groupValues?.get(1)
}

/** Keeps OkHttp from quietly sending a body again after a dropped line, since the server may already have it. */
private class Once(private val body: RequestBody) : RequestBody() {
    override fun contentType() = body.contentType()
    override fun contentLength() = body.contentLength()
    override fun isOneShot() = true
    override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
}

/** Does the work for one transfer. Blocks; runs on the service's worker. */
class Runner(private val context: Context, private val item: Transfer, private val client: OkHttpClient = Session.signedIn) {
    private val files = context.contentResolver

    fun run() {
        if (item.upload) upload() else download()
    }

    private fun send(request: Request): Response {
        val call = client.newCall(request)
        item.call = call
        // Cancelling may have happened just before the call was there to cancel.
        if (item.state != State.Running) throw Cancelled()
        return call.execute()
    }

    /** Tries again after a dropped connection, a little later each time. Progress starts the count over. */
    private fun <T> persist(onRetry: () -> Unit = {}, attempt: () -> T): T {
        var tries = 0
        var reached = item.done
        while (true) {
            try {
                return attempt()
            } catch (e: IOException) {
                if (e is Refused || item.state != State.Running) throw e
                if (item.done > reached) { tries = 0; reached = item.done }
                if (++tries >= TRIES) throw e
                repeat(tries * 20) { if (item.state == State.Running) Thread.sleep(100) }
                if (item.state != State.Running) throw Cancelled()
                runCatching(onRetry)
            }
        }
    }

    private fun moved(bytes: Long) {
        item.done = bytes
        Transfers.progressed()
    }

    // Uploads

    private fun upload() {
        val uri = item.source!!
        item.mime = files.getType(uri) ?: "application/octet-stream"
        var size = Transfers.describe(context, uri).second
        // Some apps do not say how big a file is, or say 0; the server needs to know first.
        if (size <= 0) size = open(uri).use { input -> val buffer = ByteArray(1 shl 16); var n = 0L; while (true) { val r = input.read(buffer); if (r < 0) break; n += r; if (item.state != State.Running) throw Cancelled() }; n }
        if (size == 0L) throw Refused("The file is empty.")
        item.total = size
        if (size > CHUNK) {
            val details = JSONObject().put("fileName", item.name).put("mimeType", item.mime).put("sizeBytes", size.toString()).put("folderId", item.folderId ?: JSONObject.NULL)
            val start = persist { send(Request.Builder().url(Session.url("/uploads/resumable/init")).post(details.toString().toRequestBody(JSON_TYPE)).build()).orThrow().use { JSONObject(it.body!!.string()) } }
            if (start.getString("provider") == "google_drive") return uploadChunks(uri, size, start.getString("sessionId"))
        }
        // A repeat could store the file twice, so a single request is only sent once.
        // An idle connection may be dead without this phone knowing, so that one try gets a new one.
        client.connectionPool.evictAll()
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
            // The server reads these before the file, so they have to come first.
            .addFormDataPart("sizeBytes", size.toString())
            .addFormDataPart("fileName", item.name)
            .addFormDataPart("mimeType", item.mime!!)
        item.folderId?.let { form.addFormDataPart("folderId", it) }
        form.addFormDataPart("file", item.name, Part(uri, 0, size, item.mime!!.toMediaTypeOrNull() ?: OCTETS))
        val answer = send(Request.Builder().url(Session.url("/uploads")).post(Once(form.build())).build()).orThrow().use { it.body!!.string() }
        // The server can accept the request and still report the file as failed.
        runCatching { JSONObject(answer).optJSONArray("failed")?.optJSONObject(0) }.getOrNull()?.let { throw Refused(it.optString("message", "Upload failed.")) }
    }

    private fun uploadChunks(uri: Uri, size: Long, session: String) {
        var at = 0L
        var finished = false
        while (!finished && at < size) {
            persist(onRetry = {
                // The last piece may have arrived even though its answer did not.
                send(Request.Builder().url(Session.url("/uploads/resumable/status/$session")).build()).orThrow().use {
                    val status = JSONObject(it.body!!.string())
                    when (status.optString("status")) {
                        "completed" -> finished = true
                        "uploading" -> at = status.getString("offset").toLong()
                    }
                }
            }) {
                if (!finished && at < size) {
                    val end = minOf(at + CHUNK, size)
                    val request = Request.Builder().url(Session.url("/uploads/resumable/chunk/$session"))
                        .header("Content-Range", "bytes $at-${end - 1}/$size").put(Once(Part(uri, at, end - at, OCTETS))).build()
                    send(request).orThrow().close()
                    at = end
                }
            }
            moved(at)
        }
    }

    private fun open(uri: Uri): InputStream = try {
        files.openInputStream(uri) ?: throw Refused("The file cannot be read any more.")
    } catch (e: SecurityException) {
        throw Refused("The other app no longer shares this file.")
    } catch (e: java.io.FileNotFoundException) {
        throw Refused("The file cannot be read any more.")
    }

    /** A slice of a file, read while it is sent so that it never sits in memory. */
    private inner class Part(val uri: Uri, val from: Long, val length: Long, val type: MediaType) : RequestBody() {
        override fun contentType() = type
        override fun contentLength() = length
        override fun writeTo(sink: BufferedSink) {
            open(uri).use { input ->
                var skip = from
                val buffer = ByteArray(1 shl 16)
                while (skip > 0) {
                    val jumped = input.skip(skip)
                    if (jumped > 0) skip -= jumped
                    else { val read = input.read(buffer, 0, minOf(skip, buffer.size.toLong()).toInt()); if (read < 0) throw Refused("The file changed while uploading."); skip -= read }
                }
                var left = length
                while (left > 0) {
                    val read = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
                    if (read < 0) throw Refused("The file changed while uploading.")
                    sink.write(buffer, 0, read)
                    left -= read
                    moved(from + length - left)
                }
            }
        }
    }

    // Downloads

    private fun download() {
        val request = Request.Builder().url(Session.url(item.path!!))
        item.body?.let { request.post(it.toRequestBody(JSON_TYPE)) }
        var target: Uri? = null
        try {
            persist {
                val from = if (target != null && item.body == null) item.done else 0L
                if (from > 0) request.header("Range", "bytes=$from-") else request.removeHeader("Range")
                val answer = send(request.build())
                if (answer.code == 416 && item.total == from) { answer.close(); return@persist }
                answer.orThrow().use { response ->
                    val body = response.body!!
                    val resumed = response.code == 206 && from > 0
                    if (target == null) {
                        item.name = (fileNameFrom(response.header("Content-Disposition")) ?: item.name).replace(Regex("[/\\\\\\u0000-\\u001f]"), "_")
                        item.mime = mimeOf(item.name, body.contentType())
                        target = create(item.name, item.mime!!)
                        item.result = target
                    }
                    val start = if (resumed) from else 0L
                    item.total = if (body.contentLength() >= 0) start + body.contentLength() else -1
                    files.openFileDescriptor(target!!, "rw")!!.use { descriptor ->
                        FileOutputStream(descriptor.fileDescriptor).use { output ->
                            output.channel.truncate(start)
                            output.channel.position(start)
                            val buffer = ByteArray(1 shl 16)
                            var at = start
                            val input = body.byteStream()
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) break
                                output.write(buffer, 0, read)
                                at += read
                                moved(at)
                            }
                        }
                    }
                }
            }
            files.update(target!!, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            target?.let { runCatching { files.delete(it, null, null) } }
            item.result = null
            throw e
        }
    }

    private fun mimeOf(name: String, type: MediaType?): String {
        val known = type?.let { "${it.type}/${it.subtype}" }
        if (known != null && known != "application/octet-stream") return known
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
    }

    private fun create(name: String, mime: String): Uri = files.insert(
        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
        ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/UniDrive")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        },
    ) ?: throw Refused("Android did not allow saving to Downloads.")
}
