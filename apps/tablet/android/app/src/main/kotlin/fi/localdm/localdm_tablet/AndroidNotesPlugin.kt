package fi.localdm.localdm_tablet

import android.content.Context
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.concurrent.Executors

/**
 * Android 手写笔迹私有目录存储通道（localdm/android_notes）：
 * 路径：filesDir/LocalDmNotes/<sessionKey>/<roleId>/<pageKey>.json
 * 替代 SharedPreferences，避免大数据膨胀；后台单线程顺序原子落盘，换局自动删旧目录。
 */
object AndroidNotesPlugin {
    private const val CHANNEL = "localdm/android_notes"
    private val ioExecutor = Executors.newSingleThreadExecutor()

    fun register(context: Context, engine: FlutterEngine) {
        val appContext = context.applicationContext
        val channel = MethodChannel(engine.dartExecutor.binaryMessenger, CHANNEL)
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "readPage" -> {
                    val sessionKey = call.argument<String>("sessionKey") ?: "default"
                    val roleId = call.argument<String>("roleId") ?: "default"
                    val pageKey = call.argument<String>("pageKey") ?: "page_1"
                    ioExecutor.execute {
                        try {
                            val file = pageFile(appContext, sessionKey, roleId, pageKey)
                            val text = if (file.exists()) file.readText(Charsets.UTF_8) else null
                            result.success(text)
                        } catch (e: Exception) {
                            result.error("READ_FAILED", e.message, null)
                        }
                    }
                }
                "writePage" -> {
                    val sessionKey = call.argument<String>("sessionKey") ?: "default"
                    val roleId = call.argument<String>("roleId") ?: "default"
                    val pageKey = call.argument<String>("pageKey") ?: "page_1"
                    val data = call.argument<String>("data") ?: ""
                    ioExecutor.execute {
                        try {
                            val file = pageFile(appContext, sessionKey, roleId, pageKey)
                            if (data.isEmpty() || data == "[]") {
                                if (file.exists()) file.delete()
                            } else {
                                file.parentFile?.mkdirs()
                                val tmp = File(file.parentFile, "${file.name}.tmp")
                                tmp.writeText(data, Charsets.UTF_8)
                                if (!tmp.renameTo(file)) {
                                    file.writeText(data, Charsets.UTF_8)
                                    tmp.delete()
                                }
                            }
                            result.success(null)
                        } catch (e: Exception) {
                            result.error("WRITE_FAILED", e.message, null)
                        }
                    }
                }
                "clearPage" -> {
                    val sessionKey = call.argument<String>("sessionKey") ?: "default"
                    val roleId = call.argument<String>("roleId") ?: "default"
                    val pageKey = call.argument<String>("pageKey") ?: "page_1"
                    ioExecutor.execute {
                        try {
                            val file = pageFile(appContext, sessionKey, roleId, pageKey)
                            if (file.exists()) file.delete()
                            result.success(null)
                        } catch (e: Exception) {
                            result.error("CLEAR_FAILED", e.message, null)
                        }
                    }
                }
                "clearOtherSessions" -> {
                    val keep = call.argument<String>("keepSessionKey")?.let { sanitize(it) }
                    ioExecutor.execute {
                        try {
                            val root = rootDir(appContext)
                            root.listFiles()?.forEach { child ->
                                if (keep == null || child.name != keep) {
                                    child.deleteRecursively()
                                }
                            }
                            result.success(null)
                        } catch (e: Exception) {
                            result.error("CLEAR_SESSIONS_FAILED", e.message, null)
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun rootDir(context: Context): File = File(context.filesDir, "LocalDmNotes")

    private fun pageFile(context: Context, sessionKey: String, roleId: String, pageKey: String): File =
        File(
            File(File(rootDir(context), sanitize(sessionKey)), sanitize(roleId)),
            "${sanitize(pageKey)}.json",
        )

    private fun sanitize(raw: String): String {
        val cleaned = buildString(raw.length) {
            for (ch in raw) {
                if (ch.isLetterOrDigit() || ch == '-' || ch == '_' || ch == '.') {
                    append(ch)
                } else {
                    append('_')
                }
            }
        }
        return if (cleaned.isEmpty()) "default" else cleaned
    }
}
