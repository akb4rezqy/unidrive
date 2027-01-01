package io.github.akb4rezqy.unidrive

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.text.TextUtils
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import kotlin.coroutines.coroutineContext

private const val TEXT_LIMIT = 512 * 1024
private const val OPEN_LIMIT = 300L * 1024 * 1024

/** Shows one file: pictures, video, sound, PDF and text. Nothing in a file is ever run as a page or script. */
@androidx.annotation.OptIn(UnstableApi::class)
class ViewerActivity : AppCompatActivity() {
    private val id by lazy { intent.getStringExtra("id")!! }
    private val name by lazy { intent.getStringExtra("name")!! }
    private val mime by lazy { intent.getStringExtra("mime")!! }
    private val google get() = mime.startsWith("application/vnd.google-apps")
    private lateinit var stage: FrameLayout
    private var player: ExoPlayer? = null
    private var pages: PdfPages? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        stage = FrameLayout(this)
        val bar = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(button(R.drawable.ic_back, "Back") { finish() })
            addView(TextView(context).apply {
                text = name
                textSize = 16f
                setTextColor(Color.WHITE)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.MIDDLE
            }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(button(R.drawable.ic_open, "Open with another app") { openElsewhere() })
            addView(button(R.drawable.ic_download, "Download") {
                Transfers.download(applicationContext, "/files/$id/download", name, null)
                Toast.makeText(context, "Downloading to Downloads/UniDrive", Toast.LENGTH_SHORT).show()
            })
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, dp(56)))
            addView(stage, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.updatePadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }
        setContentView(root)
        show()
    }

    private fun show() {
        when {
            mime.startsWith("video/") || mime.startsWith("audio/") -> play()
            mime.startsWith("image/") && mime != "image/svg+xml" -> load { file ->
                val picture = withContext(Dispatchers.IO) { decode(file) }
                put(ZoomView(this).apply { setImageDrawable(picture); contentDescription = name })
                (picture as? AnimatedImageDrawable)?.start()
            }
            mime == "application/pdf" || google -> load { file ->
                val ready = withContext(Dispatchers.IO) { PdfPages(file) }
                pages = ready
                put(RecyclerView(this).apply { layoutManager = LinearLayoutManager(context); adapter = ready; contentDescription = "${ready.itemCount} pages" })
            }
            mime.startsWith("text/") || mime in setOf("application/json", "application/xml", "application/javascript", "image/svg+xml") -> load { file ->
                val text = withContext(Dispatchers.IO) { file.inputStream().use { String(it.readNBytesCompat(TEXT_LIMIT)) } + if (file.length() > TEXT_LIMIT) "\n\n(Only the first 512 KB is shown.)" else "" }
                put(ScrollView(this).apply {
                    addView(TextView(context).apply { this.text = text; setTextIsSelectable(true); setTextColor(Color.WHITE); typeface = android.graphics.Typeface.MONOSPACE; textSize = 13f; setPadding(dp(16), dp(8), dp(16), dp(24)) })
                })
            }
            else -> message("There is no preview for this kind of file.", "Open with another app") { openElsewhere() }
        }
    }

    // Loading

    private fun load(present: suspend (File) -> Unit): Job {
        put(ProgressBar(this), FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        return lifecycleScope.launch {
            try {
                present(fetch())
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Refused) {
                message(e.message!!, "Try again") { show() }
            } catch (e: ImageDecoder.DecodeException) {
                message("This picture cannot be shown here.", "Open with another app") { openElsewhere() }
            } catch (e: IOException) {
                message("This file could not be shown. Check your connection or open it with another app.", "Try again") { show() }
            } catch (e: Exception) {
                message("This file cannot be shown here.", "Open with another app") { openElsewhere() }
            }
        }
    }

    /** A copy in the cache, in a folder of its own so that the name stays as it is. */
    private suspend fun fetch(): File = withContext(Dispatchers.IO) {
        val opened = File(cacheDir, "opened").apply { mkdirs() }
        // Keep only recent files; they are copies.
        opened.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 24 * 3600_000L }?.forEach { it.deleteRecursively() }
        val folder = File(opened, id.replace(Regex("[^A-Za-z0-9_-]"), "_")).apply { mkdirs() }
        folder.listFiles()?.firstOrNull { !it.name.endsWith(".part") }?.let { return@withContext it }
        // Google documents have a PDF form only in the preview.
        val path = if (google) previewPath() else "/files/$id/download"
        Session.signedIn.newCall(Request.Builder().url(Session.url(path)).build()).execute().orThrow().use { answer ->
            if (answer.body!!.contentLength() > OPEN_LIMIT) throw Refused("This file is too large to open here. Download it instead.")
            val title = (fileNameFrom(answer.header("Content-Disposition")) ?: name).replace(Regex("[/\\\\\\u0000-\\u001f]"), "_").takeLast(120).trimStart('.')
            val part = File(folder, "file.part")
            part.outputStream().use { output ->
                val input = answer.body!!.byteStream()
                val buffer = ByteArray(1 shl 16)
                var total = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    coroutineContext.ensureActive()
                    total += read
                    if (total > OPEN_LIMIT) throw Refused("This file is too large to open here. Download it instead.")
                    output.write(buffer, 0, read)
                }
            }
            File(folder, title.ifEmpty { "file" }).also { if (!part.renameTo(it)) throw IOException("Could not keep the file.") }
        }
    }

    private fun previewPath(): String {
        val request = Request.Builder().url(Session.url("/files/$id/preview-token")).post(ByteArray(0).toRequestBody()).build()
        return Session.signedIn.newCall(request).execute().orThrow().use { JSONObject(it.body!!.string()).getString("path").removePrefix("/api") }
    }

    private fun openElsewhere() {
        load { file ->
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            val type = if (google) "application/pdf" else mime
            try {
                startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
                finish()
            } catch (e: ActivityNotFoundException) {
                message("No app on this phone opens this file.", "Back") { finish() }
            }
        }
    }

    // Showing

    private fun play() {
        val source = DefaultMediaSourceFactory(OkHttpDataSource.Factory(Session.signedIn))
        val address = try { Session.url("/files/$id/download").toString() } catch (e: Refused) { return message(e.message!!, "Back") { finish() } }
        val started = ExoPlayer.Builder(this).setMediaSourceFactory(source).build()
        player?.release()
        player = started
        started.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) = message("This file could not be played here.", "Open with another app") { openElsewhere() }
        })
        put(PlayerView(this).apply { player = started; setShowNextButton(false); setShowPreviousButton(false); keepScreenOn = true })
        started.setMediaItem(MediaItem.fromUri(address))
        started.prepare()
        started.play()
    }

    /** Large photos are read smaller, since no screen shows more than this. */
    private fun decode(file: File): Drawable = ImageDecoder.decodeDrawable(ImageDecoder.createSource(file)) { decoder, info, _ ->
        val longest = maxOf(info.size.width, info.size.height)
        if (longest > 4096) decoder.setTargetSampleSize((longest + 4095) / 4096)
    }

    private fun message(text: String, action: String, run: () -> Unit) {
        player?.release()
        player = null
        put(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), 0, dp(32), 0)
            addView(TextView(context).apply { this.text = text; setTextColor(Color.WHITE); textSize = 15f; gravity = Gravity.CENTER; setPadding(0, 0, 0, dp(16)) })
            addView(Button(context).apply { this.text = action; isAllCaps = false; setOnClickListener { run() } }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        })
    }

    private fun put(view: View, size: FrameLayout.LayoutParams = FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) {
        stage.removeAllViews()
        stage.addView(view, size)
    }

    private fun button(icon: Int, label: String, run: () -> Unit) = ImageButton(this).apply {
        setImageResource(icon)
        contentDescription = label
        background = null
        layoutParams = LinearLayout.LayoutParams(dp(52), MATCH_PARENT)
        setOnClickListener { run() }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    override fun onStop() {
        super.onStop()
        player?.pause()
    }

    override fun onDestroy() {
        player?.release()
        pages?.close()
        super.onDestroy()
    }

    private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
        val all = ByteArray(limit)
        var at = 0
        while (at < limit) { val read = read(all, at, limit - at); if (read < 0) break; at += read }
        return all.copyOf(at)
    }

    /** Draws each page when it scrolls into view. */
    private inner class PdfPages(file: File) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
        private val renderer = PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))
        private val count = renderer.pageCount
        private var closed = false
        override fun getItemCount() = count

        override fun onCreateViewHolder(parent: ViewGroup, type: Int): RecyclerView.ViewHolder = object : RecyclerView.ViewHolder(ImageView(parent.context).apply {
            adjustViewBounds = true
            layoutParams = RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = dp(8) }
        }) {}

        override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
            val view = holder.itemView as ImageView
            val width = resources.displayMetrics.widthPixels
            view.setImageDrawable(null)
            view.minimumHeight = (width * 1.3f).toInt()
            view.contentDescription = "Page ${position + 1}"
            lifecycleScope.launch {
                val bitmap = withContext(Dispatchers.IO) { draw(position, (width * 1.5f).toInt()) } ?: return@launch
                if (holder.bindingAdapterPosition != position) return@launch
                view.minimumHeight = 0
                view.setImageBitmap(bitmap)
            }
        }

        // The renderer opens one page at a time.
        @Synchronized private fun draw(index: Int, width: Int): Bitmap? {
            if (closed) return null
            return renderer.openPage(index).use { page ->
                val height = (width.toLong() * page.height / page.width).toInt().coerceIn(1, 8192)
                Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
                    Canvas(it).drawColor(Color.WHITE)
                    page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                }
            }
        }

        @Synchronized fun close() {
            closed = true
            renderer.close()
        }
    }
}

