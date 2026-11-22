import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response _json(Object value, [int code = 200]) => http.Response(
      jsonEncode(value),
      code,
      headers: {'content-type': 'application/json'},
    );

http.Response _catalog(String title) => _json({
      'storyTitle': title,
      'storyState': 'Ready',
      'generation': 0,
      'sessionId': 'synthetic-session',
      'roles': [
        {'roleId': 'role-1', 'displayName': '合成角色'},
      ],
      'claimedRoles': ['role-1'],
      'mine': 'role-1',
      'cards': <Object>[],
      'cardViews': <String, Object>{},
    });

http.Response _public() => _json({
      'sessionId': 'synthetic-session',
      'messages': <Object>[],
      'nextSequence': 0,
      'cardViews': <String, Object>{},
      'host': {'busy': false, 'speaking': false},
    });

http.Response _ui() => _json({
      'sessionId': 'synthetic-session',
      'phaseTitle': '合成阶段',
      'phaseIndex': 1,
      'phaseCount': 1,
      'hint': null,
      'phases': <Object>[],
      'controlsNote': '合成提示',
      'pendingMaterialCount': 0,
      'releasedMaterialCount': 0,
    });

Future<AppState> _inGame(WidgetTester tester) async {
  final app = AppState();
  addTearDown(app.dispose);
  await tester.runAsync(app.load);
  app.stage = Stage.inGame;
  app.myRoleId = 'role-1';
  return app;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('I007/I008 连续失败阈值、完整轮询成功后恢复在线', (tester) async {
    final app = await _inGame(tester);
    final currentTitle = app.catalog.storyTitle;
    var reachable = false;
    var catalogCalls = 0;
    var publicCalls = 0;
    var uiCalls = 0;
    app.api = TabletApi(
      Uri.parse('http://pc:5188/'),
      'synthetic-device',
      MockClient((request) async {
        switch (request.url.path) {
          case '/tablet/catalog':
            catalogCalls++;
            return reachable ? _catalog(currentTitle) : http.Response('offline', 503);
          case '/tablet/public':
            publicCalls++;
            return _public();
          case '/tablet/ui':
            uiCalls++;
            return _ui();
          default:
            return http.Response('', 404);
        }
      }),
    );

    await tester.runAsync(app.poll);
    expect(app.online, isTrue, reason: '第 1 次失败不能误报断线');
    await tester.runAsync(app.poll);
    expect(app.online, isTrue, reason: '第 2 次失败不能误报断线');
    await tester.runAsync(app.poll);
    expect(app.online, isFalse, reason: '只有第 3 次连续失败才离线');

    reachable = true;
    await tester.runAsync(app.poll);
    expect(app.online, isTrue);
    expect(app.reconnectAttempt, 0);
    expect(catalogCalls, 4);
    expect(publicCalls, 1, reason: '恢复必须完成公开状态重新同步');
    expect(uiCalls, 1, reason: '恢复必须完成桌面 UI 同步');
  });

  testWidgets('I008 未完成的完整 poll 不允许第二个请求重入或堆积', (tester) async {
    final app = await _inGame(tester);
    final gate = Completer<http.Response>();
    var catalogCalls = 0;
    var publicCalls = 0;
    var uiCalls = 0;
    app.api = TabletApi(
      Uri.parse('http://pc:5188/'),
      'synthetic-device',
      MockClient((request) async {
        switch (request.url.path) {
          case '/tablet/catalog':
            catalogCalls++;
            return gate.future;
          case '/tablet/public':
            publicCalls++;
            return _public();
          case '/tablet/ui':
            uiCalls++;
            return _ui();
          default:
            return http.Response('', 404);
        }
      }),
    );

    final first = app.poll();
    await tester.pump();
    await Future.wait([app.poll(), app.poll(), app.refreshNow()]);
    expect(catalogCalls, 1, reason: '未完成的轮询不允许并行或排队补发');
    expect(publicCalls, 0, reason: 'catalog 未完成时不能超前处理后续状态');
    expect(uiCalls, 0);
    gate.complete(_catalog(app.catalog.storyTitle));
    await tester.pump();
    await first;
    expect(catalogCalls, 1);
    expect(publicCalls, 1);
    expect(uiCalls, 1);
  });
}
