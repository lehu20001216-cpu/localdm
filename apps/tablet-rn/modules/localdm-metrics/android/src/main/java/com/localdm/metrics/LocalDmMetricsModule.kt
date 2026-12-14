package com.localdm.metrics

import android.content.pm.ApplicationInfo
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LocalDmMetricsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LocalDmMetrics")
    Constant("model") { Build.MODEL }
    Constant("build") {
      val context = appContext.reactContext ?: return@Constant "unknown"
      runCatching {
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode.toString() else info.versionCode.toString()
      }.getOrDefault("unknown")
    }
    Constant("runtime") {
      val flags = appContext.reactContext?.applicationInfo?.flags ?: return@Constant "unknown"
      if ((flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) "debug" else "release"
    }
  }
}
