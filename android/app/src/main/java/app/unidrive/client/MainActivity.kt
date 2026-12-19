package app.unidrive.client

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import java.io.File

private val Blue = Color(0xFF1B4DD8)

@Composable
fun UniDriveTheme(dark: Boolean, content: @Composable () -> Unit) {
    val colors = if (dark) darkColorScheme(
        primary = Color(0xFF6EA8FF), background = Color(0xFF0A0F1C), surface = Color(0xFF121A2A),
        onBackground = Color(0xFFF4F7FF), onSurface = Color(0xFFF4F7FF), outline = Color(0xFF24304A)
    ) else lightColorScheme(
        primary = Blue, background = Color.White, surface = Color(0xFFF6F8FC),
        onBackground = Color(0xFF1C2433), onSurface = Color(0xFF1C2433), outline = Color(0xFFE2E8F2)
    )
    MaterialTheme(
        colorScheme = colors,
        shapes = Shapes(extraSmall = RoundedCornerShape(4.dp), small = RoundedCornerShape(5.dp), medium = RoundedCornerShape(6.dp)),
        content = content
    )
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val session = Session(this)
        val api = Api(session)
        setContent {
            val systemDark = isSystemInDarkTheme()
            var themePref by remember { mutableStateOf(session.theme) }
            val dark = when (themePref) { "dark" -> true; "light" -> false; else -> systemDark }
            UniDriveTheme(dark) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    App(api, session, dark) { pref ->
                        themePref = pref; session.theme = pref
                    }
                }
            }
        }
    }
}

@Composable
fun App(api: Api, session: Session, dark: Boolean, onTheme: (String?) -> Unit) {
    var user by remember { mutableStateOf<User?>(null) }
    var checking by remember { mutableStateOf(true) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        if (session.accessToken != null) {
            try { user = api.me() } catch (e: Exception) { session.clearTokens() }
        }
        checking = false
    }
    when {
        checking -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        user == null -> LoginScreen(api, session) { user = it }
        else -> MainScreen(api, session, user!!, dark, onTheme) {
            session.clearTokens(); user = null
        }
    }
}

@Composable
fun LogoMark(size: androidx.compose.ui.unit.Dp) {
    Box(
        Modifier.size(size).background(Blue, RoundedCornerShape(size / 5)),
        contentAlignment = Alignment.Center
    ) {
        Text(
            "U",
            color = Color.White,
            fontWeight = FontWeight.ExtraBold,
            fontSize = (size.value * 0.62f).sp
        )
    }
}

