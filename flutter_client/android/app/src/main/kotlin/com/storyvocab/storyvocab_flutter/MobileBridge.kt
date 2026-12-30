package com.storyvocab.storyvocab_flutter

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import androidx.core.content.FileProvider
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

private const val IMAGE = 23082
private const val NOTIFICATIONS = 23083

class MobileBridge(private val activity: Activity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "storyvocab/mobile")
    private val inbox = ArrayDeque<Map<String, String>>()
    private val worker = Executors.newSingleThreadExecutor()
    private var cameraFile: File? = null
    private var scan: MethodChannel.Result? = null
    private var permission: Pair<Int, MethodChannel.Result>? = null
    private var speech: TextToSpeech? = null
    private var ready = false
    private var waiting: (() -> Unit)? = null
    private var closed = false

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "openAccountLink" -> result.success(openAccountLink(call.arguments as? String))
                "takeIncoming" -> result.success(inbox.removeFirstOrNull())
                "scan", "photo" -> pick(call.method == "scan", result)
                "speak" -> speak(call.argument<String>("text").orEmpty(), call.argument<Boolean>("slow") == true, result)
                "stop" -> { stopSpeech(); result.success(null) }
                "reminder" -> result.success(StudyReminder.current(activity))
                "setReminder" -> schedule(call.arguments as Int, result)
                else -> result.notImplemented()
            }
        }
    }

    private fun openAccountLink(address: String?): Boolean {
        val url = Uri.parse(address ?: return false)
        if (url.scheme != "https" || url.userInfo != null || url.query != null || url.fragment != null ||
            url.host !in setOf("momo.nifawh.xyz", "open.maimemo.com")) return false
        return try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, url))
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    fun receive(intent: Intent, cold: Boolean = false) {
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val message = when (intent.action) {
            Intent.ACTION_SEND -> {
                if (intent.type != "text/plain") return
                val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim()
                if (text.isNullOrEmpty()) return
                mapOf("kind" to "share", "text" to text)
            }
            StudyWidget.IMPORT -> mapOf("kind" to "import")
            StudyWidget.OFFLINE -> mapOf("kind" to "offline")
            else -> return
        }
        intent.removeExtra(Intent.EXTRA_TEXT)
        intent.action = Intent.ACTION_MAIN
        inbox.addLast(message)
        if (!cold) channel.invokeMethod("incoming", null)
    }

    private fun pick(camera: Boolean, reply: MethodChannel.Result) {
        if (scan != null) return reply.error("busy", null, null)
        scan = reply
        try {
            val intent = if (camera) {
                val folder = File(activity.cacheDir, "capture").apply { mkdirs() }
                val file = File.createTempFile("page", ".jpg", folder)
                cameraFile = file
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.capture", file)
                Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                    putExtra(MediaStore.EXTRA_OUTPUT, uri)
                    clipData = ClipData.newRawUri("page", uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                }
            } else {
                Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    type = "image/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }
            }
            activity.startActivityForResult(intent, IMAGE)
        } catch (_: SecurityException) {
            finishScan(error = "denied")
        } catch (_: Exception) {
            finishScan(error = "unavailable")
        }
    }

    private fun finishScan(text: String? = null, error: String? = null) {
        cameraFile?.delete()
        cameraFile = null
        val reply = scan ?: return
        scan = null
        if (error == null) reply.success(text) else reply.error(error, null, null)
    }

    fun activityResult(code: Int, status: Int, data: Intent?) {
        if (code != IMAGE || scan == null) return
        if (status != Activity.RESULT_OK) return finishScan()
        val uri = cameraFile?.let {
            FileProvider.getUriForFile(activity, "${activity.packageName}.capture", it)
        } ?: data?.data
        if (uri == null || uri.scheme != "content") return finishScan(error = "invalid")
        worker.execute {
            try {
                val image = InputImage.fromFilePath(activity, uri)
                val client = TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
                client.process(image).addOnCompleteListener { task ->
                    client.close()
                    if (task.isSuccessful) finishScan(task.result.text)
                    else finishScan(error = "ocr")
                }
            } catch (_: Exception) {
                activity.runOnUiThread { finishScan(error = "ocr") }
            }
        }
    }

    private fun speak(text: String, slow: Boolean, reply: MethodChannel.Result) {
        if (waiting != null) return reply.error("busy", null, null)
        val play = {
            val tts = speech
            if (!ready || tts == null) {
                reply.error("voice", null, null)
            } else {
                tts.stop()
                tts.setSpeechRate(if (slow) 0.65f else 0.95f)
                val result = text.chunked(TextToSpeech.getMaxSpeechInputLength()).all {
                    tts.speak(it, TextToSpeech.QUEUE_ADD, null, "sentence") == TextToSpeech.SUCCESS
                }
                if (result) reply.success(null) else reply.error("voice", null, null)
            }
        }
        if (ready) return play()
        waiting = play
        speech?.shutdown()
        speech = TextToSpeech(activity.applicationContext) { status ->
            activity.runOnUiThread {
                val engine = speech
                if (closed || engine == null) return@runOnUiThread
                if (status == TextToSpeech.SUCCESS && engine.setLanguage(Locale.US) >= 0) {
                    val voice = engine.voices?.filter {
                        it.locale.language == "en" && !it.isNetworkConnectionRequired
                    }?.maxByOrNull { if (it.locale == Locale.US) 1 else 0 }
                    ready = voice != null && engine.setVoice(voice) == TextToSpeech.SUCCESS
                }
                val callback = waiting
                waiting = null
                callback?.invoke()
            }
        }
    }

    fun stopSpeech() {
        if (waiting != null) {
            waiting?.invoke()
            waiting = null
        }
        speech?.stop()
    }

    private fun schedule(minutes: Int, result: MethodChannel.Result) {
        if (permission != null) return result.error("busy", null, null)
        if (minutes >= 0 && Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            permission = minutes to result
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATIONS)
            return
        }
        try {
            if (minutes >= 0 && !StudyReminder.allowed(activity)) return result.error("denied", null, null)
            StudyReminder.schedule(activity, minutes)
            result.success(null)
        } catch (_: Exception) {
            result.error("schedule", null, null)
        }
    }

    fun permissionResult(code: Int, results: IntArray) {
        if (code != NOTIFICATIONS) return
        val (minutes, result) = permission ?: return
        permission = null
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) schedule(minutes, result)
        else result.error("denied", null, null)
    }

    fun close() {
        closed = true
        channel.setMethodCallHandler(null)
        worker.shutdownNow()
        scan = null
        finishScan()
        speech?.shutdown()
        speech = null
        waiting = null
        permission = null
    }
}
