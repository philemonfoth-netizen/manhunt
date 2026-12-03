package eu.nebendahl.manhunt

import android.Manifest
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Nimmt eine Sprachnachricht auf (AAC in MP4, ca. 32 kbit/s – 30 s sind etwa 120 KB). */
private class VoiceRecorder(private val ctx: Context) {
    private var rec: MediaRecorder? = null
    private var file: File? = null
    var startedAt = 0L
        private set

    fun start(): Boolean {
        val f = File(ctx.cacheDir, "rec_${System.currentTimeMillis()}.m4a")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(ctx) else @Suppress("DEPRECATION") MediaRecorder()
        return try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioEncodingBitRate(32_000)
            r.setAudioSamplingRate(22_050)
            r.setMaxDuration(30_000)
            r.setOutputFile(f.absolutePath)
            r.prepare()
            r.start()
            rec = r; file = f; startedAt = System.currentTimeMillis()
            true
        } catch (e: Exception) {
            runCatching { r.release() }
            f.delete()
            false
        }
    }

    /** Beendet die Aufnahme. Gibt Bytes und Dauer zurück oder null (zu kurz/fehlgeschlagen). */
    fun stop(): Pair<ByteArray, Int>? {
        val r = rec ?: return null
        val f = file
        rec = null; file = null
        val dur = ((System.currentTimeMillis() - startedAt) / 1000).toInt()
        val ok = runCatching { r.stop() }.isSuccess
        r.release()
        if (!ok || f == null || dur < 1) { f?.delete(); return null }
        val bytes = f.readBytes()
        f.delete()
        return bytes to minOf(dur, 30)
    }

    fun cancel() { runCatching { rec?.stop() }; rec?.release(); rec = null; file?.delete(); file = null }
}

