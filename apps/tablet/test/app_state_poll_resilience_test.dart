import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response catalog() => http.Response(jsonEncode({
  'storyTitle': '合成剧本', 'storyState': 'Ready', 'generation': 0,
  'sessionId': 'synthetic-session',
  'roles': <Object>[], 'cards': <Object>[], 'claimedRoles': <Object>[],
}), 200);

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('I007/I008 连续失败阈值、成功恢复和旧网络请求不重入', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    var online = false;
    var calls = 0;
    app.api = TabletApi(Uri.parse('http://pc:5188/'), 'synthetic-device',
      MockClient((request) async {
        calls++;
        return online ? catalog() : http.Response('offline', 503);
      }));
    await app.poll();
    expect(app.online, isTrue);
    await app.poll();
    expect(app.online, isTrue);
    await app.poll();
    expect(app.online, isFalse);
    online = true;
    await app.poll();
    expect(app.online, isTrue);
    expect(app.reconnectAttempt, 0);
    expect(calls, 4);
  });

  testWidgets('I008 未完成的 poll 不允许第二个请求重入或堆积', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    final gate = Completer<http.Response>();
    var calls = 0;
    app.api = TabletApi(Uri.parse('http://pc:5188/'), 'synthetic-device',
      MockClient((request) async {
        calls++;
        return gate.future;
      }));
    // testWidgets 使用 fake clock；用 tester.pump() 驱动请求而非等待不会前进的真实定时器。
    final first = app.poll();
    await tester.pump();
    await Future.wait([app.poll(), app.poll(), app.refreshNow()]);
    expect(calls, 1, reason: '已有未完成轮询时不能向服务器发出第二批请求');
    gate.complete(catalog());
    await tester.pump();
    await first;
    expect(calls, 1);
  });
}
