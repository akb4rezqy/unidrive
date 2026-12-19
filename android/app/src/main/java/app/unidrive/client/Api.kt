package app.unidrive.client

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit

data class User(val id: String, val name: String, val email: String, val role: String)
data class Folder(val id: String, val name: String, val parentId: String?, val shared: Boolean, val updatedAt: String)
data class ConnectedAccountRef(val email: String, val provider: String)
data class FileItem(
    val id: String, val name: String, val mimeType: String, val sizeBytes: String,
    val folderId: String?, val createdAt: String, val deletedAt: String?,
    val shared: Boolean, val connectedAccount: ConnectedAccountRef?
)
data class StorageAccount(
    val id: String, val provider: String, val email: String,
    val totalBytes: String?, val usedBytes: String, val availableBytes: String?
)
data class StorageSummary(
    val totalBytes: String, val usedBytes: String, val availableBytes: String,
    val accounts: List<StorageAccount>
)

class ApiException(val status: Int, message: String) : IOException(message)

class Session(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("unidrive", Context.MODE_PRIVATE)
    var serverUrl: String
        get() = prefs.getString("server", "https://uni.testweb.cv")!!.trimEnd('/')
        set(v) = prefs.edit().putString("server", v.trimEnd('/')).apply()
    var accessToken: String?
        get() = prefs.getString("access", null)
        set(v) = prefs.edit().putString("access", v).apply()
    var refreshToken: String?
        get() = prefs.getString("refresh", null)
        set(v) = prefs.edit().putString("refresh", v).apply()
    var theme: String?
        get() = prefs.getString("theme", null)
        set(v) = prefs.edit().putString("theme", v).apply()
    fun clearTokens() = prefs.edit().remove("access").remove("refresh").apply()
}

