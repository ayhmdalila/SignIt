package com.ayhmdalila.signit

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class LastMeeting(context: Context, slot:String="last-meeting") {
    private val file = AtomicFile(File(context.noBackupFilesDir, slot))
    private val alias = "signit.$slot"
    private val store by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    private fun key(): SecretKey = store.getKey(alias, null) as? SecretKey ?:
        KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()

    fun save(id: String, name: String, pass: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = JSONObject().put("id", id).put("name", name).put("pass", pass).toString().toByteArray()
        val sealedData = cipher.iv + cipher.doFinal(data)
        val out = file.startWrite()
        try {
            out.write(sealedData)
            file.finishWrite(out)
        } catch (e: Exception) {
            file.failWrite(out)
            throw e
        }
    }

    fun exists(): Boolean = file.baseFile.exists()
    fun read(): Map<String, String> {
        val data = file.readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
        val json = JSONObject(String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8))
        return listOf("id", "name", "pass").associateWith { json.getString(it) }
    }
    fun forget() {
        file.delete()
        store.deleteEntry(alias)
    }
}
