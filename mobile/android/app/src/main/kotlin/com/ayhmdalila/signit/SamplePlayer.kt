package com.ayhmdalila.signit

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.platform.PlatformView

class SamplePlayer(context: Context, private val channel: MethodChannel) : PlatformView, TextureView.SurfaceTextureListener {
    private val view = TextureView(context)
    private var player: MediaPlayer? = null
    private var ready = false
    private var play = false
    private var position = 0
    private val tick = object: Runnable {
        override fun run() {
            if (!ready || !play) return
            position = player?.currentPosition ?: 0
            channel.invokeMethod("position",position)
            view.postDelayed(this,200)
        }
    }
    private fun update(){
        view.removeCallbacks(tick)
        if (!ready) return
        if(play){ player?.start(); view.post(tick) } else player?.pause()
    }
    init {
        view.surfaceTextureListener=this
        channel.setMethodCallHandler { call,result ->
            when(call.method){
                "play" -> play=call.arguments==true
                "replay" -> { position=0; if(ready)player?.seekTo(0); play=true }
                else -> return@setMethodCallHandler result.notImplemented()
            }
            update()
            result.success(null)
        }
    }
    override fun onSurfaceTextureAvailable(texture:SurfaceTexture,w:Int,h:Int){
        runCatching {
            val p=MediaPlayer()
            player=p
            val surface=Surface(texture)
            try { p.setSurface(surface) } finally { surface.release() }
            view.context.assets.openFd("flutter_assets/assets/alphabet.mp4").use {
                p.setDataSource(it.fileDescriptor,it.startOffset,it.length)
            }
            p.setOnPreparedListener {
                ready=true
                if(position>0)p.seekTo(position)
                update()
            }
            p.setOnCompletionListener { play=false; view.removeCallbacks(tick); channel.invokeMethod("done",null) }
            p.setOnErrorListener { _,_,_ -> release(); channel.invokeMethod("error",null); true }
            p.prepareAsync()
        }.onFailure { release(); channel.invokeMethod("error",null) }
    }
    private fun release(){
        view.removeCallbacks(tick)
        player?.release()
        player=null
        ready=false
    }
    override fun onSurfaceTextureDestroyed(texture:SurfaceTexture):Boolean {release();return true}
    override fun onSurfaceTextureSizeChanged(texture:SurfaceTexture,w:Int,h:Int) = Unit
    override fun onSurfaceTextureUpdated(texture:SurfaceTexture) = Unit
    override fun getView()=view
    override fun dispose(){ channel.setMethodCallHandler(null); view.surfaceTextureListener=null; release() }
}
