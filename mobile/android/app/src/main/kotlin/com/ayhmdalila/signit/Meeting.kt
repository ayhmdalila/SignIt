package com.ayhmdalila.signit

import android.app.Activity
import android.os.Handler
import android.os.Looper
import us.zoom.sdk.*
import us.zoom.sdk.InMeetingChatController.MobileRTCMeetingChatPrivilege.*
import us.zoom.sdk.MobileRTCSDKError.SDKERR_SUCCESS

class Meeting(private val activity: Activity, val notify: (String) -> Unit) :
    ZoomSDKInitializeListener, MeetingServiceListener {
    // Zoom may hold its native lock during callbacks. Always enqueue SDK re-entry.
    private val main = Handler(Looper.getMainLooper())
    private val sdk get() = ZoomSDK.getInstance()
    private var pending: JoinMeetingParams? = null
    val speech = Speech(activity, notify)
    val video = Video()
    private val audioSource by lazy { ZoomSDKAudioRawDataHelper() }
    private var audioReady = false
    private var audioError = ""
    private var audioAttempts = 0
    private var lastAudioAttempt = 0L
    private var videoReady = false
    private var registered = false
    private var requestedNumber: Long? = null
    private var mediaStarted = false
    private val activeStates = setOf(MeetingStatus.MEETING_STATUS_INMEETING,
        MeetingStatus.MEETING_STATUS_CONNECTING, MeetingStatus.MEETING_STATUS_RECONNECTING,
        MeetingStatus.MEETING_STATUS_IN_WAITING_ROOM, MeetingStatus.MEETING_STATUS_WAITINGFORHOST)
    private fun sameSession(): Boolean {
        if (!sdk.isInitialized || requestedNumber == null) return false
        val ms = sdk.meetingService
        return ms.meetingStatus in activeStates && ms.currentRtcMeetingNumber == requestedNumber
    }
    private fun listen() {
        if (registered) return
        registered = true
        sdk.meetingService.addListener(this)
    }
    private val service get() = sdk.inMeetingService
    private val audio get() = service.inMeetingAudioController
    private val chat get() = service.inMeetingChatController
    private val connected get() = registered && sdk.meetingService.meetingStatus == MeetingStatus.MEETING_STATUS_INMEETING

    fun join(jwt: String, id: String, pass: String, name: String) {
        check(!registered && pending == null) { "Leave the current session first." }
        requestedNumber = id.toLong()
        pending = JoinMeetingParams().apply {
            meetingNo = id
            displayName = name
            password = pass
        }
        if (sdk.isInitialized) begin()
        else sdk.initialize(activity.applicationContext, this, ZoomSDKInitParams().apply {
            jwtToken = jwt
            domain = "zoom.us"
            enableLog = false
            enableGenerateDump = false
        })
    }

    override fun onZoomSDKInitializeResult(error: Int, detail: Int) {
        main.post {
            if (pending == null || activity.isFinishing || activity.isDestroyed) return@post
            if (error == 0) begin() else {
                pending = null
                notify("Zoom initialization failed ($error / $detail)")
            }
        }
    }

    override fun onZoomAuthIdentityExpired() { notify("Zoom authorization expired. Leave and rejoin.") }

    private fun begin() {
        val params = pending ?: return
        pending = null
        if (sameSession()) {
            listen()
            onMeetingStatusChanged(sdk.meetingService.meetingStatus, 0, 0)
            return
        }
        sdk.meetingSettingsHelper.apply {
            setCustomizedMeetingUIEnabled(true)
            setMuteMyMicrophoneWhenJoinMeeting(true)
            setAutoConnectVoIPWhenJoinMeeting(false)
            setTurnOffMyVideoWhenJoinMeeting(true)
        }
        listen()
        val code = sdk.meetingService.joinMeetingWithParams(activity,params,JoinMeetingOptions())
        if (code == MeetingError.MEETING_ERROR_INVALID_STATUS && sameSession()) {
            onMeetingStatusChanged(sdk.meetingService.meetingStatus, 0, 0)
        } else if (code != 0) {
            detach()
            notify("Zoom join failed ($code)")
        }
    }

    override fun onMeetingParameterNotification(parameter: MeetingParameter?) = Unit
    override fun onMeetingStatusChanged(status: MeetingStatus, error: Int, detail: Int) {
        main.post {
            if (!registered || activity.isFinishing || activity.isDestroyed) return@post
            val current = sdk.meetingService.meetingStatus
            if (current in activeStates && current != status) return@post
            if (status == MeetingStatus.MEETING_STATUS_INMEETING) {
                if (mediaStarted) return@post
                mediaStarted = true
                val cam = sdk.videoSourceHelper.setExternalVideoSource(video, ExternalSourceDataFormat.ExternalSourceDataFormat_I420_LIMITED)
                videoReady = cam == SDKERR_SUCCESS
                if (!audio.isAudioConnected) audio.connectAudioWithVoIP()
                prepareAudio()
                notify(listOfNotNull("Connected",
                    if (!videoReady) "Video: $cam" else null).joinToString(" · "))
            } else {
                mediaStarted = false
                speech.cancel()
                video.enabled = false
                if (status in listOf(MeetingStatus.MEETING_STATUS_IDLE,MeetingStatus.MEETING_STATUS_FAILED,MeetingStatus.MEETING_STATUS_ENDED)) detach()
                notify(status.name.removePrefix("MEETING_STATUS_").replace('_',' ') + if(error!=0) " ($error / $detail)" else "")
            }
        }
    }

    private fun publicChat() = !chat.isChatDisabled && chat.meetingAttendeeChatPrivilege in
        listOf(Everyone_Publicly, Everyone_Publicly_And_Privately)

    private fun others(): List<Long> = if (!connected) emptyList() else
        service.inMeetingUserList.orEmpty().filter { it != service.myUserID }

    private fun cameras() = others().mapNotNull { id ->
        val user=service.getUserInfoById(id) ?: return@mapNotNull null
        if(user.videoStatus?.isSending==true) mapOf("id" to id,"name" to user.userName.orEmpty().ifBlank { "Participant" })
        else null
    }

    private fun participants() = others().mapNotNull { id ->
        val user = service.getUserInfoById(id) ?: return@mapNotNull null
        mapOf("id" to id, "name" to user.userName.orEmpty().ifBlank { "Participant" },
            "video" to (user.videoStatus?.isSending == true))
    }

    // Register the virtual microphone only after Zoom has connected meeting audio.
    // Retry transient initialization failures, without repeatedly replacing a working source.
    fun prepareAudio() {
        check(connected) { "Join Zoom first." }
        if (audioReady) return
        if (!audio.isAudioConnected) {
            val code = audio.connectAudioWithVoIP()
            if (code != SDKERR_SUCCESS) audioError = "Zoom audio connection failed ($code)."
            return
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastAudioAttempt < 1000 || audioAttempts >= 4) return
        lastAudioAttempt = now
        audioAttempts++
        val code = audioSource.setExternalAudioSource(speech)
        audioReady = code == MobileRTCRawDataError.MobileRTCRawData_Success
        audioError = if (audioReady) "" else "Zoom external audio registration failed ($code)."
    }

    fun retryAudio() {
        if (!audioReady) { audioAttempts = 0; lastAudioAttempt = 0 }
        prepareAudio()
    }

    private fun messages(): List<Map<String,String>> {
        val me=service.myUserID
        return chat.allChatMessageID.orEmpty().takeLast(40).mapNotNull { id ->
            val msg=chat.getChatMessageById(id) ?: return@mapNotNull null
            val mine=msg.senderUserId==me
            val audience=when {
                msg.isChatToAll -> "Everyone"
                msg.chatMessageType==ZoomSDKChatMessageType.ZoomSDKChatMessageType_To_Individual && msg.receiverUserId==me -> "Private to you"
                else -> return@mapNotNull null
            }
            val text=msg.content?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            mapOf("sender" to (if(mine) "You" else msg.senderDisplayName.orEmpty().ifBlank { "Participant" }),
                "audience" to audience,"text" to text)
        }.asReversed()
    }

    fun listenAudio(on:Boolean) {
        check(connected) { "Join Zoom first." }
        val result=if(!audio.isAudioConnected && on) audio.connectAudioWithVoIP()
            else audio.stopIncomingAudio(!on)
        check(result==SDKERR_SUCCESS) { "Zoom listening unavailable ($result)" }
    }

    fun speaker(on:Boolean) {
        check(connected && audio.isAudioConnected && audio.canSwitchAudioOutput()) { "Use the device audio controls." }
        val result=audio.setLoudSpeakerStatus(on)
        check(result==SDKERR_SUCCESS) { "Zoom output unavailable ($result)" }
    }

    fun state(): Map<String,Any> {
        if (!registered && pending == null && sameSession()) listen()
        if (connected && !mediaStarted) onMeetingStatusChanged(MeetingStatus.MEETING_STATUS_INMEETING, 0, 0)
        if (!connected) {
            val status = if (registered) sdk.meetingService.meetingStatus else null
            return mapOf("connected" to false, "joining" to (registered || pending != null),
                "waitingRoom" to (status == MeetingStatus.MEETING_STATUS_IN_WAITING_ROOM),
                "waitingHost" to (status == MeetingStatus.MEETING_STATUS_WAITINGFORHOST),
                "reconnecting" to (status == MeetingStatus.MEETING_STATUS_RECONNECTING))
        }
        if (!audioReady && mediaStarted) prepareAudio()
        val history=runCatching { messages() }.getOrNull()
        return mapOf("messages" to history.orEmpty(),"chatReadError" to (history==null),
            "listening" to (audio.isAudioConnected && !audio.isIncomingAudioStopped),
            "switchOutput" to (audio.isAudioConnected && audio.canSwitchAudioOutput()),
            "speaker" to (audio.isAudioConnected && audio.loudSpeakerStatus),
            "connected" to true, "others" to others().size, "participants" to participants(), "cameras" to cameras(), "chat" to publicChat(), "audio" to audioReady, "audioError" to audioError, "voip" to audio.isAudioConnected, "muted" to audio.isMyAudioMuted,
            "mic" to (audioReady && !audio.isMyAudioMuted && speech.sending),
            "cameraRequested" to video.enabled, "sendingVideo" to video.sending,
            "camera" to (video.enabled && !service.inMeetingVideoController.isMyVideoMuted),
            "video" to videoReady)
    }

    fun send(text:String) {
        check(connected && publicChat()) { "Chat to everyone unavailable." }
        val message = ChatMessageBuilder().setMessageType(ZoomSDKChatMessageType.ZoomSDKChatMessageType_To_All)
            .setContent(text).build()
        val code = chat.sendChatMsgTo(message)
        check(code == SDKERR_SUCCESS) { "Zoom chat failed ($code)" }
    }
    fun speak(text:String) {
        check(connected && audioReady && !audio.isMyAudioMuted && speech.sending) { "Speech muted or unavailable." }
        speech.speak(text)
    }
    fun mic(on:Boolean) {
        if (on && connected && !audioReady) retryAudio()
        check(connected && audioReady) { "External microphone unavailable." }
        if(!on) speech.cancel()
        if (on && !audio.isAudioConnected) {
            val result = audio.connectAudioWithVoIP()
            check(result == SDKERR_SUCCESS) { "Zoom audio connection failed ($result)" }
            return
        }
        check(!on || audio.canUnmuteMyAudio()) { "Host has disabled unmuting." }
        val code = audio.muteMyAudio(!on)
        check(code == SDKERR_SUCCESS) { "Audio control failed ($code)" }
    }
    fun camera(on:Boolean) {
        video.enabled = false
        check(connected && videoReady) { "External camera unavailable." }
        val code = service.inMeetingVideoController.muteMyVideo(!on)
        check(code == SDKERR_SUCCESS) { "Camera control failed ($code)" }
        video.enabled = on
    }
    private fun detach() {
        if (audioReady) runCatching { audioSource.setExternalAudioSource(null) }
        registered = false
        mediaStarted = false
        audioReady = false
        audioError = ""
        audioAttempts = 0
        lastAudioAttempt = 0
        videoReady = false
        video.enabled = false
        speech.cancel()
        sdk.meetingService.removeListener(this)
    }
    fun leave() {
        pending = null
        val shouldLeave = registered || sameSession()
        requestedNumber = null
        if(shouldLeave) {
            sdk.meetingService.leaveCurrentMeeting(false)
            detach()
        }
    }
}
