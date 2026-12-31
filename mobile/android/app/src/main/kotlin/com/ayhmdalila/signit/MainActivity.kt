package com.ayhmdalila.signit

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMessageCodec
import io.flutter.plugin.platform.PlatformViewFactory

class MainActivity : FlutterActivity() {
    private lateinit var meeting: Meeting
    private lateinit var iris: IrisSession
    private val device by lazy { LastMeeting(this,"cloud-device") }
    private fun deviceAccess():String {
        val pending=java.io.File(filesDir,"signit-pair")
        if(pending.exists()){
            val key=pending.readText().trim()
            if(key.matches(Regex("[a-f0-9]{64}")))device.save("cloud","",key)
            pending.delete()
        }
        return if(device.exists()) device.read()["pass"].orEmpty() else ""
    }
    private val last by lazy { LastMeeting(this) }
    private val backup by lazy { MeetingBackup(this,last) }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        if(requestCode == 813) backup.complete(resultCode,data)
        else super.onActivityResult(requestCode,resultCode,data)
    }
    private var capture: Capture? = null
    private var permission: MethodChannel.Result? = null
    override fun configureFlutterEngine(engine: FlutterEngine) {
        super.configureFlutterEngine(engine)
        cacheDir.listFiles()?.filter { it.name.startsWith("signit-") && it.extension=="mp4" }?.forEach { it.delete() }
        val channel = MethodChannel(engine.dartExecutor.binaryMessenger,"signit/meeting")
        meeting=Meeting(this) { text -> runOnUiThread { channel.invokeMethod("status",text) } }
        iris = IrisSession(this) { channel.invokeMethod("iris",it) }
        meeting.video.iris=iris
        engine.platformViewsController.registry.registerViewFactory("signit/sample",
            object: PlatformViewFactory(StandardMessageCodec.INSTANCE) {
                override fun create(context: Context, id: Int, args: Any?) =
                    SamplePlayer(context,MethodChannel(engine.dartExecutor.binaryMessenger,"signit/sample/$id"))
            })
        engine.platformViewsController.registry.registerViewFactory("signit/camera",
            object: PlatformViewFactory(StandardMessageCodec.INSTANCE) {
                override fun create(context: Context, id: Int, args: Any?) =
                    Capture(context,this@MainActivity,meeting.video,meeting.notify).also { capture=it }
            })
        engine.platformViewsController.registry.registerViewFactory("signit/people",
            object: PlatformViewFactory(StandardMessageCodec.INSTANCE) {
                override fun create(context: Context, id: Int, args: Any?) =
                    People(context,this@MainActivity,MethodChannel(engine.dartExecutor.binaryMessenger,"signit/gallery/$id"))
            })
        channel.setMethodCallHandler { call,result ->
            fun arg(key:String) = call.argument<String>(key).orEmpty()
            try {
                when(call.method) {
                    "stream" -> iris.start(checkNotNull(call.argument<Int>("turn")),arg("token"),
                        call.argument<List<Map<String,Any?>>>("ice") ?: emptyList())
                    "endStream" -> iris.stop()
                    "cancelSpeech" -> meeting.speech.cancel()
                    "loadUsage" -> return@setMethodCallHandler result.success(getSharedPreferences("usage",0).getString("demo",null))
                    "saveUsage" -> getSharedPreferences("usage",0).edit().putString("demo",arg("data")).apply()
                    "loadPreferences" -> return@setMethodCallHandler result.success(getSharedPreferences("settings",0).getString("preferences",null))
                    "savePreferences" -> {
                        val json = call.arguments as? String
                        if(json == null) {
                            result.error("preferences","Expected a JSON string.",null)
                            return@setMethodCallHandler
                        }
                        getSharedPreferences("settings",0).edit().putString("preferences",json).apply()
                    }
                    "teams" -> startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(arg("url"))))
                    "permission" -> {
                        val p=if(arg("kind")=="camera") Manifest.permission.CAMERA else Manifest.permission.RECORD_AUDIO
                        if(checkSelfPermission(p)==PackageManager.PERMISSION_GRANTED) result.success(true)
                        else if(permission==null) { permission=result; requestPermissions(arrayOf(p),812) }
                        else result.success(false)
                        return@setMethodCallHandler
                    }
                    "backup", "restore" -> {
                        backup.pick(call.method == "backup",arg("phrase"),result)
                        return@setMethodCallHandler
                    }
                    "deviceAccess" -> return@setMethodCallHandler result.success(deviceAccess())
                    "hasLast" -> return@setMethodCallHandler result.success(last.exists())
                    "last" -> return@setMethodCallHandler result.success(last.read())
                    "forget" -> last.forget()
                    "saveLast" -> last.save(arg("id"),arg("name"),arg("pass"))
                    "join" -> meeting.join(arg("jwt"),arg("id"),arg("pass"),arg("name"))
                    "state" -> return@setMethodCallHandler result.success(meeting.state())
                    "start" -> {
                        checkNotNull(capture) { "Open the camera first." }.start { result.success(it) }
                        return@setMethodCallHandler
                    }
                    "stop" -> capture?.stop()
                    "rotateCamera" -> {
                        val degrees = call.arguments as? Int ?: -1
                        if(degrees !in listOf(0,90,180,270)) {
                            result.error("rotation","Use 0, 90, 180 or 270 degrees.",null)
                            return@setMethodCallHandler
                        }
                        meeting.video.rotationOffset = degrees
                        capture?.setCameraRotation(degrees)
                    }
                    "camera" -> meeting.camera(call.arguments==true)
                    "mic" -> meeting.mic(call.arguments==true)
                    "retryAudio" -> meeting.retryAudio()
                    "listenAudio" -> meeting.listenAudio(call.arguments==true)
                    "speaker" -> meeting.speaker(call.arguments==true)
                    "chat" -> meeting.send(arg("text"))
                    "speak" -> meeting.speak(arg("text"))
                    "pause" -> { iris.stop(); meeting.speech.cancel() }
                    "leave" -> { iris.stop(); meeting.leave() }
                    else -> return@setMethodCallHandler result.notImplemented()
                }
                result.success(null)
            } catch(e: IllegalStateException) { result.error("state",e.message,null) }
              catch(_: Exception) { result.error("native","Native operation failed.",null) }
        }
    }
    override fun onRequestPermissionsResult(code:Int,permissions:Array<out String>,results:IntArray) {
        super.onRequestPermissionsResult(code,permissions,results)
        if(code==812) { permission?.success(results.firstOrNull()==PackageManager.PERMISSION_GRANTED); permission=null }
    }
    override fun onStop() {
        if(::meeting.isInitialized) { meeting.video.enabled=false; meeting.speech.cancel() }
        if(::iris.isInitialized) iris.stop()
        capture?.stop()
        super.onStop()
    }
    override fun onDestroy() {
        if(::meeting.isInitialized) { meeting.leave(); meeting.speech.close() }
        if(::iris.isInitialized) iris.shutdown()
        super.onDestroy()
    }
}