@Composable
fun ChatTab(st: GameState, tokenOverride: String? = null) {
    val admin = st.self.role == "admin"
    val initialView = if (admin || st.settings.chatEnabled) "team" else "news"
    var selectedView by rememberSaveable(st.game.code) { mutableStateOf(initialView) }
    var sidebarExpanded by rememberSaveable(st.game.code) { mutableStateOf(true) }
    var sidebarIconsOnly by rememberSaveable(st.game.code) { mutableStateOf(false) }
    var sidebarWidth by rememberSaveable(st.game.code) { mutableStateOf(196) }
    val ctx = LocalContext.current
    LaunchedEffect(selectedView) { if (selectedView == "team" || selectedView == "all") Notif.clearChat(ctx) }
    val privateViews = if (admin) st.players.sortedBy { it.name }.map { "private:${it.id}" to "🔒 ${it.name}" }
        else listOf("private" to "🔒 Spielleitung")
    val views = buildList {
        if (st.settings.chatEnabled || admin) add("team" to if (admin) "💬 Alle Chats" else "💬 Team")
        if (!admin && st.settings.chatEnabled && st.settings.allChatEnabled) add("all" to "🌍 Alle")
        addAll(privateViews)
        if (st.settings.hunterCallEnabled && st.game.status == "running" && (st.self.role == "hunter" || admin)) add("call" to "📞 Hunter-Call")
        add("news" to "📣 Meldungen")
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val sidebarActualWidth = when {
            !sidebarExpanded -> 58.dp
            sidebarIconsOnly -> 72.dp
            else -> minOf(sidebarWidth.dp, (maxWidth - 176.dp).coerceAtLeast(72.dp))
        }
        Row(Modifier.fillMaxSize()) {
            Column(
                Modifier.width(sidebarActualWidth)
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)),
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    if (sidebarExpanded) {
                        if (!sidebarIconsOnly && sidebarActualWidth >= 176.dp) {
                            Text("Chats", Modifier.padding(start = 8.dp), fontWeight = FontWeight.Bold, maxLines = 1)
                        }
                        Row {
                            if (!sidebarIconsOnly) {
                                Surface(
                                    onClick = { sidebarWidth = (sidebarWidth - 24).coerceAtLeast(148) },
                                    modifier = Modifier.size(30.dp),
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.surface,
                                ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("−") } }
                                Surface(
                                    onClick = { sidebarWidth = (sidebarWidth + 24).coerceAtMost(280) },
                                    modifier = Modifier.size(30.dp),
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.surface,
                                ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("+") } }
                            }
                            Surface(
                                onClick = { sidebarIconsOnly = !sidebarIconsOnly },
                                modifier = Modifier.size(30.dp),
                                shape = RoundedCornerShape(8.dp),
                                color = MaterialTheme.colorScheme.surface,
                            ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(if (sidebarIconsOnly) "Aa" else "☷") } }
                            Surface(
                                onClick = { sidebarExpanded = false },
                                modifier = Modifier.size(30.dp),
                                shape = RoundedCornerShape(8.dp),
                                color = MaterialTheme.colorScheme.surface,
                            ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("‹") } }
                        }
                    } else {
                        Surface(
                            onClick = { sidebarExpanded = true },
                            modifier = Modifier.size(30.dp),
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surface,
                        ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("›") } }
                    }
                }
                LazyColumn(
                    Modifier.weight(1f).fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    items(views, key = { it.first }) { (view, label) ->
                        val displayIcon = label.substringBefore(' ')
                        val title = label.substringAfter(' ', label)
                        val icon = if (view.startsWith("private:")) title.firstOrNull()?.uppercase() ?: "🔒" else displayIcon
                        Surface(
                            onClick = {
                                selectedView = view
                                if (view == "team" || view == "all") Notif.clearChat(ctx)
                            },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            color = if (selectedView == view) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface.copy(alpha = 0f),
                        ) {
                            Text(
                                if (sidebarExpanded && !sidebarIconsOnly) "$displayIcon  $title" else icon,
                                Modifier
                                    .semantics { contentDescription = title }
                                    .padding(horizontal = if (sidebarIconsOnly || !sidebarExpanded) 6.dp else 10.dp, vertical = 12.dp),
                                maxLines = 1,
                                fontWeight = if (selectedView == view) FontWeight.Bold else FontWeight.Normal,
                                style = MaterialTheme.typography.labelLarge,
                            )
                        }
                    }
                }
            }
            Box(Modifier.width(1.dp).fillMaxSize().background(MaterialTheme.colorScheme.outlineVariant))
            Box(Modifier.weight(1f).fillMaxSize()) {
                when {
                    selectedView == "team" && (st.settings.chatEnabled || admin) -> TeamChat(st, "team", tokenOverride)
                    selectedView == "all" && st.settings.chatEnabled && st.settings.allChatEnabled -> TeamChat(st, "all", tokenOverride)
                    selectedView == "private" -> PrivateChat(st, tokenOverride)
                    selectedView.startsWith("private:") -> PrivateChat(st, tokenOverride, selectedView.removePrefix("private:"))
                    selectedView == "call" && st.settings.hunterCallEnabled -> Column(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                    ) { HunterCallPanel(st, tokenOverride) }
                    else -> MessagesList(st)
                }
            }
        }
    }
}

