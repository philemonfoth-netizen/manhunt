package eu.nebendahl.manhunt

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Path
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.view.MotionEvent
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.widget.Toast
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.tileprovider.tilesource.XYTileSource
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.CopyrightOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Overlay
import org.osmdroid.views.overlay.Polygon
import org.osmdroid.views.overlay.Polyline
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private const val C_RUNNER = 0xFF2E9E5B.toInt()
private const val C_HUNTER = 0xFFD64545.toInt()
private const val C_SELF = 0xFF2F7BFF.toInt()
private const val C_CAUGHT = 0xFF888888.toInt()
private const val C_ZONE = 0xFFF2BC0F.toInt()
private const val C_QUEST = 0xFF9B6BFF.toInt()
private const val C_LIVE = 0xFFFF3B30.toInt()
private const val CHAT_MAP_DURATION_MS = 10_000L

private fun mapTileSource(style: String) = when (style) {
    "topo" -> TileSourceFactory.OpenTopo
    "satellite" -> XYTileSource(
        "Esri World Imagery", 0, 19, 256, "",
        arrayOf("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/"),
        "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    )
    else -> TileSourceFactory.MAPNIK
}

/** Ein Spieler, auf den die Karte springen soll (vom Spieler-Tab aus). */
data class MapFocus(val playerId: String? = null, val point: Pair<Double, Double>? = null, val nonce: Long = System.nanoTime())

@Composable
fun MapTab(st: GameState, serverNow: Long, focus: MapFocus?, useMyGps: Boolean = true, onFocusHandled: () -> Unit) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val mapStyle by AppSettings.mapStyle.collectAsState()
    val liveFix by GameRepository.myFix.collectAsState()
    // Im Archiv (vergangenes Spiel) nicht die aktuelle GPS-Position einblenden
    val fix = if (useMyGps) liveFix else null
    val scope = rememberCoroutineScope()
    val routePicking = remember(st.game.code) { mutableStateOf(false) }
    val routePoints = remember(st.game.code) { mutableStateOf<List<GeoCoord>>(emptyList()) }
    val routeDestination = remember(st.game.code) { mutableStateOf<GeoCoord?>(null) }
    val routeStatus = remember(st.game.code) { mutableStateOf("") }
    val currentState by rememberUpdatedState(st)
    val currentFix by rememberUpdatedState(fix)
    val mapView = remember {
        MapView(ctx).apply {
            setTileSource(mapTileSource(mapStyle))
            setMultiTouchControls(true)
            isTilesScaledToDpi = true
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            minZoomLevel = 3.0
            maxZoomLevel = 19.0
            controller.setZoom(6.0)
            controller.setCenter(GeoPoint(51.1, 10.4))
        }
    }
    val routeTapOverlay = remember(mapView) {
        object : Overlay() {
            override fun onSingleTapConfirmed(event: MotionEvent?, map: MapView?): Boolean {
                if (!routePicking.value || event == null || map == null) return false
                val destination = map.projection.fromPixels(event.x.toInt(), event.y.toInt())
                routePicking.value = false
                routeDestination.value = GeoCoord(destination.latitude, destination.longitude)
                routePoints.value = emptyList()
                routeStatus.value = "Fußwegroute wird berechnet …"
                val start = currentFix ?: currentState.me()?.loc
                if (start == null) {
                    routeStatus.value = "Dein GPS-Standort ist noch nicht verfügbar."
                    return true
                }
                scope.launch {
                    try {
                        val result = withContext(Dispatchers.IO) {
                            Api.footRoute(start.lat, start.lng, destination.latitude, destination.longitude)
                        }
                        val route = result.optJSONArray("routes")?.optJSONObject(0)
                            ?: error("Für dieses Ziel wurde keine Route gefunden.")
                        val coordinates = route.optJSONObject("geometry")?.optJSONArray("coordinates")
                            ?: error("Routing-Dienst hat keine Route geliefert.")
                        if (coordinates.length() < 2) error("Für dieses Ziel wurde keine Route gefunden.")
                        routePoints.value = List(coordinates.length()) { index ->
                            val pair = coordinates.getJSONArray(index)
                            GeoCoord(pair.getDouble(1), pair.getDouble(0))
                        }
                        val distance = route.optDouble("distance", 0.0)
                        val minutes = (route.optDouble("duration", 0.0) / 60).toInt().coerceAtLeast(1)
                        routeStatus.value = "Fußweg: ${if (distance >= 1000) "%.1f km".format(distance / 1000) else "${distance.toInt()} m"} · ca. $minutes Min. Nur für dich sichtbar."
                    } catch (error: Exception) {
                        routeStatus.value = error.message ?: "Route konnte nicht berechnet werden."
                    }
                }
                return true
            }
        }
    }
    LaunchedEffect(mapStyle) { mapView.setTileSource(mapTileSource(mapStyle)) }
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_RESUME -> mapView.onResume()
                Lifecycle.Event.ON_PAUSE -> mapView.onPause()
                else -> {}
            }
        }
        owner.lifecycle.addObserver(obs)
        if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) mapView.onResume()
        onDispose {
            owner.lifecycle.removeObserver(obs)
            mapView.onPause()
            mapView.onDetach()
        }
    }

    // Nur neu zeichnen, wenn sich Daten ändern (nicht jede Sekunde), sonst schließen sich offene Infofenster.
    // Veraltete Positionen werden über einen Minutentakt aktualisiert.
    val serverOffset = remember(st.game.code) { serverNow - System.currentTimeMillis() }
    val currentServerNow = System.currentTimeMillis() + serverOffset
    val minute = currentServerNow / 60_000
    val avatarImages = remember(st.game.code) { mutableStateMapOf<String, Pair<Long, Bitmap>>() }
    val avatarVersions = st.players.map { it.id to it.avatar }
    LaunchedEffect(avatarVersions) {
        for (p in st.players) {
            val version = p.avatar
            if (version == null) {
                avatarImages.remove(p.id)
            } else if (avatarImages[p.id]?.first != version) {
                launch {
                    val bitmap = withContext(Dispatchers.IO) {
                        runCatching {
                            val bytes = Api.bytes(Api.avatarUrl(p.name, version))
                            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                        }.getOrNull()
                    }
                    if (bitmap != null) avatarImages[p.id] = version to bitmap
                }
            }
        }
    }
    val avatarSnapshot = avatarImages.toMap()
    // Wiederholung nach Spielende: null = normale Ansicht, sonst Zeitpunkt (Server-Zeit)
    var replayT by remember(st.game.code) { mutableStateOf<Long?>(null) }
    var playing by remember { mutableStateOf(false) }
    var chatTick by remember(st.game.code) { mutableStateOf(0L) }
    LaunchedEffect(st.chat, replayT, chatTick) {
        if (replayT == null) {
            val now = System.currentTimeMillis() + serverOffset
            val nextExpiry = st.chat.asSequence()
                .filter { it.position != null }
                .map { it.ts + CHAT_MAP_DURATION_MS }
                .filter { it > now }
                .minOrNull()
            if (nextExpiry != null) {
                kotlinx.coroutines.delay((nextExpiry - now).coerceAtLeast(1))
                chatTick++
            }
        }
    }
    LaunchedEffect(st, fix, minute, replayT, avatarSnapshot, chatTick, routePoints.value) {
        redraw(mapView, st, fix, currentServerNow, replayT, avatarSnapshot, routePoints.value)
        mapView.overlays.add(routeTapOverlay)
        mapView.invalidate()
    }
    LaunchedEffect(playing) {
        val start = st.game.startedAt ?: return@LaunchedEffect
        val end = st.game.endedAt ?: return@LaunchedEffect
        if (!playing) return@LaunchedEffect
        val step = maxOf(1000L, (end - start) / 300) // ca. 30 s Abspieldauer
        var t = replayT?.takeIf { it < end } ?: start
        while (playing && t < end) { t = minOf(end, t + step); replayT = t; kotlinx.coroutines.delay(100) }
        playing = false
    }

    var centered by remember { mutableStateOf(false) }
    LaunchedEffect(st, fix) {
        if (!centered) centered = fitAll(mapView, st, fix, auto = true)
    }
    LaunchedEffect(focus) {
        val f = focus ?: return@LaunchedEffect
        val p = st.players.firstOrNull { it.id == f.playerId }
        val l = if (p != null && p.id == st.self.id) fix ?: p.loc else p?.loc
        val target = f.point?.let { GeoPoint(it.first, it.second) } ?: l?.let { GeoPoint(it.lat, it.lng) }
        if (target != null) {
            mapView.controller.setZoom(maxOf(mapView.zoomLevelDouble, 16.0))
            mapView.controller.animateTo(target)
            centered = true
            if (f.playerId != null) mapView.overlays.filterIsInstance<Marker>().firstOrNull { it.id == f.playerId }?.showInfoWindow()
        }
        onFocusHandled()
    }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            AndroidView(factory = { mapView }, modifier = Modifier.fillMaxSize())
            Column(
                Modifier.align(Alignment.BottomEnd).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalAlignment = Alignment.End,
            ) {
                if (st.self.role == "runner" || st.self.role == "hunter") {
                    SmallFloatingActionButton(onClick = {
                        routePicking.value = true
                        routeStatus.value = "Tippe auf die Karte, um dein persönliches Ziel zu setzen."
                    }) { Text("Route") }
                    if (routeDestination.value != null) {
                        SmallFloatingActionButton(onClick = {
                            routePoints.value = emptyList()
                            routeDestination.value = null
                            routeStatus.value = ""
                        }) { Text("Route löschen") }
                        SmallFloatingActionButton(onClick = {
                            val target = routeDestination.value ?: return@SmallFloatingActionButton
                            val origin = routePoints.value.firstOrNull() ?: (fix ?: st.me()?.loc)
                            val originPart = origin?.let { "&origin=${it.lat},${it.lng}" }.orEmpty()
                            val url = Uri.parse("https://www.google.com/maps/dir/?api=1$originPart" +
                                "&destination=${target.lat},${target.lng}&travelmode=walking")
                            try {
                                ctx.startActivity(Intent(Intent.ACTION_VIEW, url))
                            } catch (error: Exception) {
                                Toast.makeText(ctx, "Navigation konnte nicht geöffnet werden: ${error.message}", Toast.LENGTH_LONG).show()
                            }
                        }) { Text("Navigation starten") }
                    }
                    if (routeStatus.value.isNotBlank()) {
                        Surface(color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f)) {
                            Text(routeStatus.value, Modifier.padding(8.dp), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                SmallFloatingActionButton(onClick = {
                    if (!fitAll(mapView, st, fix, auto = false)) Toast.makeText(ctx, "Noch keine Positionen zu sehen.", Toast.LENGTH_SHORT).show()
                }) { Text("⤢") }
                SmallFloatingActionButton(onClick = {
                    val l = fix ?: st.me()?.loc
                    if (l != null) {
                        mapView.controller.setZoom(maxOf(mapView.zoomLevelDouble, 16.0))
                        mapView.controller.animateTo(GeoPoint(l.lat, l.lng))
                    } else {
                        Toast.makeText(ctx, "Dein Standort ist noch nicht bekannt.", Toast.LENGTH_SHORT).show()
                    }
                }) { Text("⌖") }
            }
        }
        val start = st.game.startedAt
        val end = st.game.endedAt
        if (st.game.status == "ended" && start != null && end != null && end > start) {
            Surface(color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("🎬 Wiederholung " + fmtDur((replayT ?: end) - start), Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
                        TextButton(onClick = { playing = !playing }) { Text(if (playing) "⏸️ Pause" else "▶️ Abspielen") }
                        if (replayT != null) TextButton(onClick = { playing = false; replayT = null }) { Text("Ende") }
                    }
                    Slider(
                        value = ((replayT ?: end) - start).toFloat(),
                        onValueChange = { playing = false; replayT = start + it.toLong() },
                        valueRange = 0f..(end - start).toFloat(),
                    )
                }
            }
        }
    }
}

