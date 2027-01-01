package io.github.akb4rezqy.unidrive

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.net.ConnectivityManager
import androidx.core.content.getSystemService
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.File

private const val SIDE = 480
private const val GOOD_ENOUGH = 300
private const val HEAD = 128 * 1024
private const val SMALL_FILE = 1_500_000L
private const val LARGEST = 40_000_000L

/**
 * Small pictures for the file list, kept in the cache. The server has them for most files.
 * For the rest, and with an older server, they are made here.
 * Photos from a camera carry a small copy of themselves at the start of the file, which costs little data.
 * The whole photo is fetched only when it is small, or on a connection that is not paid by the megabyte.
 */
@OptIn(ExperimentalCoroutinesApi::class)
object Thumbnails {
    private val worker = Dispatchers.IO.limitedParallelism(3)

    private fun folder(context: Context) = File(context.cacheDir, "thumbs")
    fun clear(context: Context) { folder(context).deleteRecursively() }

    /** The picture's file, or null when there is none to show for now. */
    suspend fun get(context: Context, id: String, size: Long): File? = withContext(worker) {
        val name = id.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val good = File(folder(context), "$name.jpg")
        val rough = File(folder(context), "$name.rough.jpg")
        if (good.exists()) return@withContext good
        runCatching { keep(fromServer(context, id), good) }.onSuccess { rough.delete(); return@withContext good }
        val whole = size in 1..SMALL_FILE || (size in 1..LARGEST && context.getSystemService<ConnectivityManager>()?.isActiveNetworkMetered == false)
        if (rough.exists() && !whole) return@withContext rough
        if (size > SMALL_FILE && !rough.exists()) {
            embedded(head(id))?.let { picture ->
                val target = if (maxOf(picture.width, picture.height) >= GOOD_ENOUGH) good else rough
                keep(picture, target)
                if (target == good || !whole) return@withContext target
            }
        }
        if (whole) runCatching { keep(shrunk(context, request(id).build()), good) }.onSuccess { rough.delete(); return@withContext good }
        rough.takeIf { it.exists() }
    }

    private fun request(id: String, what: String = "download") = Request.Builder().url(Session.url("/files/$id/$what"))
    private fun fromServer(context: Context, id: String) = shrunk(context, request(id, "thumbnail").build())

    private fun head(id: String): ByteArray =
        Session.signedIn.newCall(request(id).header("Range", "bytes=0-${HEAD - 1}").build()).execute().orThrow().use { answer ->
            val source = answer.body!!.source()
            source.request(HEAD.toLong())
            source.buffer.readByteArray(minOf(source.buffer.size, HEAD.toLong()))
        }

    private fun embedded(start: ByteArray): Bitmap? = runCatching {
        val exif = ExifInterface(ByteArrayInputStream(start))
        val bytes = exif.thumbnailBytes ?: return null
        val picture = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
        if (exif.rotationDegrees == 0) picture
        else Bitmap.createBitmap(picture, 0, 0, picture.width, picture.height, Matrix().apply { postRotate(exif.rotationDegrees.toFloat()) }, true)
    }.getOrNull()

    private fun shrunk(context: Context, request: Request): Bitmap {
        val copy = File.createTempFile("photo", null, context.cacheDir)
        try {
            Session.signedIn.newCall(request).execute().orThrow().use { answer ->
                copy.outputStream().use { answer.body!!.byteStream().copyTo(it) }
            }
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(copy)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val longest = maxOf(info.size.width, info.size.height)
                if (longest > SIDE) decoder.setTargetSize(maxOf(1, info.size.width * SIDE / longest), maxOf(1, info.size.height * SIDE / longest))
            }
        } finally {
            copy.delete()
        }
    }

    private fun keep(picture: Bitmap, target: File) {
        target.parentFile!!.mkdirs()
        // Written beside it first, so that a half-written picture is never shown.
        val part = File.createTempFile("part", null, target.parentFile)
        val format = if (picture.hasAlpha()) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
        part.outputStream().use { picture.compress(format, 82, it) }
        if (!part.renameTo(target)) part.delete()
    }
}