@Composable
private fun HunterCallPanel(st: GameState, tokenOverride: String?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val token = tokenOverride ?: GameRepository.session.value?.token.orEmpty()
    val call = remember(st.game.code, token, st.self.role) {
        HunterCallSessions.get(context, st.game.code, token, st.self.role == "admin")
    }
    val admin = st.self.role == "admin"
    var pendingDirectId by remember { mutableStateOf<String?>(null) }
    var directCallError by remember { mutableStateOf<String?>(null) }
    var seenDirectCallIds by remember { mutableStateOf(emptySet<String>()) }
    val micLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val directId = pendingDirectId
        pendingDirectId = null
        if (granted) scope.launch { runCatching { call.join(directId) }.onFailure { Toast.makeText(context, it.message, Toast.LENGTH_LONG).show() } }
        else Toast.makeText(context, "Für den Gruppenanruf wird Mikrofonzugriff benötigt.", Toast.LENGTH_LONG).show()
    }
    LaunchedEffect(call, admin, call.joined, st.game.status) {
        if (!admin && !call.joined && st.game.status == "running") {
            while (!call.joined) {
                try { call.refreshDirectCalls(); directCallError = null }
                catch (error: Exception) { directCallError = error.message ?: "Einzelanrufe konnten nicht geladen werden." }
                delay(2500)
            }
        }
    }
    LaunchedEffect(call.directCalls.value, admin) {
        if (admin) return@LaunchedEffect
        val activeIncoming = call.directCalls.value.filter { it.incoming && it.status == "ringing" }
        val newIncoming = activeIncoming.filter { it.id !in seenDirectCallIds }
        newIncoming.forEach { Notif.callIncoming(context, it.fromName) }
        val noLongerRinging = call.directCalls.value.filter { it.id in seenDirectCallIds && it.status != "ringing" }
        if (noLongerRinging.isNotEmpty()) Notif.clearCall(context)
        seenDirectCallIds = seenDirectCallIds + call.directCalls.value.map { it.id }
    }
    fun joinAudioCall(directId: String? = null) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            scope.launch { runCatching { call.join(directId) }.onFailure { Toast.makeText(context, it.message, Toast.LENGTH_LONG).show() } }
        } else {
            pendingDirectId = directId
            micLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }
    Card(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (call.joined && call.activeCallIsDirect) "📞 Hunter-Einzelanruf" else "📞 Hunter-Gruppenanruf", Modifier.weight(1f), fontWeight = FontWeight.Bold)
                if (call.joined) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!admin) TextButton(onClick = {
                            scope.launch {
                                runCatching { call.setMuted(!call.muted) }
                                    .onFailure { Toast.makeText(context, it.message, Toast.LENGTH_LONG).show() }
                            }
                        }) { Text(if (call.muted) "🔇 Stumm · aufheben" else "🎙️ Stummschalten") }
                        TextButton(onClick = { scope.launch { call.leave() } }) { Text("Verlassen") }
                    }
                } else {
                    Button(onClick = { if (admin) scope.launch { runCatching { call.join() }.onFailure { Toast.makeText(context, it.message, Toast.LENGTH_LONG).show() } } else joinAudioCall() }) {
                        Text(if (admin) "Zuhören" else "Gruppenanruf beitreten")
                    }
                }
            }
            Text(
                if (admin) "Du hörst zu. Du wirst den anderen nicht als Teilnehmer angezeigt."
                else "Hunter sprechen miteinander. Du kannst den Anruf jederzeit verlassen und später wieder beitreten.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            call.error?.let { Text("Anruf: $it", color = MaterialTheme.colorScheme.error) }
            if (!admin && !call.joined) {
                Text("Einzelanrufe (separat vom Gruppenanruf)", fontWeight = FontWeight.Bold)
                directCallError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                val directCalls = call.directCalls.value
                directCalls.forEach { direct ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            when {
                                direct.incoming && direct.status == "ringing" -> "${direct.fromName} ruft dich an"
                                direct.status == "ringing" -> "Rufe ${direct.toName} an …"
                                else -> "Einzelanruf mit ${if (direct.incoming) direct.fromName else direct.toName} bereit"
                            },
                            Modifier.weight(1f),
                        )
                        if (direct.incoming && direct.status == "ringing") {
                            TextButton(onClick = {
                                scope.launch {
                                    try { call.respondDirectCall(direct.id, "accept"); Notif.clearCall(context); joinAudioCall(direct.id) }
                                    catch (error: Exception) { Toast.makeText(context, error.message, Toast.LENGTH_LONG).show() }
                                }
                            }) { Text("Annehmen") }
                            TextButton(onClick = { scope.launch { runCatching { call.respondDirectCall(direct.id, "decline"); Notif.clearCall(context) } } }) { Text("Ablehnen") }
                        } else if (direct.status == "ringing") {
                            TextButton(onClick = { scope.launch { runCatching { call.respondDirectCall(direct.id, "cancel") } } }) { Text("Abbrechen") }
                        } else if (direct.status == "active") {
                            TextButton(onClick = { joinAudioCall(direct.id) }) { Text("Verbinden") }
                        }
                    }
                }
                if (directCalls.isEmpty()) {
                    st.players.filter { it.role == "hunter" && it.id != st.self.id && !it.caught }.forEach { hunter ->
                        TextButton(onClick = {
                            scope.launch {
                                try { call.startDirectCall(hunter.id); directCallError = null }
                                catch (error: Exception) { directCallError = error.message ?: "Einzelanruf konnte nicht gestartet werden." }
                            }
                        }) { Text("📞 ${hunter.name} anrufen") }
                    }
                }
            }
            val visibleParticipants = call.participants.value.filter { it.role != "admin" }
            if (visibleParticipants.isNotEmpty()) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(visibleParticipants, key = { it.id }) { participant ->
                        val activeSpeaker = participant.id in call.speaking.value && !participant.muted
                        Column(
                            Modifier.border(
                                2.dp,
                                when {
                                    activeSpeaker -> Color(0xFF16A34A)
                                    participant.muted -> MaterialTheme.colorScheme.error
                                    else -> MaterialTheme.colorScheme.outlineVariant
                                },
                                RoundedCornerShape(10.dp),
                            ).padding(6.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            CallAvatar(participant, activeSpeaker, participant.muted)
                            Text(participant.name, style = MaterialTheme.typography.labelSmall)
                            Text(if (participant.muted) "🔇 Mikrofon aus" else "Hunter", style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CallAvatar(participant: CallParticipant, speaking: Boolean, muted: Boolean) {
    val bitmap by produceState<Bitmap?>(null, participant.name, participant.avatar) {
        value = if (participant.avatar == null) null else withContext(Dispatchers.IO) {
            runCatching {
                val bytes = Api.callAvatarBytes(participant.name)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }.getOrNull()
        }
    }
    Box(
        Modifier.size(56.dp).clip(CircleShape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .border(
                width = if (speaking || muted) 4.dp else 2.dp,
                color = when { speaking -> Color(0xFF16A34A); muted -> MaterialTheme.colorScheme.error; else -> MaterialTheme.colorScheme.outlineVariant },
                shape = CircleShape,
            )
            .padding(3.dp)
            .clip(CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap != null) {
            Image(bitmap!!.asImageBitmap(), participant.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Text(participant.name.trim().firstOrNull()?.uppercase() ?: "?", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun PrivateChat(st: GameState, tokenOverride: String?, targetOverride: String? = null) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var selectedPlayer by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val isAdmin = st.self.role == "admin"
    val target = if (isAdmin) targetOverride?.takeIf { id -> st.players.any { it.id == id } }
        ?: selectedPlayer.takeIf { id -> st.players.any { it.id == id } }
        ?: st.players.firstOrNull()?.id.orEmpty() else st.self.id.orEmpty()
    val messages = st.privateMessages.filter { it.playerId == target }
    val listState = rememberLazyListState()
    LaunchedEffect(target, messages.size) { if (messages.isNotEmpty()) listState.animateScrollToItem(messages.size - 1) }
    fun send() {
        val content = text.trim()
        if (content.isEmpty() || target.isEmpty()) return
        scope.launch {
            busy = true
            try {
                if (tokenOverride != null) withContext(Dispatchers.IO) {
                    Api.sendPrivateMessage(st.game.code, tokenOverride, content, if (isAdmin) target else null)
                } else GameRepository.sendPrivateMessage(content)
                text = ""
            } catch (e: ApiException) { Toast.makeText(ctx, e.message, Toast.LENGTH_SHORT).show() }
            finally { busy = false }
        }
    }
    Column(Modifier.fillMaxSize().imePadding()) {
        if (isAdmin && targetOverride == null) {
            LazyRow(Modifier.fillMaxWidth(), contentPadding = PaddingValues(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(st.players, key = { it.id }) { p ->
                    FilterChip(selected = target == p.id, onClick = { selectedPlayer = p.id }, label = { Text(p.name) })
                }
            }
        } else {
            Text("Nur du und die Spielleitung können diese Unterhaltung lesen.", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.labelSmall)
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (messages.isEmpty()) item { Text("Noch keine privaten Nachrichten.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
            items(messages, key = { it.id }) { message ->
                val mine = message.senderRole == "admin"
                Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (mine) MaterialTheme.colorScheme.primary.copy(alpha = 0.25f) else MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier.widthIn(max = 300.dp),
                    ) {
                        Column(Modifier.padding(10.dp)) {
                            Text("${message.sender} · ${clock(message.ts)}", style = MaterialTheme.typography.labelSmall)
                            Text(message.text)
                        }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                text, { text = it.take(1000) }, Modifier.weight(1f), placeholder = { Text("Private Nachricht …") }, singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { send() }),
            )
            Button(onClick = { send() }, enabled = !busy && text.isNotBlank()) { Text("Senden") }
        }
    }
}

@Composable
private fun TeamChat(st: GameState, channel: String, tokenOverride: String?) {
    // Spielleitung sieht alle Kanäle; sonst nur den gewählten
    val admin = st.self.role == "admin"
    var adminTarget by rememberSaveable(st.game.code) { mutableStateOf("all") }
    val msgs = st.chat.filter { admin || it.channel == channel }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var recording by remember { mutableStateOf(false) }
    var recSeconds by remember { mutableStateOf(0) }
    val recorder = remember { VoiceRecorder(ctx) }
    val listState = rememberLazyListState()
    val player = remember { mutableStateOf<MediaPlayer?>(null) }
    var playing by remember { mutableStateOf<String?>(null) }
    DisposableEffect(Unit) { onDispose { recorder.cancel(); player.value?.release() } }
    LaunchedEffect(msgs.size) { if (msgs.isNotEmpty()) listState.animateScrollToItem(msgs.size - 1) }
    LaunchedEffect(recording) { while (recording) { recSeconds = ((System.currentTimeMillis() - recorder.startedAt) / 1000).toInt(); delay(250) } }

    val micPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (!ok) Toast.makeText(ctx, "Ohne Mikrofon keine Sprachnachrichten.", Toast.LENGTH_LONG).show()
    }
    fun send() {
        val t = text.trim(); if (t.isEmpty()) return
        scope.launch {
            busy = true
            try {
                if (admin && tokenOverride != null) {
                    withContext(Dispatchers.IO) { Api.sendChat(st.game.code, tokenOverride, t, adminTarget) }
                } else GameRepository.sendChat(t, channel)
                text = ""
            } catch (e: ApiException) { Toast.makeText(ctx, e.message, Toast.LENGTH_SHORT).show() } finally { busy = false }
        }
    }
    fun play(m: ChatMsg) {
        val v = m.voice ?: return
        player.value?.release(); player.value = null
        if (playing == m.id) { playing = null; return }
        scope.launch {
            val f = GameRepository.voiceFile(ctx, v.id)
            if (f == null) { Toast.makeText(ctx, "Sprachnachricht nicht verfügbar", Toast.LENGTH_SHORT).show(); return@launch }
            try {
                val mp = MediaPlayer().apply {
                    setDataSource(f.absolutePath)
                    setOnCompletionListener { playing = null; it.release(); if (player.value === it) player.value = null }
                    prepare(); start()
                }
                player.value = mp; playing = m.id
            } catch (e: Exception) { Toast.makeText(ctx, "Abspielen fehlgeschlagen", Toast.LENGTH_SHORT).show() }
        }
    }
    val teamName = when (st.self.role) { "runner" -> "Runner"; "hunter" -> "Hunter"; "spectator" -> "Zuschauer"; else -> "alle Teams" }
    // Zuschauer lesen im Chat für alle nur mit (sonst könnten sie Positionen verraten)
    val canWrite = admin || !(channel == "all" && st.self.role == "spectator")

    Column(Modifier.fillMaxSize().imePadding()) {
        if (admin) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("all" to "Alle", "runner" to "Runner", "hunter" to "Hunter").forEach { (target, label) ->
                    FilterChip(selected = adminTarget == target, onClick = { adminTarget = target }, label = { Text(label) })
                }
            }
        }
        Text(
            if (admin) "Du siehst alle Nachrichten live. Neue Nachricht an: ${when (adminTarget) { "runner" -> "Runner"; "hunter" -> "Hunter"; else -> "alle" }}."
            else if (channel == "all") "🌍 Hier lesen ALLE mit – auch das andere Team!" + (if (st.self.role == "spectator") " Als Zuschauer liest du nur mit." else "")
            else "Nur dein Team ($teamName) liest mit.",
            Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (msgs.isEmpty()) item { Text("Noch keine Nachrichten.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
            items(msgs, key = { it.id }) { m ->
                val mine = m.pid == st.self.id || m.senderRole == "admin"
                Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (mine) MaterialTheme.colorScheme.primary.copy(alpha = 0.25f) else MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier.widthIn(max = 300.dp),
                    ) {
                        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                            Text(
                                (if (admin) "[${m.sourceLabel.ifBlank { if (m.channel == "all") "Alle-Chat" else "${roleName(m.team)}-Chat" }}] " else "") +
                                    "${m.name}${if (admin || channel == "all") " (${roleName(m.senderRole.ifBlank { m.team })})" else ""} · ${clock(m.ts)}",
                                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            val v = m.voice
                            if (v != null) {
                                TextButton(onClick = { play(m) }) { Text(if (playing == m.id) "⏹️ Stopp" else "▶️ Sprachnachricht · ${v.dur} s") }
                            } else Text(m.text)
                        }
                    }
                }
            }
        }
        if (canWrite) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (recording) {
                    Text("⏺️ Aufnahme … $recSeconds s / 30 s – loslassen zum Senden", Modifier.weight(1f), color = Color(0xFFFF6B6B), fontWeight = FontWeight.Bold)
                } else {
                    OutlinedTextField(
                        text, { text = it.take(300) }, Modifier.weight(1f), placeholder = { Text("Nachricht ans Team …") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { send() }),
                    )
                    Button(onClick = { send() }, enabled = !busy && text.isNotBlank()) { Text("Senden") }
                }
                if (!admin && st.settings.voiceEnabled) {
                    // Walkie-Talkie: gedrückt halten zum Sprechen
                    Box(
                        Modifier.size(52.dp).clip(CircleShape).background(if (recording) Color(0xFFFF3B30) else Color(0xFFD64545))
                            .pointerInput(Unit) {
                                detectTapGestures(
                                    onPress = {
                                        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                                            micPerm.launch(Manifest.permission.RECORD_AUDIO)
                                            return@detectTapGestures
                                        }
                                        if (!recorder.start()) { Toast.makeText(ctx, "Mikrofon nicht verfügbar", Toast.LENGTH_SHORT).show(); return@detectTapGestures }
                                        recording = true
                                        tryAwaitRelease()
                                        recording = false
                                        val res = recorder.stop()
                                        if (res == null) Toast.makeText(ctx, "Zu kurz – gedrückt halten zum Sprechen", Toast.LENGTH_SHORT).show()
                                        else scope.launch {
                                            try { withContext(Dispatchers.IO) { GameRepository.sendVoice(res.first, res.second, channel) } }
                                            catch (e: ApiException) { Toast.makeText(ctx, e.message, Toast.LENGTH_SHORT).show() }
                                        }
                                    },
                                )
                            },
                        contentAlignment = Alignment.Center,
                    ) { Text("🎙️", fontSize = 24.sp) }
                }
            }
        }
    }
}

@Composable
private fun MessagesList(st: GameState) {
    if (st.messages.isEmpty()) {
        Text("Noch nichts passiert.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items(st.messages.reversed(), key = { it.id }) { m ->
            val admin = m.kind == "admin"
            val cheat = m.kind == "cheat"
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(10.dp)) {
                    Text(
                        (if (admin) "📣 Spielleitung · " else if (cheat) "⚠️ Anti-Cheat · " else "") + clock(m.ts) + " Uhr",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (admin || cheat) Color(0xFFF2BC0F) else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(m.text, fontWeight = if (admin) FontWeight.Bold else FontWeight.Normal)
                }
            }
        }
    }
}
