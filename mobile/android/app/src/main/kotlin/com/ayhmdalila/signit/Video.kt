package com.ayhmdalila.signit

import android.content.Context
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.camera.core.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.*
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import io.flutter.plugin.platform.PlatformView
import us.zoom.sdk.*
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.Executors

class Video : ZoomSDKVideoSource {
    @Volatile var iris: IrisSession? = null
    @Volatile var rotationOffset = 0
    @Volatile private var sender: ZoomSDKVideoSender? = null
    @Volatile private var running = false
    @Volatile private var lastSend=0L
    val sending get() = enabled && running && lastSend>0 && android.os.SystemClock.elapsedRealtime()-lastSend<2000
    @Volatile var enabled = false
        set(value){ field=value; if(!value)lastSend=0L }
    override fun onInitialize(s: ZoomSDKVideoSender, caps: MutableList<ZoomSDKVideoCapability>?, selected: ZoomSDKVideoCapability?) { sender=s }
    override fun onPropertyChange(caps: MutableList<ZoomSDKVideoCapability>?, selected: ZoomSDKVideoCapability?) = Unit
    override fun onStartSend() { running=true }
    override fun onStopSend() { running=false }
    override fun onUninitialized() { running=false; sender=null }
    private var buffer = ByteBuffer.allocateDirect(0)
    fun frame(image: ImageProxy) {
        try {
            if((!running || !enabled) && iris?.wantsFrame(image.imageInfo.timestamp)!=true) return
            val size = image.width*image.height*3/2
            if(buffer.capacity()!=size) buffer=ByteBuffer.allocateDirect(size)
            buffer.clear()
            // CameraX YUV_420_888 can have padded rows and interleaved chroma.
            image.planes.forEachIndexed { index, plane ->
                val scale = if(index==0) 1 else 2
                val src = plane.buffer.duplicate()
                val start = src.position()
                for(row in 0 until image.height/scale) {
                    val offset = start + row*plane.rowStride
                    if(plane.pixelStride==1) {
                        src.limit(offset+image.width/scale).position(offset)
                        buffer.put(src)
                    } else {
                        for(col in 0 until image.width/scale) buffer.put(src.get(offset+col*plane.pixelStride))
                    }
                }
            }
            buffer.flip()
            val rotation = (image.imageInfo.rotationDegrees + rotationOffset) % 360
            iris?.frame(buffer,image.width,image.height,rotation,image.imageInfo.timestamp)
            if(enabled && running) sender?.let {
                it.sendVideoFrame(buffer,image.width,image.height,size,rotation)
                lastSend=android.os.SystemClock.elapsedRealtime()
            }
        } finally { image.close() }
    }
}

// Measure the preview in its own orientation before rotating it about its center.
// FIT_CENTER then preserves the camera aspect ratio at every quarter turn.
private class RotatingPreview(context: Context, private val preview: PreviewView) : FrameLayout(context) {
    private var degrees = 0
    init { addView(preview) }
    fun setDegrees(value: Int) {
        degrees = value
        // The front preview is mirrored. Reverse its rotation so it remains
        // the mirror of the unmirrored frames sent to Zoom and IRIS.
        preview.rotation = -value.toFloat()
        requestLayout()
    }
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = View.MeasureSpec.getSize(widthMeasureSpec)
        val h = View.MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w,h)
        val swap = degrees == 90 || degrees == 270
        preview.measure(View.MeasureSpec.makeMeasureSpec(if(swap) h else w,View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(if(swap) w else h,View.MeasureSpec.EXACTLY))
    }
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val x = (right-left-preview.measuredWidth)/2
        val y = (bottom-top-preview.measuredHeight)/2
        preview.layout(x,y,x+preview.measuredWidth,y+preview.measuredHeight)
    }
}

class Capture(context: Context, owner: LifecycleOwner, video: Video, notify: (String)->Unit) : PlatformView {
    private val preview = PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FIT_CENTER }
    private val previewContainer = RotatingPreview(context,preview).apply { setDegrees(video.rotationOffset) }
    private val main = ContextCompat.getMainExecutor(context)
    private val worker = Executors.newSingleThreadExecutor()
    private val provider = ProcessCameraProvider.getInstance(context)
    private val recorder = Recorder.Builder().setQualitySelector(QualitySelector.from(Quality.SD)).build()
    @Suppress("DEPRECATION")
    private val baseRotation = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.rotation
    private val capture = VideoCapture.withOutput(recorder).apply {
        targetRotation = (baseRotation + video.rotationOffset / 90) % 4
    }
    private var recording: Recording? = null
    private var closed = false
    private var ready = false
    private val display = Preview.Builder().build()
    private val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
    init {
        provider.addListener({
            if(!closed) try {
                display.setSurfaceProvider(preview.surfaceProvider)
                analysis.setAnalyzer(worker,video::frame)
                provider.get().bindToLifecycle(owner,CameraSelector.DEFAULT_FRONT_CAMERA,display,analysis,capture)
                ready=true
                notify("Preview ready · camera private")
            } catch (_:Exception) { notify("Camera unavailable. Check permission or use Type.") }
        },main)
    }
    fun start(done:(ByteArray?)->Unit) {
        check(ready && recording==null) { "Wait for the camera preview." }
        val file=File.createTempFile("signit-", ".mp4",preview.context.cacheDir)
        val options=FileOutputOptions.Builder(file).setFileSizeLimit(8L*1024*1024).setDurationLimitMillis(10000).build()
        recording=recorder.prepareRecording(preview.context,options).start(main) { event ->
            if(event is VideoRecordEvent.Finalize) {
                recording = null
                val valid = !closed && event.error in listOf(VideoRecordEvent.Finalize.ERROR_NONE,
                    VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED,VideoRecordEvent.Finalize.ERROR_FILE_SIZE_LIMIT_REACHED)
                val bytes=try { if(valid && file.length() in 1..8388608L) file.readBytes() else null } catch(_:Exception){null} finally {file.delete()}
                done(bytes)
            }
        }
    }
    fun stop() { recording?.stop() }
    fun setCameraRotation(degrees: Int) {
        previewContainer.setDegrees(degrees)
        // Front-camera sensor rotation adds the target display rotation.
        // CameraX applies this to subsequent recordings.
        capture.targetRotation = (baseRotation + degrees / 90) % 4
    }
    override fun getView():View = previewContainer
    override fun dispose() {
        closed=true
        stop()
        if(ready) provider.get().unbind(display,analysis,capture)
        worker.shutdown()
    }
}
