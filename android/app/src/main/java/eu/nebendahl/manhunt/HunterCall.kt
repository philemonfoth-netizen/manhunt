package eu.nebendahl.manhunt

import android.content.Context
import android.media.AudioManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.isActive
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class CallParticipant(val id: String, val name: String, val avatar: Long?, val role: String, val muted: Boolean = false)
data class DirectHunterCall(
    val id: String, val status: String, val fromId: String, val fromName: String,
    val toId: String, val toName: String, val incoming: Boolean,
)

object HunterCallSessions {
    private var current: HunterCall? = null
    private val cleanupScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Synchronized fun get(context: Context, code: String, token: String, admin: Boolean): HunterCall {
        val existing = current
        if (existing != null && existing.matches(code, token, admin)) return existing
        current?.let { old -> cleanupScope.launch { old.leave() } }
        return HunterCall(context.applicationContext, code, token, admin).also { current = it }
    }
}

/** WebRTC mesh call. Admins join with receive-only audio transceivers. */
class HunterCall(private val context: Context, private val code: String, private val token: String, private val admin: Boolean) {
    val participants = androidx.compose.runtime.mutableStateOf<List<CallParticipant>>(emptyList())
    val directCalls = androidx.compose.runtime.mutableStateOf<List<DirectHunterCall>>(emptyList())
    val speaking = androidx.compose.runtime.mutableStateOf<Set<String>>(emptySet())
    var muted by androidx.compose.runtime.mutableStateOf(false)
        private set
    var joined by androidx.compose.runtime.mutableStateOf(false)
        private set
    val activeCallIsDirect get() = activeDirectCallId != null
    var error by androidx.compose.runtime.mutableStateOf<String?>(null)
        private set
    @Volatile private var selfId = ""
    @Volatile private var activeDirectCallId: String? = null
    private var factory: PeerConnectionFactory? = null
    private var audioDevice: org.webrtc.audio.JavaAudioDeviceModule? = null
    private var signalScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var pollJob: Job? = null
    private var audioSource: AudioSource? = null
    private var localAudio: AudioTrack? = null
    private var configuredIceServers = listOf(PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer())
    private val peers = ConcurrentHashMap<String, Peer>()
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var oldAudioMode: Int? = null
    private var oldSpeakerphone: Boolean? = null
    private data class Peer(val connection: PeerConnection, val pending: MutableList<IceCandidate> = mutableListOf())

    suspend fun join(directCallId: String? = null) {
        if (joined) return
        error = null
        activeDirectCallId = directCallId
        signalScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        initialize()
        joined = true
        oldAudioMode = audioManager.mode
        oldSpeakerphone = audioManager.isSpeakerphoneOn
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        audioManager.isSpeakerphoneOn = true
        try {
            poll()
            pollJob = signalScope.launch {
                while (isActive && joined) {
                    delay(1800)
                    try {
                        poll()
                        refreshSpeaking()
                    } catch (e: Exception) {
                        error = e.message ?: "Anrufverbindung fehlgeschlagen"
                        if (e is ApiException && e.status in 400..499) leave()
                    }
                }
            }
        } catch (e: Exception) {
            leave()
            throw e
        }
    }