/** Alle sichtbaren Positionen einpassen. Gibt true zurück, wenn es etwas zum Einpassen gab. */
private fun fitAll(m: MapView, st: GameState, fix: Loc?, auto: Boolean): Boolean {
    val pts = st.players.filter { it.id != st.self.id }.mapNotNull { it.loc }.map { GeoPoint(it.lat, it.lng) }.toMutableList()
    (fix ?: st.me()?.loc)?.let { pts += GeoPoint(it.lat, it.lng) }
    val s = st.settings
    if (pts.isEmpty() && s.zoneEnabled) {
        val box = Polygon.pointsAsCircle(GeoPoint(s.zoneLat, s.zoneLng), s.zoneRadiusM)
        whenLaidOut(m) { m.zoomToBoundingBox(BoundingBox.fromGeoPointsSafe(box), !auto, 40) }
        return true
    }
    if (pts.isEmpty()) return false
    whenLaidOut(m) {
        if (pts.size == 1) {
            m.controller.setZoom(16.0)
            m.controller.setCenter(pts[0])
        } else {
            m.zoomToBoundingBox(BoundingBox.fromGeoPointsSafe(pts).increaseByScale(1.3f), !auto, 60)
            if (m.zoomLevelDouble > 17.0) m.controller.setZoom(17.0)
        }
    }
    return true
}

