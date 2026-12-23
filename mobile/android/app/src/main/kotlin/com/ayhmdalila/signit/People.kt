package com.ayhmdalila.signit

import android.content.Context
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import io.flutter.plugin.platform.PlatformView
import io.flutter.plugin.common.MethodChannel
import us.zoom.sdk.MobileRTCVideoUnitRenderInfo
import us.zoom.sdk.MobileRTCVideoView

class People(context: Context, private val owner: LifecycleOwner, private val channel: MethodChannel) :
    PlatformView, DefaultLifecycleObserver {
    private val view = MobileRTCVideoView(context)
    private var compact=false
    private var selected = emptyList<Long>()
    private val attached = mutableSetOf<Long>()
    private var active = false
    private val refresh = object : Runnable {
        override fun run() {
            view.removeCallbacks(this)
            if (!active) return
            val manager = view.videoViewManager
            if (manager == null || view.width == 0) {
                view.postDelayed(this, 150)
                return
            }
            for (id in attached - selected) {
                manager.removeAttendeeVideoUnit(id)
                attached.remove(id)
            }
            val cols = if(compact) selected.size.coerceAtLeast(1) else if (selected.size <= 1) 1 else 2
            val rows = if (compact || selected.size <= 2) 1 else 2
            selected.forEachIndexed { index, id ->
                val tile = MobileRTCVideoUnitRenderInfo(index % cols * (100 / cols),
                    index / cols * (100 / rows),100 / cols,100 / rows).apply {
                    is_username_visible = true
                    is_show_audio_off = true
                    is_border_visible = false
                }
                if (id in attached) manager.updateAttendeeVideoUnit(id,tile)
                else if (manager.addAttendeeVideoUnit(id,tile)) attached.add(id)
            }
            if (attached.size != selected.size) view.postDelayed(this, 1000)
        }
    }
    init {
        channel.setMethodCallHandler { call,result ->
            if (call.method != "show") result.notImplemented()
            else {
                compact=call.argument<Boolean>("compact")==true
                selected = call.argument<List<*>>("ids").orEmpty().filterIsInstance<Number>().map { it.toLong() }.distinct().take(4)
                refresh.run()
                result.success(null)
            }
        }
        owner.lifecycle.addObserver(this)
    }
    override fun onResume(owner: LifecycleOwner) {
        view.onResume()
        active = true
        view.post(refresh)
    }
    override fun onPause(owner: LifecycleOwner) {
        active = false
        view.removeCallbacks(refresh)
        view.videoViewManager?.removeAllVideoUnits()
        attached.clear()
        view.onPause()
    }
    override fun getView() = view
    override fun dispose() {
        channel.setMethodCallHandler(null)
        owner.lifecycle.removeObserver(this)
        if (active) onPause(owner)
    }
}