    private fun initialize() {
        if (factory != null) return
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions(),
        )
        audioDevice = org.webrtc.audio.JavaAudioDeviceModule.builder(context.applicationContext).createAudioDeviceModule()
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(audioDevice).createPeerConnectionFactory()
        if (!admin) {
            audioSource = factory!!.createAudioSource(MediaConstraints())
            localAudio = factory!!.createAudioTrack("hunter-audio", audioSource).apply { setEnabled(true) }
        }
    }

    suspend fun poll() {
        if (!joined) return
        val result = withContext(Dispatchers.IO) { Api.callPoll(code, token, activeDirectCallId) }
        error = null
        selfId = result.getString("selfId")
        result.optJSONArray("iceServers")?.let { configured ->
            val parsed = buildList {
                for (i in 0 until configured.length()) {
                    val item = configured.optJSONObject(i) ?: continue
                    val urls = item.opt("urls")
                    val urlList = when (urls) {
                        is org.json.JSONArray -> List(urls.length()) { index -> urls.optString(index) }.filter(String::isNotBlank)
                        is String -> listOf(urls)
                        else -> emptyList()
                    }
                    for (url in urlList) {
                        val builder = PeerConnection.IceServer.builder(url)
                        if (item.has("username")) builder.setUsername(item.optString("username"))
                        if (item.has("credential")) builder.setPassword(item.optString("credential"))
                        add(builder.createIceServer())
                    }
                }
            }
            if (parsed.isNotEmpty()) configuredIceServers = parsed
        }
        val members = result.getJSONArray("participants")
        val current = List(members.length()) { i ->
            val item = members.getJSONObject(i)
            CallParticipant(
                item.getString("id"), item.optString("name"),
                item.optLong("avatar").takeIf { item.has("avatar") && !item.isNull("avatar") },
                item.optString("role"), item.optBoolean("muted", false),
            )
        }
        participants.value = current
        val currentIds = current.mapTo(mutableSetOf()) { it.id }
        peers.keys.toList().filterNot(currentIds::contains).forEach(::closePeer)
        current.filter { it.id != selfId && selfId < it.id && !peers.containsKey(it.id) }.forEach { remote ->
            val peer = makePeer(remote.id)
            val offer = createDescription(peer.connection, offer = true)
            setLocal(peer.connection, offer)
            withContext(Dispatchers.IO) { Api.callSignal(code, token, remote.id, "offer", sdpJson(peer.connection.localDescription), activeDirectCallId) }
        }
        val signals = result.getJSONArray("signals")
        for (i in 0 until signals.length()) handleSignal(signals.getJSONObject(i), current)
    }

    private fun makePeer(remoteId: String): Peer {
        peers[remoteId]?.let { return it }
        val connection = factory!!.createPeerConnection(PeerConnection.RTCConfiguration(configuredIceServers), object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) = Unit
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) = Unit
            override fun onStandardizedIceConnectionChange(state: PeerConnection.IceConnectionState?) = Unit
            override fun onConnectionChange(state: PeerConnection.PeerConnectionState?) = Unit
            override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) = Unit
            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate == null || !joined) return
                val json = JSONObject().put("sdpMid", candidate.sdpMid).put("sdpMLineIndex", candidate.sdpMLineIndex).put("candidate", candidate.sdp)
                signalScope.launch {
                    runCatching { Api.callSignal(code, token, remoteId, "candidate", json, activeDirectCallId) }
                }
            }
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit
            override fun onAddStream(stream: MediaStream?) { stream?.audioTracks?.forEach { it.setEnabled(true) } }
            override fun onRemoveStream(stream: MediaStream?) = Unit
            override fun onDataChannel(channel: DataChannel?) = Unit
            override fun onRenegotiationNeeded() = Unit
            override fun onAddTrack(receiver: org.webrtc.RtpReceiver?, streams: Array<out MediaStream>?) {
                (receiver?.track() as? AudioTrack)?.setEnabled(true)
            }
            override fun onTrack(transceiver: RtpTransceiver?) {
                (transceiver?.receiver?.track() as? AudioTrack)?.setEnabled(true)
            }
        }) ?: throw IllegalStateException("WebRTC konnte keine Peer-Verbindung erstellen")
        val peer = Peer(connection)
        peers[remoteId] = peer
        if (admin) {
            connection.addTransceiver(
                org.webrtc.MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO,
                RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY),
            )
        } else {
            connection.addTrack(localAudio, listOf("hunter-call"))
        }
        return peer
    }

    private suspend fun handleSignal(signal: JSONObject, members: List<CallParticipant>) {
        val senderId = signal.optString("senderId")
        val sender = members.firstOrNull { it.id == senderId } ?: return
        val peer = makePeer(sender.id)
        when (signal.optString("type")) {
            "offer" -> {
                setRemote(peer.connection, session(signal.getJSONObject("data")))
                flushCandidates(peer)
                val answer = createDescription(peer.connection, offer = false)
                setLocal(peer.connection, answer)
                withContext(Dispatchers.IO) { Api.callSignal(code, token, sender.id, "answer", sdpJson(peer.connection.localDescription), activeDirectCallId) }
            }
            "answer" -> {
                if (peer.connection.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
                    setRemote(peer.connection, session(signal.getJSONObject("data")))
                    flushCandidates(peer)
                }
            }
            "candidate" -> {
                val data = signal.getJSONObject("data")
                val candidate = IceCandidate(data.optString("sdpMid"), data.optInt("sdpMLineIndex"), data.getString("candidate"))
                if (peer.connection.remoteDescription != null) peer.connection.addIceCandidate(candidate) else peer.pending.add(candidate)
            }
        }
    }

    private suspend fun flushCandidates(peer: Peer) {
        peer.pending.toList().forEach { peer.connection.addIceCandidate(it) }
        peer.pending.clear()
    }

    private suspend fun createDescription(connection: PeerConnection, offer: Boolean): SessionDescription =
        suspendCancellableCoroutine { continuation ->
            val observer = object : SdpObserver {
                override fun onCreateSuccess(description: SessionDescription?) {
                    if (description == null) continuation.resumeWithException(IllegalStateException("Leere WebRTC-Beschreibung"))
                    else continuation.resume(description)
                }
                override fun onSetSuccess() = Unit
                override fun onCreateFailure(error: String?) { continuation.resumeWithException(IllegalStateException(error ?: "WebRTC-Angebot fehlgeschlagen")) }
                override fun onSetFailure(error: String?) = Unit
            }
            if (offer) connection.createOffer(observer, MediaConstraints()) else connection.createAnswer(observer, MediaConstraints())
        }

    private suspend fun setLocal(connection: PeerConnection, description: SessionDescription) = setDescription(connection, description, true)
    private suspend fun setRemote(connection: PeerConnection, description: SessionDescription) = setDescription(connection, description, false)
    private suspend fun setDescription(connection: PeerConnection, description: SessionDescription, local: Boolean) =
        suspendCancellableCoroutine<Unit> { continuation ->
            val observer = object : SdpObserver {
                override fun onCreateSuccess(value: SessionDescription?) = Unit
                override fun onSetSuccess() { continuation.resume(Unit) }
                override fun onCreateFailure(error: String?) = Unit
                override fun onSetFailure(error: String?) { continuation.resumeWithException(IllegalStateException(error ?: "WebRTC-Beschreibung fehlgeschlagen")) }
            }
            if (local) connection.setLocalDescription(observer, description) else connection.setRemoteDescription(observer, description)
        }

    private fun session(json: JSONObject) = SessionDescription(
        SessionDescription.Type.fromCanonicalForm(json.getString("type")),
        json.getString("sdp"),
    )
    private fun sdpJson(description: SessionDescription?) = JSONObject()
        .put("type", description?.type?.canonicalForm() ?: error("Lokale SDP-Beschreibung fehlt"))
        .put("sdp", description.description)

    fun refreshSpeaking() {
        peers.forEach { (id, peer) ->
            peer.connection.getStats { report ->
                val active = report.statsMap.values.any { stat ->
                    stat.type == "inbound-rtp" && stat.members["kind"] == "audio" &&
                        ((stat.members["audioLevel"] as? Number)?.toDouble() ?: 0.0) > 0.025
                }
                speaking.value = if (active) speaking.value + id else speaking.value - id
            }
        }
    }

    fun matches(otherCode: String, otherToken: String, otherAdmin: Boolean) =
        code == otherCode && token == otherToken && admin == otherAdmin

    suspend fun setMuted(value: Boolean) {
        if (admin || !joined || muted == value) return
        localAudio?.setEnabled(!value)
        try {
            withContext(Dispatchers.IO) { Api.callMute(code, token, value, activeDirectCallId) }
            muted = value
            refreshParticipants()
        } catch (e: Exception) {
            localAudio?.setEnabled(!muted)
            throw e
        }
    }

    private suspend fun refreshParticipants() {
        val result = withContext(Dispatchers.IO) { Api.callPoll(code, token, activeDirectCallId) }
        val members = result.getJSONArray("participants")
        participants.value = List(members.length()) { i ->
            val item = members.getJSONObject(i)
            CallParticipant(
                item.getString("id"), item.optString("name"),
                item.optLong("avatar").takeIf { item.has("avatar") && !item.isNull("avatar") },
                item.optString("role"), item.optBoolean("muted", false),
            )
        }
    }

    suspend fun refreshDirectCalls() {
        val result = withContext(Dispatchers.IO) { Api.directCalls(code, token) }
        val calls = result.optJSONArray("calls") ?: org.json.JSONArray()
        directCalls.value = List(calls.length()) { index ->
            val item = calls.getJSONObject(index)
            DirectHunterCall(
                item.getString("id"), item.optString("status"), item.optString("fromId"), item.optString("fromName"),
                item.optString("toId"), item.optString("toName"), item.optBoolean("incoming"),
            )
        }
    }

    suspend fun startDirectCall(targetId: String) {
        withContext(Dispatchers.IO) { Api.startDirectCall(code, token, targetId) }
        refreshDirectCalls()
    }

    suspend fun respondDirectCall(id: String, action: String) {
        withContext(Dispatchers.IO) { Api.directCallAction(code, token, id, action) }
        refreshDirectCalls()
    }

    suspend fun leave() {
        val wasJoined = joined
        joined = false
        pollJob?.cancel(); pollJob = null
        peers.keys.toList().forEach(::closePeer)
        runCatching { if (wasJoined) withContext(Dispatchers.IO) { Api.callLeave(code, token, activeDirectCallId) } }
        activeDirectCallId = null
        participants.value = emptyList()
        speaking.value = emptySet()
        muted = false
        localAudio?.dispose(); localAudio = null
        audioSource?.dispose(); audioSource = null
        factory?.dispose(); factory = null
        audioDevice?.release(); audioDevice = null
        oldAudioMode?.let { audioManager.mode = it }; oldAudioMode = null
        oldSpeakerphone?.let { audioManager.isSpeakerphoneOn = it }; oldSpeakerphone = null
        signalScope.cancel()
    }

    private fun closePeer(id: String) {
        peers.remove(id)?.connection?.let { it.close(); it.dispose() }
        speaking.value = speaking.value - id
    }
}
