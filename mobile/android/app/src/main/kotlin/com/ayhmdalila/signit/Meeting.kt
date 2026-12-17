package com.ayhmdalila.signit

import android.app.Activity
import us.zoom.sdk.*
import us.zoom.sdk.InMeetingChatController.MobileRTCMeetingChatPrivilege.*
import us.zoom.sdk.MobileRTCSDKError.SDKERR_SUCCESS

class Meeting(private val activity: Activity, val notify: (String) -> Unit) :
    ZoomSDKInitializeListener, MeetingServiceListener {
    private val sdk get() = ZoomSDK.getInstance()
    private var pending: JoinMeetingParams? = null
    val speech = Speech(activity, notify)
    val video = Video()
    private val audioSource by lazy { ZoomSDKAudioRawDataHelper() }
    private var audioReady = false
    private var videoReady = false
    private var registered = false
    private val service get() = sdk.inMeetingService
    private val audio get() = service.inMeetingAudioController
    private val chat get() = service.inMeetingChatController
    private val connected get() = registered && sdk.meetingService.meetingStatus == MeetingStatus.MEETING_STATUS_INMEETING

    fun join(jwt: String, id: String, pass: String, name: String) {
        check(!registered && pending == null) { "Leave the current session first." }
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
        activity.runOnUiThread {
            if (pending == null) return@runOnUiThread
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
        sdk.meetingSettingsHelper.apply {
            setCustomizedMeetingUIEnabled(true)
            setMuteMyMicrophoneWhenJoinMeeting(true)
            setAutoConnectVoIPWhenJoinMeeting(false)
            setTurnOffMyVideoWhenJoinMeeting(true)
        }
        sdk.meetingService.addListener(this)
        registered = true
        val code = sdk.meetingService.joinMeetingWithParams(activity,params,JoinMeetingOptions())
        if (code != 0) {
            detach()
            notify("Zoom join failed ($code)")
        }
    }

    override fun onMeetingParameterNotification(parameter: MeetingParameter?) = Unit
    override fun onMeetingStatusChanged(status: MeetingStatus, error: Int, detail: Int) {
        activity.runOnUiThread {
            if (!registered) return@runOnUiThread
            if (status == MeetingStatus.MEETING_STATUS_INMEETING) {
                val mic = audioSource.setExternalAudioSource(speech)
                audioReady = mic == MobileRTCRawDataError.MobileRTCRawData_Success
                val cam = sdk.videoSourceHelper.setExternalVideoSource(video, ExternalSourceDataFormat.ExternalSourceDataFormat_I420_LIMITED)
                videoReady = cam == SDKERR_SUCCESS
                if (audioReady && !audio.isAudioConnected) audio.connectAudioWithVoIP()
                notify(listOfNotNull("Connected", if (!audioReady) "Audio: $mic" else null,
                    if (!videoReady) "Video: $cam" else null).joinToString(" · "))
            } else {
                speech.cancel()
                video.enabled = false
                if (status in listOf(MeetingStatus.MEETING_STATUS_IDLE,MeetingStatus.MEETING_STATUS_FAILED,MeetingStatus.MEETING_STATUS_ENDED)) detach()
                notify(status.name.removePrefix("MEETING_STATUS_").replace('_',' ') + if(error!=0) " ($error / $detail)" else "")
            }
        }
    }

    private fun publicChat() = !chat.isChatDisabled && chat.meetingAttendeeChatPrivilege in
        listOf(Everyone_Publicly, Everyone_Publicly_And_Privately)

    fun state(): Map<String,Boolean> {
        if (!connected) return mapOf("connected" to false, "joining" to (registered || pending!=null))
        return mapOf("connected" to true, "chat" to publicChat(), "audio" to audioReady,
            "mic" to (audioReady && !audio.isMyAudioMuted && speech.sending),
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
        check(connected && audioReady) { "External microphone unavailable." }
        if(!on) speech.cancel()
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
        registered = false
        video.enabled = false
        speech.cancel()
        sdk.meetingService.removeListener(this)
    }
    fun leave() {
        pending = null
        if(registered) {
            sdk.meetingService.leaveCurrentMeeting(false)
            detach()
        }
    }
}
