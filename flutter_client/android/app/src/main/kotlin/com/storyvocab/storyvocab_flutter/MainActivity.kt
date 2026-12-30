package com.storyvocab.storyvocab_flutter

import android.content.Intent
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

class MainActivity : FlutterActivity() {
    private lateinit var mobile: MobileBridge

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        mobile.receive(intent)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        mobile.permissionResult(code, results)
    }

    private val files = Executors.newSingleThreadExecutor()
    private val pickerCode = 23081
    private var pending: MethodChannel.Result? = null
    private var kind = ""
    private var player: MediaPlayer? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        mobile = MobileBridge(this, flutterEngine.dartExecutor.binaryMessenger)
        mobile.receive(intent, cold = true)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "storyvocab/exam_files")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "text", "image", "audio" -> {
                        if (pending != null) {
                            result.error("busy", "请先完成文件选择。", null)
                            return@setMethodCallHandler
                        }
                        kind = call.method
                        pending = result
                        val types = when (kind) {
                            "image" -> arrayOf("image/jpeg", "image/png")
                            "audio" -> arrayOf("audio/*")
                            else -> arrayOf("text/*", "application/pdf", "application/octet-stream")
                        }
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, types)
                        }
                        try {
                            startActivityForResult(intent, pickerCode)
                        } catch (_: Exception) {
                            finishPick(null, "无法打开系统文件选择器。")
                        }
                    }
                    "stop" -> {
                        if (kind == "audio" && pending != null) finishPick(null)
                        releasePlayer()
                        result.success(null)
                    }
                    else -> {
                        try {
                            val audio = checkNotNull(player)
                            when (call.method) {
                                "play" -> audio.start()
                                "pause" -> audio.pause()
                                "seek" -> audio.seekTo(call.arguments as Int)
                                "status" -> Unit
                                else -> return@setMethodCallHandler result.notImplemented()
                            }
                            result.success(status(audio))
                        } catch (_: Exception) {
                            result.error("audio", "请重新选择音频。", null)
                        }
                    }
                }
            }
    }

    private fun status(audio: MediaPlayer) = mapOf(
        "playing" to audio.isPlaying, "position" to audio.currentPosition, "duration" to audio.duration
    )

    private fun finishPick(data: Any?, error: String? = null) {
        val callback = pending ?: return
        pending = null
        if (error == null) callback.success(data) else callback.error("file", error, null)
    }

    @Deprecated("Flutter activity result bridge")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        mobile.activityResult(requestCode, resultCode, data)
        if (requestCode != pickerCode || pending == null) return
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) return finishPick(null)
        if (uri.scheme != "content") return finishPick(null, "请选择本机文件。")
        if (kind == "audio") {
            releasePlayer()
            val audio = MediaPlayer()
            player = audio
            try {
                audio.setOnPreparedListener { if (it === player) finishPick(status(it)) }
                audio.setOnErrorListener { _, _, _ ->
                    finishPick(null, "音频无法播放。")
                    releasePlayer()
                    true
                }
                audio.setDataSource(this, uri)
                audio.prepareAsync()
            } catch (_: Exception) {
                releasePlayer()
                finishPick(null, "音频无法播放。")
            }
            return
        }
        val image = kind == "image"
        files.execute {
            try {
                val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: error("没有文件名。")
                val ext = name.substringAfterLast('.').lowercase()
                val value = when {
                    image -> {
                        check(ext in setOf("png", "jpg", "jpeg")) { "请选择 PNG 或 JPG 图片。" }
                        mapOf("name" to name, "bytes" to readBytes(uri, 4 * 1024 * 1024))
                    }
                    ext == "pdf" -> mapOf("name" to name, "text" to readPdf(uri))
                    ext in setOf("txt", "md", "markdown") -> mapOf(
                        "name" to name, "text" to readBytes(uri, 512 * 1024)
                            .decodeToString(throwOnInvalidSequence = true).removePrefix("\uFEFF")
                    )
                    else -> error("请选择 TXT、Markdown 或文字版 PDF。")
                }
                runOnUiThread { finishPick(value) }
            } catch (e: Exception) {
                val message = if (e is IllegalStateException) e.message else null
                runOnUiThread { finishPick(null, message ?: "文件读取失败，请检查格式和编码。") }
            }
        }
    }

    private fun readBytes(uri: Uri, limit: Int): ByteArray {
        return checkNotNull(contentResolver.openInputStream(uri)).use { stream ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                check(output.size() + n <= limit) { "文件过大，请分开导入。" }
                output.write(buffer, 0, n)
            }
            output.toByteArray()
        }
    }

    private fun readPdf(uri: Uri): String {
        if (Build.VERSION.SDK_INT < 35) error("此设备请先将 PDF 转为文字，再粘贴导入。")
        return checkNotNull(contentResolver.openFileDescriptor(uri, "r")).use { fd ->
            PdfRenderer(fd).use { pdf ->
                check(pdf.pageCount <= 60) { "试卷超过 60 页，请分开导入。" }
                buildString {
                    for (i in 0 until pdf.pageCount) {
                        pdf.openPage(i).use { page ->
                            val text = page.textContents.joinToString("\n") { it.text }
                            check(text.isNotBlank()) { "第 ${i+1} 页没有文字，扫描件请先转为文本。" }
                            appendLine(text)
                            check(length <= 60000) { "文字过长，请分篇导入。" }
                        }
                    }
                }
            }
        }
    }

    private fun releasePlayer() {
        player?.release()
        player = null
    }

    override fun onStop() {
        player?.let { if (runCatching { it.isPlaying }.getOrDefault(false)) it.pause() }
        if (::mobile.isInitialized) mobile.stopSpeech()
        super.onStop()
    }

    override fun onDestroy() {
        if (::mobile.isInitialized) mobile.close()
        files.shutdownNow()
        releasePlayer()
        pending = null
        super.onDestroy()
    }
}