private fun whenLaidOut(m: MapView, block: () -> Unit) {
    if (m.width > 0 && m.height > 0) m.post(block)
    else m.addOnFirstLayoutListener { _, _, _, _, _ -> block() }
}

internal fun nearestRunnerText(st: GameState, fix: Loc?, serverNow: Long): String? {
    if (st.self.role != "hunter" || !st.settings.showDistance || st.game.status != "running") return null
    val cands = st.players.filter { it.role == "runner" && !it.caught && it.loc != null }
    if (cands.isEmpty()) {
        val rel = st.game.releaseAt
        return if (rel != null && serverNow < rel) "Noch Vorsprung: die Runner sind noch nicht sichtbar." else "Noch kein Runner sichtbar."
    }
    val myLoc = fix ?: st.me()?.loc ?: return "Nächster Runner: warte auf dein GPS …"
    val best = cands.minByOrNull { haversine(myLoc.lat, myLoc.lng, it.loc!!.lat, it.loc.lng) }!!
    val l = best.loc!!
    val d = haversine(myLoc.lat, myLoc.lng, l.lat, l.lng)
    val b = bearing(myLoc.lat, myLoc.lng, l.lat, l.lng)
    val approx = if (st.settings.fuzzMeters > 0) "ca. " else ""
    return "Nächster Runner: ${best.name} · $approx${distTextRounded(d)} Richtung ${compassLong(b)} (Stand ${ago(serverNow - l.ts)})"
}