class Api(private val session: Session) {
    private val gson = Gson()
    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .writeTimeout(300, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json".toMediaType()

    private fun url(path: String) = session.serverUrl + "/api" + path

    private fun execute(request: Request): String {
        client.newCall(request).execute().use { res ->
            val body = res.body?.string() ?: ""
            if (!res.isSuccessful) {
                val msg = try {
                    JsonParser.parseString(body).asJsonObject.get("message")?.asString
                } catch (e: Exception) { null }
                throw ApiException(res.code, msg ?: "Request failed (${res.code})")
            }
            return body
        }
    }

    private fun request(path: String, method: String, body: RequestBody?, auth: Boolean): Request {
        val b = Request.Builder().url(url(path))
        if (auth) session.accessToken?.let { b.header("Authorization", "Bearer $it") }
        when (method) {
            "GET" -> b.get()
            "DELETE" -> if (body != null) b.delete(body) else b.delete()
            "POST" -> b.post(body ?: "".toRequestBody(jsonType))
            "PATCH" -> b.patch(body ?: "".toRequestBody(jsonType))
            "PUT" -> b.put(body ?: "".toRequestBody(jsonType))
        }
        return b.build()
    }

    private suspend fun refresh(): Boolean = withContext(Dispatchers.IO) {
        val rt = session.refreshToken ?: return@withContext false
        try {
            val body = execute(request("/auth/refresh", "POST", gson.toJson(mapOf("refreshToken" to rt)).toRequestBody(jsonType), false))
            val token = JsonParser.parseString(body).asJsonObject.get("accessToken")?.asString
            if (token != null) { session.accessToken = token; true } else false
        } catch (e: Exception) { false }
    }

    suspend fun raw(path: String, method: String = "GET", json: Any? = null): String = withContext(Dispatchers.IO) {
        val body = json?.let { gson.toJson(it).toRequestBody(jsonType) }
        try {
            execute(request(path, method, body, true))
        } catch (e: ApiException) {
            if (e.status == 401 && refresh()) {
                val retryBody = json?.let { gson.toJson(it).toRequestBody(jsonType) }
                execute(request(path, method, retryBody, true))
            } else throw e
        }
    }

    private fun parse(body: String): JsonObject = JsonParser.parseString(body).asJsonObject

    suspend fun login(server: String, email: String, password: String): User {
        session.serverUrl = server
        val body = withContext(Dispatchers.IO) {
            execute(request("/auth/login", "POST", gson.toJson(mapOf("email" to email, "password" to password)).toRequestBody(jsonType), false))
        }
        val o = parse(body)
        session.accessToken = o.get("accessToken").asString
        session.refreshToken = o.get("refreshToken").asString
        return gson.fromJson(o.get("user"), User::class.java)
    }

    suspend fun me(): User = gson.fromJson(parse(raw("/auth/me")).get("user"), User::class.java)

    suspend fun folders(): List<Folder> =
        gson.fromJson(parse(raw("/folders?all=1")).get("folders"), Array<Folder>::class.java).toList()

    suspend fun files(folderId: String?, query: String?): List<FileItem> {
        val path = when {
            !query.isNullOrBlank() -> "/files?q=" + java.net.URLEncoder.encode(query, "UTF-8")
            folderId != null -> "/files?folderId=$folderId"
            else -> "/files"
        }
        val all = gson.fromJson(parse(raw(path)).get("files"), Array<FileItem>::class.java).toList()
        // Root listing returns every file; keep only root-level ones.
        return if (folderId == null && query.isNullOrBlank()) all.filter { it.folderId == null } else all
    }

    suspend fun trash(): List<FileItem> =
        gson.fromJson(parse(raw("/files/trash")).get("files"), Array<FileItem>::class.java).toList()

    suspend fun createFolder(name: String, parentId: String?) {
        raw("/folders", "POST", mapOf("name" to name, "parentId" to parentId))
    }

    suspend fun rename(kind: String, id: String, name: String) {
        raw("/$kind/$id", "PATCH", mapOf("name" to name))
    }

    suspend fun deleteFiles(ids: List<String>) { raw("/files/batch", "DELETE", mapOf("fileIds" to ids)) }
    suspend fun deleteFolder(id: String) { raw("/folders/$id", "DELETE") }
    suspend fun restore(ids: List<String>) { raw("/files/batch/restore", "POST", mapOf("fileIds" to ids)) }
    suspend fun purge(ids: List<String>) { raw("/files/batch/permanent", "DELETE", mapOf("fileIds" to ids)) }

    suspend fun previewUrl(id: String): String =
        parse(raw("/files/$id/preview-token", "POST", emptyMap<String, String>())).get("url").asString

    suspend fun shareUrl(id: String): String =
        parse(raw("/files/$id/share", "POST", emptyMap<String, String>())).get("url").asString

    suspend fun storage(): StorageSummary = gson.fromJson(raw("/storage/summary"), StorageSummary::class.java)

    suspend fun download(id: String, dest: File, onProgress: (Int) -> Unit) = withContext(Dispatchers.IO) {
        fun open(): okhttp3.Response {
            val req = Request.Builder().url(url("/files/$id/download"))
                .header("Authorization", "Bearer ${session.accessToken}").build()
            return client.newCall(req).execute()
        }
        var res = open()
        if (res.code == 401 && refresh()) { res.close(); res = open() }
        res.use {
            if (!it.isSuccessful) throw ApiException(it.code, "Download failed (${it.code})")
            val total = it.body?.contentLength() ?: -1
            var done = 0L
            it.body!!.byteStream().use { input ->
                dest.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf); if (n < 0) break
                        out.write(buf, 0, n); done += n
                        if (total > 0) onProgress((done * 100 / total).toInt())
                    }
                }
            }
        }
    }

    suspend fun upload(
        name: String, mime: String, size: Long, folderId: String?,
        openStream: () -> InputStream, onProgress: (Int) -> Unit
    ) {
        if (size > 8L * 1024 * 1024) {
            val init = parse(raw("/uploads/resumable/init", "POST", mapOf(
                "fileName" to name, "mimeType" to mime, "sizeBytes" to size.toString(), "folderId" to folderId
            )))
            if (init.get("provider")?.asString == "google_drive") {
                val sessionId = init.get("sessionId").asString
                val chunk = 8L * 1024 * 1024
                openStream().use { input ->
                    var start = 0L
                    val buf = ByteArray(chunk.toInt())
                    while (start < size) {
                        var read = 0
                        while (read < buf.size && start + read < size) {
                            val n = input.read(buf, read, minOf(buf.size - read, (size - start - read).toInt()))
                            if (n < 0) break
                            read += n
                        }
                        val end = start + read
                        var lastError: Exception? = null
                        repeat(3) {
                            if (lastError == null || it > 0) {
                                try {
                                    putChunk(sessionId, buf.copyOf(read), start, end, size)
                                    lastError = null
                                } catch (e: Exception) { lastError = e }
                            }
                        }
                        lastError?.let { throw it }
                        start = end
                        onProgress((start * 100 / size).toInt())
                    }
                }
                return
            }
        }
        // Direct multipart: metadata fields must come before the file field.
        val bytes = withContext(Dispatchers.IO) { openStream().use { it.readBytes() } }
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("sizeBytes", size.toString())
            .addFormDataPart("fileName", name)
            .addFormDataPart("mimeType", mime)
        if (folderId != null) form.addFormDataPart("folderId", folderId)
        form.addFormDataPart("file", name, bytes.toRequestBody(mime.toMediaType()))
        withContext(Dispatchers.IO) {
            try {
                execute(request("/uploads", "POST", form.build(), true))
            } catch (e: ApiException) {
                if (e.status == 401 && refresh()) execute(request("/uploads", "POST", form.build(), true)) else throw e
            }
        }
        onProgress(100)
    }

    private suspend fun putChunk(sessionId: String, data: ByteArray, start: Long, end: Long, total: Long) =
        withContext(Dispatchers.IO) {
            fun build(): Request = Request.Builder()
                .url(url("/uploads/resumable/chunk/$sessionId"))
                .header("Authorization", "Bearer ${session.accessToken}")
                .header("Content-Range", "bytes $start-${end - 1}/$total")
                .put(data.toRequestBody("application/octet-stream".toMediaType()))
                .build()
            try {
                execute(build())
            } catch (e: ApiException) {
                if (e.status == 401 && refresh()) execute(build()) else throw e
            }
        }
}

fun formatBytes(raw: String?): String {
    val n = raw?.toLongOrNull() ?: return "—"
    if (n < 1024) return "$n B"
    val units = listOf("KB", "MB", "GB", "TB")
    var v = n.toDouble(); var i = -1
    while (v >= 1024 && i < units.size - 1) { v /= 1024; i++ }
    return String.format("%.1f %s", v, units[i])
}

fun formatDate(iso: String?): String {
    if (iso.isNullOrBlank()) return ""
    return try {
        val instant = java.time.Instant.parse(iso)
        java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy")
            .withZone(java.time.ZoneId.systemDefault()).format(instant)
    } catch (e: Exception) { iso.take(10) }
}
