import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

import 'offline_cache_platform_contract.dart';

/// 浏览器重载/关闭重开由 tool/run_offline_persistence.py 负责；本入口不使用测试 mock。
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const runId = String.fromEnvironment('CACHE_TEST_RUN');
  final phase = Uri.base.queryParameters['phase'];
  String result;
  try {
    if (runId.isEmpty) throw StateError('CACHE_TEST_RUN is required');
    final contract = OfflineCachePlatformContract(runId);
    if (phase == 'prepare') {
      await contract.prepare();
      result = 'PREPARE_OK';
    } else if (phase == 'restore') {
      await contract.restore();
      result = 'RESTORE_OK';
    } else {
      throw StateError('phase must be prepare or restore');
    }
  } catch (error) {
    result = 'FAIL: $error';
  }
  web.document.body?.setAttribute('data-localdm-cache-result', result);
  runApp(Directionality(textDirection: TextDirection.ltr, child: Text(result)));
}
