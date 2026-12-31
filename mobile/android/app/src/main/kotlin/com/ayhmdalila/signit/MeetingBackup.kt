package com.ayhmdalila.signit

import android.app.Activity
import android.content.Intent
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

class MeetingBackup(private val activity: Activity, private val last: LastMeeting) {
    private var reply: MethodChannel.Result? = null
    private var password = charArrayOf()
    private var exporting = false

    fun pick(save: Boolean, phrase: String, result: MethodChannel.Result) {
        check(reply == null && phrase.length in 12..256)
        val intent = Intent(if (save) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
        intent.type = if (save) "application/octet-stream" else "*/*"
        if (save) intent.putExtra(Intent.EXTRA_TITLE, "SignIt-meeting.bin")
        activity.startActivityForResult(intent, 813)
        reply = result
        exporting = save
        password = phrase.toCharArray()
    }

    private fun crypt(save: Boolean, data: ByteArray, phrase: CharArray): ByteArray {
        val random = SecureRandom()
        val salt = if (save) ByteArray(16).also(random::nextBytes) else data.copyOfRange(0,16)
        val iv = if (save) ByteArray(12).also(random::nextBytes) else data.copyOfRange(16,28)
        val spec = PBEKeySpec(phrase, salt, 600000, 256)
        val key = try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded }
            finally { spec.clearPassword() }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        try {
            cipher.init(if (save) Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE,
                SecretKeySpec(key,"AES"), GCMParameterSpec(128,iv))
            return if (save) salt + iv + cipher.doFinal(data) else cipher.doFinal(data,28,data.size-28)
        } finally { key.fill(0) }
    }

    fun complete(code: Int, intent: Intent?) {
        val result = reply ?: return
        val phrase = password
        password = charArrayOf()
        val uri = intent?.data
        if (code != Activity.RESULT_OK || uri == null || uri.scheme != "content") {
            phrase.fill(' '); reply = null; result.success(false); return
        }
        val save = exporting
        Thread {
            val ok = runCatching {
                val resolver = activity.contentResolver
                if (save) {
                    val bytes = crypt(true, JSONObject(last.read()).toString().toByteArray(),phrase)
                    require(bytes.size <= 16384)
                    requireNotNull(resolver.openOutputStream(uri,"wt")).use { it.write(bytes) }
                } else {
                    val buf = ByteArray(16385)
                    var n = 0
                    requireNotNull(resolver.openInputStream(uri)).use {
                        while(n < buf.size) {
                            val count = it.read(buf,n,buf.size-n)
                            if(count < 0) break
                            require(count > 0)
                            n += count
                        }
                    }
                    require(n in 45..16384)
                    val value = JSONObject(String(crypt(false,buf.copyOf(n),phrase),Charsets.UTF_8))
                    val id = value.getString("id")
                    val name = value.getString("name")
                    val pass = value.getString("pass")
                    require(id.matches(Regex("[0-9]{9,11}")) && name.isNotBlank() && name.length <= 512 && pass.length <= 512)
                    last.save(id,name,pass)
                }
            }.isSuccess
            phrase.fill(' ')
            activity.runOnUiThread {
                reply = null
                if(ok) result.success(true)
                else result.error("backup",if(save) "Could not save backup." else "Check the backup file and passphrase.",null)
            }
        }.start()
    }
}