/** Punkt mit Namensschild darunter. */
private fun pin(ctx: Context, color: Int, label: String, big: Boolean, faded: Boolean, avatar: Bitmap? = null): Drawable {
    val d = ctx.resources.displayMetrics.density
    val r = (if (big) 11 else 9) * d
    val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 12 * d
        typeface = Typeface.DEFAULT_BOLD
        this.color = Color.WHITE
        textAlign = Paint.Align.CENTER
    }
    val tw = text.measureText(label)
    val padX = 5 * d
    val labelH = 17 * d
    val w = maxOf(2 * r + 4 * d, tw + 2 * padX).roundToInt()
    // Punkt in der Mitte der Grafik, Schild darunter -> Anker bleibt mittig auf dem Punkt
    val h = ((r + 2 * d) * 2 + 2 * (labelH + 3 * d)).roundToInt()
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val cx = w / 2f
    val cy = h / 2f
    val alpha = if (faded) 140 else 255
    val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color; this.alpha = alpha }
    val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 2.5f * d; this.alpha = alpha
    }
    if (avatar == null) c.drawCircle(cx, cy, r, fill) else {
        val path = Path().apply { addCircle(cx, cy, r, Path.Direction.CW) }
        val save = c.save()
        c.clipPath(path)
        val side = minOf(avatar.width, avatar.height)
        val left = (avatar.width - side) / 2
        val top = (avatar.height - side) / 2
        c.drawBitmap(avatar, Rect(left, top, left + side, top + side), RectF(cx - r, cy - r, cx + r, cy + r), Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
        c.restoreToCount(save)
    }
    c.drawCircle(cx, cy, r, stroke)
    if (label.isNotEmpty()) {
        val top = cy + r + 3 * d
        val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = Color.argb(if (faded) 120 else 190, 0, 0, 0) }
        c.drawRoundRect(cx - tw / 2 - padX, top, cx + tw / 2 + padX, top + labelH, 6 * d, 6 * d, bg)
        c.drawText(label, cx, top + labelH - 5 * d, text)
    }
    return BitmapDrawable(ctx.resources, bmp)
}

