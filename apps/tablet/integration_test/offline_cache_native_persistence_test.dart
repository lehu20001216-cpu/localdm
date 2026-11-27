import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'offline_cache_platform_contract.dart';

/// 由外部 runner 安装到专用测试模拟器，第一次启动写入，终止进程后第二次启动只读。
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const runId = String.fromEnvironment('CACHE_TEST_RUN');
  String result;
  try {
    if (runId.isEmpty) throw StateError('CACHE_TEST_RUN is required');
    final prefs = await SharedPreferences.getInstance();
    final marker = 'localdm.cache.platform-test.$runId';
    final contract = OfflineCachePlatformContract(runId);
    if (prefs.getBool(marker) == true) {
      await contract.restore();
      result = 'RESTORE_OK';
    } else {
      await contract.prepare();
      if (!await prefs.setBool(marker, true)) throw StateError('process-phase marker write failed');
      result = 'PREPARE_OK';
    }
  } catch (error) {
    result = 'FAIL: $error';
  }
  debugPrint('LOCALDM_CACHE_TEST $runId $result');
  runApp(Directionality(textDirection: TextDirection.ltr, child: Text(result)));
}