/** A picture that can be pinched, dragged and double-tapped. */
@SuppressLint("AppCompatCustomView", "ClickableViewAccessibility")
class ZoomView(context: Context) : ImageView(context) {
    private val fit = Matrix()
    private val shown = Matrix()
    private var zoom = 1f

    private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
            scaleTo(zoom * detector.scaleFactor, detector.focusX, detector.focusY)
            return true
        }
    })
    private val touch = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent) = true
        override fun onScroll(first: MotionEvent?, now: MotionEvent, dx: Float, dy: Float): Boolean {
            shown.postTranslate(-dx, -dy)
            settle()
            return true
        }
        override fun onDoubleTap(e: MotionEvent): Boolean {
            scaleTo(if (zoom > 1.1f) 1f else 3f, e.x, e.y)
            return true
        }
    })

    init { scaleType = ScaleType.MATRIX }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if (!changed) return
        val picture = drawable ?: return
        fit.setRectToRect(RectF(0f, 0f, picture.intrinsicWidth.toFloat(), picture.intrinsicHeight.toFloat()), RectF(0f, 0f, width.toFloat(), height.toFloat()), Matrix.ScaleToFit.CENTER)
        shown.set(fit)
        zoom = 1f
        imageMatrix = shown
    }

    private fun scaleTo(wanted: Float, x: Float, y: Float) {
        val next = wanted.coerceIn(1f, 8f)
        shown.postScale(next / zoom, next / zoom, x, y)
        zoom = next
        if (zoom == 1f) shown.set(fit)
        settle()
    }

    /** Keeps the picture on screen: centred when smaller than the view, otherwise without gaps at the edges. */
    private fun settle() {
        val picture = drawable ?: return
        val area = RectF(0f, 0f, picture.intrinsicWidth.toFloat(), picture.intrinsicHeight.toFloat()).also { shown.mapRect(it) }
        fun shift(start: Float, end: Float, size: Int) = when {
            end - start <= size -> (size - (end - start)) / 2 - start
            start > 0 -> -start
            end < size -> size - end
            else -> 0f
        }
        shown.postTranslate(shift(area.left, area.right, width), shift(area.top, area.bottom, height))
        imageMatrix = shown
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        pinch.onTouchEvent(event)
        if (!pinch.isInProgress) touch.onTouchEvent(event)
        return true
    }
}
