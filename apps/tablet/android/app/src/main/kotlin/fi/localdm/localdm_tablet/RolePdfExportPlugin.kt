package fi.localdm.localdm_tablet

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Rect
import android.graphics.pdf.PdfDocument
import android.os.Handler
import android.os.Looper
import androidx.core.content.FileProvider
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Android 角色本导出 PDF（零第三方依赖）：
 * - 通过分片写入临时文件避开 Binder 1MB 事务上限；
 * - 使用系统 android.graphics.pdf.PdfDocument 逐页按原图比例绘制并立刻 recycle Bitmap 防 OOM；
 * - 使用 FileProvider 生成 content:// URI，拉起系统 ACTION_SEND 分享面板。
 */
object RolePdfExportPlugin {
    private const val CHANNEL = "localdm/pdf_export"
    private const val MAX_DECODE_DIM = 2000
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    fun register(activity: Activity, engine: FlutterEngine) {
        val channel = MethodChannel(engine.dartExecutor.binaryMessenger, CHANNEL)
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "beginRolePdfExport" -> {
                    val exportId = UUID.randomUUID().toString().replace("-", "")
                    ioExecutor.execute {
                        try {
                            val stagingRoot = File(activity.cacheDir, "pdf_staging")
                            stagingRoot.mkdirs()
                            val dir = File(stagingRoot, exportId)
                            dir.mkdirs()
                            mainHandler.post { result.success(exportId) }
                        } catch (e: Exception) {
                            mainHandler.post { result.error("BEGIN_FAILED", e.message, null) }
                        }
                    }
                }
                "appendRolePdfPageChunk" -> {
                    val exportId = call.argument<String>("exportId")
                    val pageIndex = call.argument<Int>("pageIndex")
                    val chunkIndex = call.argument<Int>("chunkIndex") ?: 0
                    val bytes = call.argument<ByteArray>("bytes")
                    if (exportId.isNullOrBlank() || pageIndex == null || pageIndex < 1 || bytes == null) {
                        result.error("INVALID_ARGS", "分片参数不完整", null)
                        return@setMethodCallHandler
                    }
                    ioExecutor.execute {
                        try {
                            val dir = File(File(activity.cacheDir, "pdf_staging"), sanitize(exportId))
                            if (!dir.exists()) dir.mkdirs()
                            val pageFile = File(dir, "page_$pageIndex.bin")
                            FileOutputStream(pageFile, chunkIndex > 0).use { out ->
                                out.write(bytes)
                            }
                            mainHandler.post { result.success(null) }
                        } catch (e: Exception) {
                            mainHandler.post { result.error("APPEND_FAILED", e.message, null) }
                        }
                    }
                }
                "finishRolePdfExport" -> {
                    val exportId = call.argument<String>("exportId")
                    val rawName = call.argument<String>("fileName") ?: "角色本.pdf"
                    val pageCount = call.argument<Int>("pageCount") ?: 0
                    if (exportId.isNullOrBlank() || pageCount <= 0) {
                        result.error("INVALID_ARGS", "导出参数无效", null)
                        return@setMethodCallHandler
                    }
                    val safeName = sanitizeFileName(rawName)
                    ioExecutor.execute {
                        val stagingDir = File(File(activity.cacheDir, "pdf_staging"), sanitize(exportId))
                        try {
                            val exportsDir = File(activity.cacheDir, "exports")
                            exportsDir.mkdirs()
                            val pdfFile = File(exportsDir, safeName)
                            if (pdfFile.exists()) pdfFile.delete()

                            val pdf = PdfDocument()
                            try {
                                for (idx in 1..pageCount) {
                                    val pageFile = File(stagingDir, "page_$idx.bin")
                                    if (!pageFile.exists()) {
                                        throw IllegalStateException("缺少第 $idx 页临时原稿文件")
                                    }
                                    val boundsOpts = BitmapFactory.Options().apply {
                                        inJustDecodeBounds = true
                                    }
                                    BitmapFactory.decodeFile(pageFile.absolutePath, boundsOpts)
                                    val srcW = boundsOpts.outWidth
                                    val srcH = boundsOpts.outHeight
                                    if (srcW <= 0 || srcH <= 0) {
                                        throw IllegalStateException("无法解析第 $idx 页图片")
                                    }

                                    val decodeOpts = BitmapFactory.Options().apply {
                                        inSampleSize = computeInSampleSize(srcW, srcH, MAX_DECODE_DIM)
                                    }
                                    val bitmap = BitmapFactory.decodeFile(pageFile.absolutePath, decodeOpts)
                                        ?: throw IllegalStateException("解码第 $idx 页图片失败")
                                    try {
                                        val pageWidth = 595
                                        val pageHeight = max(1, (srcH.toDouble() * pageWidth / srcW.toDouble()).roundToInt())
                                        val pageInfo = PdfDocument.PageInfo.Builder(pageWidth, pageHeight, idx).create()
                                        val page = pdf.startPage(pageInfo)
                                        page.canvas.drawColor(Color.WHITE)
                                        page.canvas.drawBitmap(bitmap, null, Rect(0, 0, pageWidth, pageHeight), null)
                                        pdf.finishPage(page)
                                    } finally {
                                        bitmap.recycle()
                                    }
                                }
                                FileOutputStream(pdfFile).use { out ->
                                    pdf.writeTo(out)
                                }
                            } finally {
                                pdf.close()
                            }

                            stagingDir.deleteRecursively()

                            mainHandler.post {
                                try {
                                    val uri = FileProvider.getUriForFile(
                                        activity,
                                        "${activity.packageName}.fileprovider",
                                        pdfFile,
                                    )
                                    val share = Intent(Intent.ACTION_SEND).apply {
                                        type = "application/pdf"
                                        putExtra(Intent.EXTRA_STREAM, uri)
                                        putExtra(Intent.EXTRA_SUBJECT, safeName)
                                        clipData = ClipData.newRawUri(safeName, uri)
                                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                    }
                                    val chooser = Intent.createChooser(share, "分享角色本 PDF")
                                    activity.startActivity(chooser)
                                    result.success(pdfFile.absolutePath)
                                } catch (e: Exception) {
                                    result.error("SHARE_FAILED", e.message, null)
                                }
                            }
                        } catch (e: Exception) {
                            stagingDir.deleteRecursively()
                            mainHandler.post { result.error("PDF_WRITE_FAILED", e.message, null) }
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun computeInSampleSize(width: Int, height: Int, maxDim: Int): Int {
        var sample = 1
        while (width / sample > maxDim || height / sample > maxDim) {
            sample *= 2
        }
        return sample
    }

    private fun sanitize(raw: String): String {
        val cleaned = buildString(raw.length) {
            for (ch in raw) {
                if (ch.isLetterOrDigit() || ch == '-' || ch == '_') append(ch)
            }
        }
        return if (cleaned.isEmpty()) "export" else cleaned
    }

    private fun sanitizeFileName(raw: String): String {
        val invalid = setOf('/', '\\', ':', '?', '%', '*', '|', '"', '<', '>')
        var name = buildString(raw.length) {
            for (ch in raw.trim()) {
                append(if (ch in invalid) '_' else ch)
            }
        }
        if (name.isEmpty()) name = "角色本"
        if (!name.lowercase().endsWith(".pdf")) name += ".pdf"
        return name
    }
}
