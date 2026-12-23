package com.ayhmdalila.signit

import android.content.Context
import android.os.Handler
import android.os.Looper
import livekit.org.webrtc.*
import livekit.org.webrtc.PeerConnection.*
import livekit.org.webrtc.RtpTransceiver.RtpTransceiverDirection
import livekit.org.webrtc.RtpTransceiver.RtpTransceiverInit
import org.json.JSONObject
import java.net.URL
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

class IrisSession(private val context: Context, private val emit: (Map<String,Any>)->Unit) {
    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var current: Call? = null
    private val factory by lazy {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
            .setEnableInternalTracer(false).createInitializationOptions())
        PeerConnectionFactory.builder().setVideoEncoderFactory(SoftwareVideoEncoderFactory())
            .setVideoDecoderFactory(SoftwareVideoDecoderFactory()).createPeerConnectionFactory()
    }

    fun start(turn: Int, token: String, ice: List<Map<String,Any?>>) {
        stop()
        val call = Call(turn,token)
        current = call
        worker.execute { runCatching { call.connect(ice) }.onFailure { call.fail("Could not start WebRTC") } }
        ui.postDelayed({ if(current === call && !call.open) call.fail("IRIS connection timed out") },35000)
    }

    fun stop() {
        val old = current ?: return
        current = null
        worker.execute { old.close() }
    }

    fun shutdown() { stop(); worker.shutdown() }
    fun wantsFrame(time:Long) = current?.due(time) == true
    fun frame(bytes: ByteBuffer,w: Int,h: Int,rotation: Int,time: Long) {
        current?.frame(bytes,w,h,rotation,time)
    }

    private inner class Call(val turn:Int, val token:String) : Observer, DataChannel.Observer {
        var pc: PeerConnection? = null
        var channel: DataChannel? = null
        var source: VideoSource? = null
        var track: VideoTrack? = null
        var sent = false
        @Volatile var admitted = false
        @Volatile var open = false
        @Volatile private var next = 0L
        fun due(time:Long) = admitted && time >= next

        fun event(type:String, text:String="", id:String="", seconds:Double=0.0) {
            ui.post { if(current === this) emit(mapOf("turn" to turn,"type" to type,"text" to text,"id" to id,"seconds" to seconds)) }
        }

        fun fail(reason:String) {
            ui.post { if(current === this) {
                stop()
                emit(mapOf("turn" to turn,"type" to "error","text" to reason))
            }}
        }

        fun connect(ice:List<Map<String,Any?>>) {
            if(current !== this) return
            val servers = ice.map { server ->
                val urls = when(val urls = server["urls"]) {
                    is List<*> -> urls.filterIsInstance<String>()
                    is String -> listOf(urls)
                    else -> emptyList()
                }
                IceServer.builder(urls).setUsername(server["username"] as? String ?: "")
                    .setPassword(server["credential"] as? String ?: "").createIceServer()
            }
            val connection = checkNotNull(factory.createPeerConnection(RTCConfiguration(servers).apply {
                sdpSemantics = SdpSemantics.UNIFIED_PLAN
            },this))
            pc = connection
            connection.setAudioRecording(false)
            connection.setAudioPlayout(false)
            // Sign-Speak requires an audio section before video, even with no microphone track.
            connection.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO,RtpTransceiverInit(RtpTransceiverDirection.RECV_ONLY))
            val camera = factory.createVideoSource(false)
            source = camera
            camera.capturerObserver.onCapturerStarted(true)
            val video = factory.createVideoTrack("signit-camera",camera)
            track = video
            connection.addTransceiver(video,RtpTransceiverInit(RtpTransceiverDirection.SEND_ONLY))
            channel = connection.createDataChannel("sign-speak-events", DataChannel.Init()).also { it.registerObserver(this) }
            connection.createOffer(object: Sdp() {
                override fun onCreateSuccess(sdp:SessionDescription) {
                    if(current === this@Call) connection.setLocalDescription(Sdp(),sdp)
                }
            },MediaConstraints())
        }

        private open inner class Sdp : SdpObserver {
            override fun onCreateSuccess(sdp:SessionDescription) = Unit
            override fun onSetSuccess() = Unit
            override fun onSetFailure(error:String) = fail("IRIS session negotiation failed")
            override fun onCreateFailure(error:String) = fail("Could not create IRIS offer")
        }

        override fun onIceGatheringChange(state: IceGatheringState) {
            if(state != IceGatheringState.COMPLETE || current !== this || sent) return
            sent = true
            worker.execute {
                if(current !== this) return@execute
                val connection = pc ?: return@execute
                runCatching {
                    val http = URL("https://api.sign-speak.com/v1/realtime/calls").openConnection() as HttpsURLConnection
                    try {
                        http.requestMethod = "POST"
                        http.instanceFollowRedirects = false
                        http.connectTimeout = 8000
                        http.readTimeout = 12000
                        http.doOutput = true
                        http.setRequestProperty("Authorization","Bearer $token")
                        http.setRequestProperty("Content-Type","application/sdp")
                        http.outputStream.use { it.write(connection.localDescription.description.toByteArray()) }
                        if(http.responseCode !in 200..299) {
                            fail("IRIS call rejected (${http.responseCode})")
                            return@execute
                        }
                        val answer = http.inputStream.bufferedReader().use { it.readText() }
                        if(current === this) connection.setRemoteDescription(Sdp(),SessionDescription(SessionDescription.Type.ANSWER,answer))
                    } finally { http.disconnect() }
                }.onFailure { fail("IRIS signaling failed. Check your internet connection.") }
            }
        }

        @Synchronized fun frame(bytes:ByteBuffer,w:Int,h:Int,rotation:Int,time:Long) {
            if(current !== this || !due(time)) return
            val period = 1_000_000_000L / 15
            next = (if(next==0L || time-next>=period) time else next) + period
            val rotated = rotation == 90 || rotation == 270
            val data = JavaI420Buffer.allocate(if(rotated) h else w,if(rotated) w else h)
            fun plane(offset:Int) = bytes.duplicate().apply { position(offset) }.slice()

            try {
                YuvHelper.I420Rotate(plane(0),w,plane(w*h),w/2,plane(w*h*5/4),w/2,
                    data.dataY,data.strideY,data.dataU,data.strideU,data.dataV,data.strideV,w,h,rotation)
                val width=data.width
                val height=data.height
                val scale=minOf(1.0,640.0/maxOf(width,height),480.0/minOf(width,height))
                if(scale==1.0) {
                    source?.capturerObserver?.onFrameCaptured(VideoFrame(data,0,time))
                } else {
                    fun even(value:Int) = ((value*scale/2+0.5).toInt()*2).coerceAtLeast(2)
                    val scaled=data.cropAndScale(0,0,width,height,even(width),even(height))
                    try { source?.capturerObserver?.onFrameCaptured(VideoFrame(scaled,0,time)) }
                    finally { scaled.release() }
                }
            } finally { data.release() }
        }

        override fun onMessage(buffer: DataChannel.Buffer) {
            if(current !== this || buffer.binary || buffer.data.remaining()>262144) return
            val bytes = ByteArray(buffer.data.remaining())
            buffer.data.get(bytes)
            val obj = runCatching { JSONObject(String(bytes,Charsets.UTF_8)) }.getOrNull() ?: return
            val id = obj.optString("item_id")
            when(val type=obj.optString("type")) {
                "session.waiting" -> if(!admitted) event("waiting",obj.optInt("queue_position",0).toString())
                "session.admitted" -> { admitted=true; event("ready") }
                "sign_activity_detection.activity" -> event(if(obj.optString("state")=="signing") "signing" else "idle")
                "slr.started","slr.stopped" -> event(type,id=id)
                "slr.transcript.delta","slr.transcript.done" -> event(type,obj.optString("text"),id)
                "usage.update" -> event("usage",seconds=obj.optJSONObject("usage")?.optDouble("input_seconds",0.0) ?: 0.0)
                "session.ended" -> fail("IRIS session ended")
                "error" -> {
                    val code=obj.optJSONObject("error")?.optString("code").orEmpty()
                    fail("IRIS error: "+if(code.matches(Regex("[a-z_]{1,60}"))) code else "session failed")
                }
            }
        }
        override fun onStateChange() {
            if(current !== this) return
            when(channel?.state()) {
                DataChannel.State.OPEN -> {open=true;if(!admitted) event("opened")}
                DataChannel.State.CLOSED -> fail("IRIS disconnected")
                else -> Unit
            }
        }
        override fun onIceConnectionChange(state:IceConnectionState) {
            if(state == IceConnectionState.FAILED || state == IceConnectionState.DISCONNECTED) fail("IRIS disconnected")
        }
        override fun onSignalingChange(state:SignalingState) = Unit
        override fun onIceConnectionReceivingChange(value:Boolean) = Unit
        override fun onIceCandidate(candidate:IceCandidate) = Unit
        override fun onIceCandidatesRemoved(candidates:Array<out IceCandidate>) = Unit
        override fun onAddStream(stream:MediaStream) = Unit
        override fun onRemoveStream(stream:MediaStream) = Unit
        override fun onDataChannel(channel:DataChannel) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onBufferedAmountChange(previousAmount:Long) = Unit
        @Synchronized fun close() {
            admitted=false
            channel?.unregisterObserver()
            channel?.dispose()
            pc?.dispose()
            track?.dispose()
            source?.capturerObserver?.onCapturerStopped()
            source?.dispose()
        }
    }
}
