import Darwin
import ExpoModulesCore
import Foundation

public final class LocalDmMetricsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmMetrics")
    Constant("model") { () -> String in
      var info = utsname()
      guard uname(&info) == 0 else { return "unknown" }
      let bytes = withUnsafeBytes(of: &info.machine) { Array($0.prefix { $0 != 0 }) }
      return String(decoding: bytes, as: UTF8.self)
    }
    Constant("build") {
      Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
    }
    Constant("runtime") { () -> String in
      #if DEBUG
      return "debug"
      #else
      return "release"
      #endif
    }
  }
}