private fun chatBubbleIcon(ctx: Context, message: ChatMsg): Drawable {
    val density = ctx.resources.displayMetrics.density
    val width = (240 * density).roundToInt()
    val padding = (10 * density).roundToInt()
    val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.BLACK
        textSize = 12 * density
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.BLACK
        textSize = 13 * density
    }
    val title = message.name
    val content = if (message.voice != null) "🎙️ Sprachnachricht" else message.text
    val body = "${message.sourceLabel.ifBlank { "Chat" }} · $content".take(180)
    val layout = StaticLayout.Builder.obtain(body, 0, body.length, bodyPaint, width - padding * 2)
        .setAlignment(Layout.Alignment.ALIGN_NORMAL)
        .setMaxLines(3)
        .setEllipsize(TextUtils.TruncateAt.END)
        .build()
    val titleHeight = (18 * density).roundToInt()
    val tail = (10 * density).roundToInt()
    val height = padding * 2 + titleHeight + layout.height + tail
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val bg = when (message.team) {
        "hunter" -> 0xFFFFE2DE.toInt()
        "runner" -> 0xFFE0F3E6.toInt()
        else -> Color.WHITE
    }
    val edge = when (message.team) {
        "hunter" -> C_HUNTER
        "runner" -> C_RUNNER
        else -> Color.DKGRAY
    }
    val rect = RectF(2f, 2f, width - 2f, height - tail)
    val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = bg; style = Paint.Style.FILL }
    val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = edge; style = Paint.Style.STROKE; strokeWidth = 2 * density }
    canvas.drawRoundRect(rect, 10 * density, 10 * density, fill)
    canvas.drawRoundRect(rect, 10 * density, 10 * density, stroke)
    val left = (width - 22 * density) / 2
    val pointer = Path().apply {
        moveTo(left, height - tail)
        lineTo(left + 10 * density, height - tail)
        lineTo(left + 5 * density, height - 2 * density)
        close()
    }
    canvas.drawPath(pointer, fill)
    canvas.drawPath(pointer, stroke)
    canvas.drawText(title, padding.toFloat(), padding + titlePaint.textSize, titlePaint)
    canvas.save()
    canvas.translate(padding.toFloat(), (padding + titleHeight).toFloat())
    layout.draw(canvas)
    canvas.restore()
    return BitmapDrawable(ctx.resources, bitmap)
}

/** Rundes Symbol mit Emoji (für Pickups und Quest-Ziele). */
private fun emojiPin(ctx: Context, emoji: String, ring: Int): Drawable {
    val d = ctx.resources.displayMetrics.density
    val size = (34 * d).roundToInt()
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val r = size / 2f
    c.drawCircle(r, r, r - 2 * d, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(230, 20, 32, 26) })
    c.drawCircle(r, r, r - 2 * d, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ring; style = Paint.Style.STROKE; strokeWidth = 3 * d })
    val tp = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 18 * d; textAlign = Paint.Align.CENTER }
    c.drawText(emoji, r, r - (tp.descent() + tp.ascent()) / 2, tp)
    return BitmapDrawable(ctx.resources, bmp)
}

private fun circle(m: MapView, center: GeoPoint, radius: Double, color: Int, fillAlpha: Int, dashed: Boolean = false) =
    Polygon(m).apply {
        points = Polygon.pointsAsCircle(center, radius)
        fillPaint.color = Color.argb(fillAlpha, Color.red(color), Color.green(color), Color.blue(color))
        outlinePaint.color = color
        outlinePaint.strokeWidth = if (dashed) 6f else 2f
        if (dashed) outlinePaint.pathEffect = DashPathEffect(floatArrayOf(30f, 20f), 0f)
        setOnClickListener { _, _, _ -> false }
        infoWindow = null
    }

