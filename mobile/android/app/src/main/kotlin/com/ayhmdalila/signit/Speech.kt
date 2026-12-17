package com.ayhmdalila.signit

import android.content.Context
import android.media.AudioFormat
import android.os.ParcelFileDescriptor
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import us.zoom.sdk.*
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.Locale

class Speech(context: Context, private val notify: (String) -> Unit) :
    UtteranceProgressListener(), IZoomSDKVirtualAudioMicEvent {
    @Volatile private var output: IZoomSDKAudioRawDataSender? = null
    @Volatile var sending = false
        private set
    @Volatile private var active: String? = null
    private var rate = 0
    private val samples = ByteArrayOutputStream()
    private val executor = Executors.newSingleThreadExecutor()
    @Volatile private var ready = false
    private val tts = TextToSpeech(context.applicationContext) { ready = it == TextToSpeech.SUCCESS }
    init { tts.setOnUtteranceProgressListener(this) }

    fun speak(text: String) {
        check(android.os.Build.VERSION.SDK_INT >= 30) { "Speech needs Android 11 or later." }
        check(ready && sending && active == null) { "Speech unavailable or busy." }
        val voice = tts.voices?.firstOrNull { it.locale.language == Locale.ENGLISH.language && !it.isNetworkConnectionRequired }
        check(voice != null && tts.setVoice(voice) == TextToSpeech.SUCCESS) { "Install an offline English voice." }
        val id = java.util.UUID.randomUUID().toString()
        active = id
        // Receive PCM in memory. The synthesizer's file output is discarded.
        val result = ParcelFileDescriptor.open(File("/dev/null"), ParcelFileDescriptor.MODE_WRITE_ONLY).use {
            tts.synthesizeToFile(text, android.os.Bundle(), it, id)
        }
        if (result != TextToSpeech.SUCCESS) onError(id)
    }

    override fun onStart(id: String) = Unit
    @Synchronized override fun onBeginSynthesis(id: String, sampleRate: Int, format: Int, channels: Int) {
        if(id != active) return
        samples.reset()
        rate = if(format == AudioFormat.ENCODING_PCM_16BIT && channels == 1) sampleRate else 0
    }
    @Synchronized override fun onAudioAvailable(id: String, data: ByteArray) {
        if(id == active && samples.size() < 4_000_000) samples.write(data)
    }
    @Synchronized override fun onDone(id: String) {
        if(id != active) return
        val bytes = samples.toByteArray()
        samples.reset()
        val hz = rate
        if(hz <= 0 || bytes.isEmpty()) return onError(id)
        executor.execute {
            // Mono PCM16, paced in 10 ms chunks at 32 kHz.
            val buffer = ByteBuffer.allocateDirect(640)
            val count = bytes.size.toLong() * 16000 / hz
            for(base in 0L until count step 320L) {
                if(!sending || active != id) return@execute
                buffer.clear()
                for(i in 0 until 320) {
                    val offset = ((base+i)*hz/32000).toInt()*2
                    if(offset+1 < bytes.size) buffer.put(bytes,offset,2) else buffer.putShort(0)
                }
                buffer.flip()
                val code = output?.send(buffer,640,32000)
                if(code != MobileRTCRawDataError.MobileRTCRawData_Success) {
                    active = null
                    notify("Zoom speech failed ($code)")
                    return@execute
                }
                Thread.sleep(10)
            }
            if(active == id) { active = null; notify("Speech submitted to Zoom") }
        }
    }
    @Deprecated("Android TTS callback")
    override fun onError(id: String) {
        if(id == active) { active = null; notify("Speech synthesis failed") }
    }
    fun cancel() { active = null; tts.stop() }
    fun close() { cancel(); tts.shutdown(); executor.shutdown() }
    override fun onMicInitialize(sender: IZoomSDKAudioRawDataSender) { output = sender }
    override fun onMicStartSend() { sending = true }
    override fun onMicStopSend() { sending = false; cancel() }
    override fun onMicUninitialized() { onMicStopSend(); output = null }
}