@Composable
fun LoginScreen(api: Api, session: Session, onLogin: (User) -> Unit) {
    var server by remember { mutableStateOf(session.serverUrl) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(
        Modifier.fillMaxSize().padding(horizontal = 24.dp),
        verticalArrangement = Arrangement.Center
    ) {
        LogoMark(56.dp)
        Spacer(Modifier.height(16.dp))
        Text("UniDrive", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(4.dp))
        Text("All your cloud storage, in one drive.", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f))
        Spacer(Modifier.height(28.dp))
        OutlinedTextField(server, { server = it }, label = { Text("Server URL") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(email, { email = it }, label = { Text("Email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        if (error != null) {
            Spacer(Modifier.height(12.dp))
            Text(error!!, color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.height(20.dp))
        Button(
            onClick = {
                busy = true; error = null
                scope.launch {
                    try { onLogin(api.login(server.trim(), email.trim(), password)) }
                    catch (e: Exception) { error = e.message ?: "Login failed" }
                    busy = false
                }
            },
            enabled = !busy && email.isNotBlank() && password.isNotBlank(),
            shape = RoundedCornerShape(6.dp),
            modifier = Modifier.fillMaxWidth().height(48.dp)
        ) { Text(if (busy) "Signing in…" else "Sign in") }
    }
}

private enum class Tab(val label: String, val icon: ImageVector) {
    Files("Files", Icons.Filled.Folder),
    Trash("Trash", Icons.Filled.Delete),
    Storage("Storage", Icons.Filled.Storage),
    Settings("Settings", Icons.Filled.Settings)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(api: Api, session: Session, user: User, dark: Boolean, onTheme: (String?) -> Unit, onLogout: () -> Unit) {
    var tab by remember { mutableStateOf(Tab.Files) }
    Scaffold(
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = tab == t, onClick = { tab = t },
                        icon = { Icon(t.icon, contentDescription = t.label) },
                        label = { Text(t.label) }
                    )
                }
            }
        }
    ) { padding ->
        Box(Modifier.padding(padding)) {
            when (tab) {
                Tab.Files -> FilesScreen(api)
                Tab.Trash -> TrashScreen(api)
                Tab.Storage -> StorageScreen(api)
                Tab.Settings -> SettingsScreen(session, user, dark, onTheme, onLogout)
            }
        }
    }
}

fun kindIcon(mime: String): Pair<ImageVector, Color> = when {
    mime.startsWith("image/") -> Icons.Filled.Image to Color(0xFF1E7D46)
    mime.startsWith("video/") -> Icons.Filled.Movie to Color(0xFFC0362C)
    mime == "application/pdf" -> Icons.Filled.PictureAsPdf to Color(0xFFD9480F)
    mime.contains("zip") || mime.contains("tar") || mime.contains("gzip") || mime.contains("rar") ->
        Icons.Filled.FolderZip to Color(0xFF6741D9)
    mime.startsWith("audio/") -> Icons.Filled.AudioFile to Color(0xFF0B7285)
    else -> Icons.AutoMirrored.Filled.InsertDriveFile to Blue
}

@Composable
fun RowItem(
    icon: ImageVector, tint: Color, name: String, meta: String,
    onClick: () -> Unit, menu: @Composable () -> Unit
) {
    ListItem(
        headlineContent = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = { Text(meta, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingContent = { Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(26.dp)) },
        trailingContent = menu,
        modifier = Modifier.clickable { onClick() }
    )
    HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.5f))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FilesScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var folders by remember { mutableStateOf<List<Folder>>(emptyList()) }
    var files by remember { mutableStateOf<List<FileItem>>(emptyList()) }
    var stack by remember { mutableStateOf<List<Folder>>(emptyList()) }
    var query by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(true) }
    var uploading by remember { mutableStateOf<String?>(null) }
    var progress by remember { mutableStateOf(0) }
    var newFolderOpen by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<Pair<String, String>?>(null) } // kind to id, name in state below
    var renameName by remember { mutableStateOf("") }
    var confirming by remember { mutableStateOf<Pair<String, suspend () -> Unit>?>(null) }
    var details by remember { mutableStateOf<FileItem?>(null) }
    var menuFor by remember { mutableStateOf<String?>(null) }

    val currentFolder = stack.lastOrNull()
    fun toast(msg: String) = Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()

    suspend fun load() {
        loading = true
        try {
            folders = api.folders()
            files = api.files(currentFolder?.id, query.ifBlank { null })
        } catch (e: Exception) { toast(e.message ?: "Failed to load") }
        loading = false
    }
    LaunchedEffect(currentFolder?.id, query) { load() }

    val shownFolders = if (query.isNotBlank()) emptyList() else {
        val ids = folders.map { it.id }.toSet()
        folders.filter { if (currentFolder != null) it.parentId == currentFolder.id else it.parentId == null || it.parentId !in ids }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            for (uri in uris) {
                var name = "file"; var size = 0L
                context.contentResolver.query(uri, null, null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        name = c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) ?: name
                        size = c.getLong(c.getColumnIndexOrThrow(OpenableColumns.SIZE))
                    }
                }
                val mime = context.contentResolver.getType(uri) ?: "application/octet-stream"
                uploading = name; progress = 0
                try {
                    api.upload(name, mime, size, currentFolder?.id,
                        openStream = { context.contentResolver.openInputStream(uri)!! },
                        onProgress = { progress = it })
                    toast("Uploaded $name")
                } catch (e: Exception) { toast("$name: ${e.message}") }
            }
            uploading = null
            load()
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (stack.isNotEmpty()) {
                IconButton(onClick = { stack = stack.dropLast(1) }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                }
            }
            Text(
                currentFolder?.name ?: "All files",
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(start = 8.dp)
            )
            IconButton(onClick = { newFolderOpen = true }) {
                Icon(Icons.Filled.CreateNewFolder, contentDescription = "New folder")
            }
            Button(onClick = { picker.launch(arrayOf("*/*")) }, enabled = uploading == null) {
                Icon(Icons.Filled.Upload, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp)); Text("Upload")
            }
        }
        if (stack.isNotEmpty()) {
            Text(
                (listOf("All files") + stack.map { it.name }).joinToString("  /  "),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f),
                modifier = Modifier.padding(horizontal = 16.dp)
            )
        }
        OutlinedTextField(
            query, { query = it }, placeholder = { Text("Search files") }, singleLine = true,
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
        )
        if (uploading != null) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text("Uploading $uploading — $progress%", style = MaterialTheme.typography.bodySmall)
                LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth())
            }
        }
        PullToRefreshBox(isRefreshing = loading, onRefresh = { scope.launch { load() } }, modifier = Modifier.weight(1f)) {
            if (!loading && shownFolders.isEmpty() && files.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(if (query.isNotBlank()) "No matching files" else "This folder is empty",
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                }
            }
            LazyColumn(Modifier.fillMaxSize()) {
                items(shownFolders, key = { "d" + it.id }) { folder ->
                    Box {
                        RowItem(Icons.Filled.Folder, Color(0xFFB8860B), folder.name,
                            (if (folder.shared) "Shared folder" else "Folder") + " · " + formatDate(folder.updatedAt),
                            onClick = { stack = stack + folder }) {
                            if (!folder.shared) {
                                IconButton(onClick = { menuFor = "d" + folder.id }) {
                                    Icon(Icons.Filled.MoreVert, contentDescription = "Folder actions")
                                }
                            }
                        }
                        DropdownMenu(expanded = menuFor == "d" + folder.id, onDismissRequest = { menuFor = null }) {
                            DropdownMenuItem(text = { Text("Open") }, onClick = { menuFor = null; stack = stack + folder })
                            DropdownMenuItem(text = { Text("Rename") }, onClick = {
                                menuFor = null; renaming = "folders" to folder.id; renameName = folder.name
                            })
                            DropdownMenuItem(text = { Text("Delete") }, onClick = {
                                menuFor = null
                                confirming = "Move folder “${folder.name}” and its contents to trash?" to {
                                    api.deleteFolder(folder.id); load()
                                }
                            })
                        }
                    }
                }
                items(files, key = { "f" + it.id }) { file ->
                    val (icon, tint) = kindIcon(file.mimeType)
                    Box {
                        RowItem(icon, tint, file.name,
                            formatBytes(file.sizeBytes) + " · " + formatDate(file.createdAt) + if (file.shared) " · Shared" else "",
                            onClick = {
                                scope.launch {
                                    try {
                                        val url = api.previewUrl(file.id)
                                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                                    } catch (e: Exception) { toast(e.message ?: "Preview failed") }
                                }
                            }) {
                            IconButton(onClick = { menuFor = "f" + file.id }) {
                                Icon(Icons.Filled.MoreVert, contentDescription = "File actions")
                            }
                        }
                        DropdownMenu(expanded = menuFor == "f" + file.id, onDismissRequest = { menuFor = null }) {
                            DropdownMenuItem(text = { Text("Download") }, onClick = {
                                menuFor = null
                                scope.launch {
                                    try {
                                        val tmp = File(context.cacheDir, file.name)
                                        api.download(file.id, tmp) {}
                                        val values = ContentValues().apply {
                                            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
                                            put(MediaStore.Downloads.MIME_TYPE, file.mimeType)
                                        }
                                        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                                            ?: throw Exception("Could not create download")
                                        context.contentResolver.openOutputStream(uri)!!.use { out ->
                                            tmp.inputStream().use { it.copyTo(out) }
                                        }
                                        tmp.delete()
                                        toast("Saved to Downloads")
                                    } catch (e: Exception) { toast(e.message ?: "Download failed") }
                                }
                            })
                            DropdownMenuItem(text = { Text("Details") }, onClick = { menuFor = null; details = file })
                            if (!file.shared) {
                                DropdownMenuItem(text = { Text("Copy public link") }, onClick = {
                                    menuFor = null
                                    scope.launch {
                                        try {
                                            val url = api.shareUrl(file.id)
                                            val cm = context.getSystemService(ClipboardManager::class.java)
                                            cm.setPrimaryClip(ClipData.newPlainText("UniDrive link", url))
                                            toast("Public link copied")
                                        } catch (e: Exception) { toast(e.message ?: "Share failed") }
                                    }
                                })
                                DropdownMenuItem(text = { Text("Rename") }, onClick = {
                                    menuFor = null; renaming = "files" to file.id; renameName = file.name
                                })
                                DropdownMenuItem(text = { Text("Move to trash") }, onClick = {
                                    menuFor = null
                                    confirming = "Move “${file.name}” to trash?" to {
                                        api.deleteFiles(listOf(file.id)); load()
                                    }
                                })
                            }
                        }
                    }
                }
            }
        }
    }

    if (newFolderOpen) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { newFolderOpen = false },
            title = { Text("New folder") },
            text = { OutlinedTextField(name, { name = it }, label = { Text("Folder name") }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = {
                    newFolderOpen = false
                    scope.launch {
                        try { api.createFolder(name.trim(), currentFolder?.id); load() }
                        catch (e: Exception) { toast(e.message ?: "Failed") }
                    }
                }, enabled = name.isNotBlank()) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { newFolderOpen = false }) { Text("Cancel") } }
        )
    }
    if (renaming != null) {
        AlertDialog(
            onDismissRequest = { renaming = null },
            title = { Text("Rename") },
            text = { OutlinedTextField(renameName, { renameName = it }, label = { Text("New name") }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = {
                    val (kind, id) = renaming!!; renaming = null
                    scope.launch {
                        try { api.rename(kind, id, renameName.trim()); load() }
                        catch (e: Exception) { toast(e.message ?: "Rename failed") }
                    }
                }, enabled = renameName.isNotBlank()) { Text("Rename") }
            },
            dismissButton = { TextButton(onClick = { renaming = null }) { Text("Cancel") } }
        )
    }
    if (confirming != null) {
        AlertDialog(
            onDismissRequest = { confirming = null },
            title = { Text("Are you sure?") },
            text = { Text(confirming!!.first) },
            confirmButton = {
                TextButton(onClick = {
                    val run = confirming!!.second; confirming = null
                    scope.launch { try { run() } catch (e: Exception) { toast(e.message ?: "Failed") } }
                }) { Text("Delete", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = null }) { Text("Cancel") } }
        )
    }
    if (details != null) {
        val f = details!!
        AlertDialog(
            onDismissRequest = { details = null },
            title = { Text("Details") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(f.name, fontWeight = FontWeight.SemiBold)
                    Text("Type: ${f.mimeType}")
                    Text("Size: ${formatBytes(f.sizeBytes)}")
                    Text("Uploaded: ${formatDate(f.createdAt)}")
                    Text("Stored on: " + (f.connectedAccount?.let { "${it.email} (${if (it.provider == "s3") "S3" else "Google Drive"})" } ?: "—"))
                    Text("Access: " + if (f.shared) "Shared with you (read-only)" else "Owned by you")
                }
            },
            confirmButton = { TextButton(onClick = { details = null }) { Text("Done") } }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrashScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var files by remember { mutableStateOf<List<FileItem>>(emptyList()) }
    var selected by remember { mutableStateOf<Set<String>>(emptySet()) }
    var loading by remember { mutableStateOf(true) }
    var confirming by remember { mutableStateOf(false) }
    fun toast(msg: String) = Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
    suspend fun load() {
        loading = true
        try { files = api.trash(); selected = emptySet() }
        catch (e: Exception) { toast(e.message ?: "Failed to load") }
        loading = false
    }
    LaunchedEffect(Unit) { load() }
    val ids = if (selected.isNotEmpty()) selected.toList() else files.map { it.id }
    Column(Modifier.fillMaxSize()) {
        Text("Trash", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(16.dp))
        Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = {
                scope.launch { try { api.restore(ids); toast("Restored"); load() } catch (e: Exception) { toast(e.message ?: "Failed") } }
            }, enabled = files.isNotEmpty()) { Text(if (selected.isNotEmpty()) "Restore selected" else "Restore all") }
            OutlinedButton(onClick = { confirming = true }, enabled = files.isNotEmpty(),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
                Text(if (selected.isNotEmpty()) "Delete selected" else "Empty trash")
            }
        }
        Spacer(Modifier.height(8.dp))
        PullToRefreshBox(isRefreshing = loading, onRefresh = { scope.launch { load() } }, modifier = Modifier.weight(1f)) {
            if (!loading && files.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("Trash is empty", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))
                }
            }
            LazyColumn(Modifier.fillMaxSize()) {
                items(files, key = { it.id }) { file ->
                    val (icon, tint) = kindIcon(file.mimeType)
                    RowItem(icon, tint, file.name,
                        formatBytes(file.sizeBytes) + " · Deleted " + formatDate(file.deletedAt),
                        onClick = {
                            selected = if (file.id in selected) selected - file.id else selected + file.id
                        }) {
                        Checkbox(checked = file.id in selected, onCheckedChange = {
                            selected = if (it) selected + file.id else selected - file.id
                        })
                    }
                }
            }
        }
    }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Delete permanently?") },
            text = { Text("Permanently delete ${ids.size} file(s)? This cannot be undone.") },
            confirmButton = {
                TextButton(onClick = {
                    confirming = false
                    scope.launch { try { api.purge(ids); toast("Deleted permanently"); load() } catch (e: Exception) { toast(e.message ?: "Failed") } }
                }) { Text("Delete permanently", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Cancel") } }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StorageScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var summary by remember { mutableStateOf<StorageSummary?>(null) }
    var loading by remember { mutableStateOf(true) }
    suspend fun load() {
        loading = true
        try { summary = api.storage() }
        catch (e: Exception) { Toast.makeText(context, e.message ?: "Failed to load", Toast.LENGTH_SHORT).show() }
        loading = false
    }
    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize()) {
        Text("Storage", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(16.dp))
        PullToRefreshBox(isRefreshing = loading, onRefresh = { scope.launch { load() } }, modifier = Modifier.weight(1f)) {
            val s = summary
            if (s == null) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    if (loading) CircularProgressIndicator() else Text("No storage data")
                }
            } else {
                LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                    item {
                        val used = s.usedBytes.toLongOrNull() ?: 0
                        val total = s.totalBytes.toLongOrNull() ?: 0
                        Text("${formatBytes(s.usedBytes)} of ${formatBytes(s.totalBytes)} used",
                            style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(8.dp))
                        LinearProgressIndicator(
                            progress = { if (total > 0) used.toFloat() / total else 0f },
                            modifier = Modifier.fillMaxWidth().height(8.dp)
                        )
                        Spacer(Modifier.height(4.dp))
                        Text("${formatBytes(s.availableBytes)} available",
                            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f),
                            style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(20.dp))
                        Text("Connected accounts", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(8.dp))
                    }
                    items(s.accounts, key = { it.id }) { account ->
                        val used = account.usedBytes.toLongOrNull() ?: 0
                        val total = account.totalBytes?.toLongOrNull() ?: 0
                        Column(Modifier.padding(vertical = 10.dp)) {
                            Text(account.email, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                (if (account.provider == "s3") "S3" else "Google Drive") +
                                    " · " + formatBytes(account.usedBytes) +
                                    (if (account.totalBytes != null) " of " + formatBytes(account.totalBytes) else "") + " used",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f)
                            )
                            if (total > 0) {
                                Spacer(Modifier.height(6.dp))
                                LinearProgressIndicator(
                                    progress = { used.toFloat() / total },
                                    modifier = Modifier.fillMaxWidth().height(6.dp)
                                )
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.5f))
                    }
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(session: Session, user: User, dark: Boolean, onTheme: (String?) -> Unit, onLogout: () -> Unit) {
    var server by remember { mutableStateOf(session.serverUrl) }
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Settings", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        Column {
            Text("Account", style = MaterialTheme.typography.titleMedium)
            Text("${user.name} · ${user.email}", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
        }
        Column {
            Text("Appearance", style = MaterialTheme.typography.titleMedium)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Dark theme", modifier = Modifier.weight(1f))
                Switch(checked = dark, onCheckedChange = { onTheme(if (it) "dark" else "light") })
            }
            TextButton(onClick = { onTheme(null) }) { Text("Follow system theme") }
        }
        Column {
            Text("Server", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(server, { server = it }, label = { Text("Server URL") }, singleLine = true,
                modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(8.dp))
            OutlinedButton(onClick = {
                session.serverUrl = server.trim()
                Toast.makeText(context, "Server saved. Sign in again if it changed.", Toast.LENGTH_SHORT).show()
            }) { Text("Save server") }
        }
        Spacer(Modifier.weight(1f))
        Button(onClick = onLogout, modifier = Modifier.fillMaxWidth().height(48.dp),
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) {
            Text("Sign out")
        }
    }
}