private fun redraw(
    m: MapView, st: GameState, fix0: Loc?, serverNow: Long, replayT: Long? = null,
    avatars: Map<String, Pair<Long, Bitmap>> = emptyMap(),
    routePoints: List<GeoCoord> = emptyList(),
) {
    // In der Wiederholung: nur die Route bis zum gewählten Zeitpunkt, Position = letzter Punkt davor
    val fix = if (replayT != null) null else fix0
    val mapMessages = st.chat + if (st.self.role == "admin") st.privateMessages.map { message ->
        ChatMsg(
            id = message.id,
            ts = message.ts,
            pid = message.playerId,
            name = message.sender,
            team = message.playerRole,
            text = message.text,
            voice = null,
            channel = "private",
            position = message.position,
            senderRole = message.senderRole,
            sourceLabel = "Privat · ${message.playerName.ifBlank { "Spieler" }}",
        )
    } else emptyList()
    val shownChat = mapMessages.filter { message ->
        message.position != null && if (replayT != null) {
            message.ts <= replayT && message.ts + CHAT_MAP_DURATION_MS > replayT
        } else message.ts <= serverNow && message.ts + CHAT_MAP_DURATION_MS > serverNow
    }
    val shown = st.copy(
        players = if (replayT == null) st.players else st.players.map { p ->
            val tr = p.trail.filter { it.ts <= replayT }
            p.copy(trail = tr, loc = tr.lastOrNull()?.let { Loc(it.lat, it.lng, 0.0, it.ts) })
        },
        chat = shownChat,
        pickups = if (replayT != null) emptyList() else st.pickups,
        self = if (replayT != null) st.self.copy(quests = emptyList()) else st.self,
    )
    redrawState(m, shown, fix, replayT ?: serverNow, avatars, routePoints)
}

