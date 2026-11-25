# 离线持久化专项验收

普通 `flutter test` 保留已有原生文件单元测试和应用层回归测试；不能用其通过代替真实浏览器/原生进程重启证据。

在 `apps/tablet` 下执行：

- Web：安装 Python Playwright 和 Chromium（`python -m pip install playwright`、`python -m playwright install chromium`），执行 `python tool/run_offline_persistence.py web`。首次写入 IndexedDB、页面重新加载、关闭整个浏览器后重新打开同源；只允许应用静态资源请求，任何数据请求均失败。最后须退出 0 并打印 WEB_PERSISTENCE_PASS。
- Android 原生：启动专用、可覆盖测试应用的模拟器，执行 `python tool/run_offline_persistence.py android --android-serial emulator-5554 --disposable-emulator`（替换为实际模拟器序列号）。测试入口会安装到此模拟器的 LocalDm 应用 ID，**不得在个人设备或含真实数据的模拟器运行**。第一次启动写入应用持久化目录，强制终止进程并确认 PID 消失，第二次启动仅恢复。最后须退出 0 并打印 NATIVE_PERSISTENCE_PASS。
- iOS 使用相同原生存储适配器；如需 iOS 实机/模拟器证据，在 macOS 使用独立测试设备以相同 CACHE_TEST_RUN 构建并启动 `offline_cache_native_persistence_test.dart`，记录第一次 PREPARE_OK、进程终止、新进程 RESTORE_OK。Android 结果不得冒充 iOS 结果。

以上测试只使用随机运行 ID 和合成字节。无需连接 PC 服务，不修改服务端协议。普通门禁与专项结果应分别记录，不能将未执行的专项标成通过。
