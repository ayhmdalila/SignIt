package com.ayhmdalila.signit

import android.content.Context
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import io.flutter.plugin.platform.PlatformView
import us.zoom.sdk.MobileRTCVideoUnitRenderInfo
import us.zoom.sdk.MobileRTCVideoView

class People(context: Context, private val owner: LifecycleOwner, private val meeting: Meeting) :
    PlatformView, DefaultLifecycleObserver {
    private val view = MobileRTCVideoView(context)
    private var ids = emptyList<Long>()
    private var active = false
    private val refresh = object : Runnable {
        override fun run() {
            if (!active) return
            val manager = view.videoViewManager
            val next = meeting.remoteIds()
            if (manager != null && next != ids && view.width > 0) {
                manager.removeAllVideoUnits()
                val cols = if (next.size <= 1) 1 else 2
                val rows = (next.size + cols - 1) / cols
                var complete = true
                next.forEachIndexed { index, id ->
                    val tile = MobileRTCVideoUnitRenderInfo(index % cols * (100 / cols),
                        index / cols * (100 / rows),100 / cols,100 / rows).apply {
                        is_username_visible = true
                        is_show_audio_off = true
                        is_border_visible = false
                    }
                    if (!manager.addAttendeeVideoUnit(id, tile)) complete = false
                }
                ids = if (complete) next else emptyList()
            }
            view.postDelayed(this, 1000)
        }
    }
    init { owner.lifecycle.addObserver(this) }
    override fun onResume(owner: LifecycleOwner) {
        view.onResume()
        active = true
        view.post(refresh)
    }
    override fun onPause(owner: LifecycleOwner) {
        active = false
        view.removeCallbacks(refresh)
        view.videoViewManager?.removeAllVideoUnits()
        ids = emptyList()
        view.onPause()
    }
    override fun getView() = view
    override fun dispose() {
        owner.lifecycle.removeObserver(this)
        if (active) onPause(owner)
    }
}