private fun redrawState(
    m: MapView, st: GameState, fix: Loc?, serverNow: Long,
    avatars: Map<String, Pair<Long, Bitmap>>, routePoints: List<GeoCoord>,
) {
    val ctx = m.context
    val openId = m.overlays.filterIsInstance<Marker>().firstOrNull { it.isInfoWindowShown }?.id
    m.overlays.forEach { if (it is Marker) it.closeInfoWindow() }
    m.overlays.clear()
    m.overlays.add(CopyrightOverlay(ctx))
    val s = st.settings
    val ended = st.game.status == "ended"
    for (drawing in st.drawings) {
        val color = runCatching { Color.parseColor(drawing.color) }.getOrDefault(C_HUNTER)
        val vertices = if (drawing.points.isNotEmpty()) drawing.points else {
            val lat = drawing.lat
            val lng = drawing.lng
            if (lat == null || lng == null) continue
            val latOffset = drawing.sizeM / 111_320.0
            val lngOffset = drawing.sizeM / maxOf(1_000.0, 111_320.0 * kotlin.math.cos(Math.toRadians(lat)))
            if (drawing.type == "circle") {
                List(32) { index ->
                    val angle = index * Math.PI * 2 / 32
                    GeoCoord(lat + latOffset * kotlin.math.sin(angle), lng + lngOffset * kotlin.math.cos(angle))
                }
            } else if (drawing.type == "square") {
                listOf(
                    GeoCoord(lat - latOffset, lng - lngOffset), GeoCoord(lat - latOffset, lng + lngOffset),
                    GeoCoord(lat + latOffset, lng + lngOffset), GeoCoord(lat + latOffset, lng - lngOffset),
                )
            } else emptyList()
        }
        when (drawing.type) {
            "point" -> {
                val lat = drawing.lat ?: continue
                val lng = drawing.lng ?: continue
                m.overlays.add(circle(m, GeoPoint(lat, lng), 9.0, color, 18))
            }
            "circle", "square", "polygon" -> if (vertices.size >= 3) m.overlays.add(Polygon(m).apply {
                points = vertices.map { GeoPoint(it.lat, it.lng) }
                fillPaint.color = Color.argb(45, Color.red(color), Color.green(color), Color.blue(color))
                outlinePaint.color = color
                outlinePaint.strokeWidth = 5f
                title = drawing.label.ifBlank { when (drawing.type) {
                    "circle" -> "Kreis"
                    "square" -> "Quadrat"
                    else -> "Polygon"
                } }
            })
            "freehand" -> if (vertices.size >= 2) m.overlays.add(Polyline(m).apply {
                setPoints(vertices.map { GeoPoint(it.lat, it.lng) })
                outlinePaint.color = color
                outlinePaint.strokeWidth = 6f
                title = drawing.label.ifBlank { "Freihandlinie" }
                infoWindow = null
            })
            "text" -> {
                val lat = drawing.lat ?: continue
                val lng = drawing.lng ?: continue
                m.overlays.add(Marker(m).apply {
                    position = GeoPoint(lat, lng)
                    title = drawing.text.orEmpty().ifBlank { "Kartentext" }
                    snippet = "Karten-Text · ${drawing.createdBy}"
                    setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_BOTTOM)
                })
            }
        }
    }
    if (routePoints.size >= 2) {
        m.overlays.add(Polyline(m).apply {
            setPoints(routePoints.map { GeoPoint(it.lat, it.lng) })
            outlinePaint.color = Color.rgb(20, 89, 189)
            outlinePaint.strokeWidth = 8f
            infoWindow = null
        })
        routePoints.lastOrNull()?.let { target ->
            m.overlays.add(Marker(m).apply {
                id = "private-route-target"
                position = GeoPoint(target.lat, target.lng)
                title = "Dein persönliches Routenziel"
                setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
            })
        }
    }
    if (s.zoneEnabled) m.overlays.add(circle(m, GeoPoint(s.zoneLat, s.zoneLng), s.zoneRadiusM, C_ZONE, 18, dashed = true))
    if (st.gameplay.prisonZone.size >= 3) {
        m.overlays.add(Polygon(m).apply {
            points = st.gameplay.prisonZone.map { GeoPoint(it.lat, it.lng) }
            fillPaint.color = android.graphics.Color.argb(35, 198, 48, 30)
            outlinePaint.color = C_HUNTER
            outlinePaint.strokeWidth = 5f
            title = "Gefängnis – Hunter dürfen diesen Bereich nicht betreten"
        })
    }
    val mission = st.gameplay.mission
    val selectedMissionLocation = mission?.location
    val missionSites = selectedMissionLocation?.let { listOf(it) } ?: mission?.possibleLocations.orEmpty()
    for (site in missionSites) {
        val point = GeoPoint(site.lat, site.lng)
        m.overlays.add(circle(m, point, site.radiusM, if (selectedMissionLocation != null) C_RUNNER else C_QUEST, 30, dashed = true))
        m.overlays.add(Marker(m).apply {
            id = "mission:" + site.id
            position = point
            title = if (selectedMissionLocation != null) "Missionsziel: ${site.name}" else "Möglicher Missionsstandort: ${site.name}"
            setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
            icon = emojiPin(ctx, if (selectedMissionLocation != null) "🎯" else "❔", if (selectedMissionLocation != null) C_RUNNER else C_QUEST)
        })
    }

    fun colorOf(p: Player) = when {
        p.id == st.self.id -> C_SELF
        p.caught -> C_CAUGHT
        p.role == "runner" -> C_RUNNER
        else -> C_HUNTER
    }
    val fuzzed = { p: Player -> s.fuzzMeters > 0 && st.self.role == "hunter" && p.role == "runner" && !ended }

    for (p in st.players) {
        if (p.trail.size > 1) {
            m.overlays.add(
                Polyline(m).apply {
                    setPoints(p.trail.map { GeoPoint(it.lat, it.lng) })
                    outlinePaint.color = colorOf(p)
                    outlinePaint.strokeWidth = 6f
                    outlinePaint.alpha = 150
                    infoWindow = null
                },
            )
        }
    }
    // Fähigkeiten zum Einsammeln und Quest-Ziele
    for (pu in st.pickups) {
        val gp = GeoPoint(pu.lat, pu.lng)
        m.overlays.add(circle(m, gp, st.settings.pickupCollectM.toDouble(), C_ZONE, 40))
        m.overlays.add(
            Marker(m).apply {
                id = "pickup:" + pu.id
                position = gp
                title = (if (pu.drop) "📦 " else "🎁 ") + pu.name
                snippet = (if (!pu.drop) "Hier liegt eine Fähigkeit. Lauf hin, um sie einzusammeln!"
                else if (pu.landed(serverNow)) "Versorgungsabwurf mit ${st.settings.supplyDropAbilities} Fähigkeiten – schnell hin!"
                else "Versorgungsabwurf – landet in ${fmtDur((pu.activeAt ?: serverNow) - serverNow)}") +
                    (fix?.let { "\nEntfernung: " + distTextRounded(haversine(it.lat, it.lng, pu.lat, pu.lng)) } ?: "")
                setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
                icon = emojiPin(ctx, if (pu.drop) "📦" else "🎁", if (pu.drop) C_LIVE else C_ZONE)
            },
        )
    }
    for (q in st.self.quests) {
        val t = q.target ?: continue
        if (q.status != "active") continue
        val gp = GeoPoint(t.lat, t.lng)
        m.overlays.add(circle(m, gp, t.radiusM, C_QUEST, 30, dashed = true))
        m.overlays.add(
            Marker(m).apply {
                id = "quest:" + q.id
                position = gp
                title = "Quest-Ziel: ${t.name}"
                snippet = fix?.let { "Entfernung: " + distTextRounded(haversine(it.lat, it.lng, t.lat, t.lng)) } ?: ""
                setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
                icon = emojiPin(ctx, "🚩", C_QUEST)
            },
        )
    }
    val markers = mutableListOf<Marker>()
    for (p in st.players) {
        val isSelf = p.id == st.self.id
        // Eigene Position bevorzugt direkt vom GPS dieses Handys
        val l = if (isSelf) fix ?: p.loc else p.loc
        l ?: continue
        val stale = st.game.status == "running" && !isSelf && serverNow - l.ts > s.locationIntervalSec * 2_500L + 30_000L
        val gp = GeoPoint(l.lat, l.lng)
        if (fuzzed(p)) m.overlays.add(circle(m, gp, s.fuzzMeters.toDouble(), colorOf(p), 22))
        if (isSelf && l.acc > 0) m.overlays.add(circle(m, gp, l.acc, C_SELF, 20))
        markers += Marker(m).apply {
            id = p.id
            position = gp
            title = p.name + (if (isSelf) " (du)" else "") + " · " + roleName(p.role)
            val info = mutableListOf<String>()
            if (p.caught) info += "gefangen"
            if (p.outside) info += "außerhalb der Spielzone"
            info += "Stand: " + ago((if (isSelf && fix != null) System.currentTimeMillis() else serverNow) - l.ts)
            if (l.acc > 0) info += (if (fuzzed(p)) "ungenau, bis ±" else "Genauigkeit ±") + "${l.acc.roundToInt()} m"
            val speedKmh = p.loc?.speedKmh?.takeIf { p.role == "runner" || st.self.role == "admin" }
            if (speedKmh != null) info += "Geschwindigkeit: ca. ${"%.1f".format(java.util.Locale.GERMANY, speedKmh)} km/h"
            snippet = info.joinToString("\n")
            setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
            setInfoWindowAnchor(Marker.ANCHOR_CENTER, 0.3f)
            if (p.live != null) info += "📡 LIVE"
            if (p.frozen) info += "🧊 eingefroren"
            snippet = info.joinToString("\n")
            val label = (if (isSelf) "Ich" else p.name) +
                (speedKmh?.let { " · ${"%.1f".format(java.util.Locale.GERMANY, it)} km/h" } ?: "") +
                (if (p.live != null) " 📡" else "") + (if (p.frozen) " 🧊" else "")
            icon = pin(ctx, if (p.live != null && !isSelf) C_LIVE else colorOf(p), label, isSelf, stale, avatars[p.id]?.takeIf { it.first == p.avatar }?.second)
        }
    }
    // Eigener Marker zuletzt -> liegt oben
    markers.sortBy { it.id == st.self.id }
    m.overlays.addAll(markers)
    for (message in st.chat) {
        val position = st.players.firstOrNull { it.id == message.pid }?.loc ?: message.position ?: continue
        if (serverNow < message.ts || serverNow >= message.ts + CHAT_MAP_DURATION_MS) continue
        m.overlays.add(
            Marker(m).apply {
                id = "chat:${message.id}"
                this.position = GeoPoint(position.lat, position.lng)
                title = message.name
                snippet = if (message.voice != null) "🎙️ Sprachnachricht" else message.text
                setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_BOTTOM)
                icon = chatBubbleIcon(ctx, message)
            },
        )
    }
    markers.firstOrNull { it.id == openId }?.showInfoWindow()
    m.invalidate()
}
