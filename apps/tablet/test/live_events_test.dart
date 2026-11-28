import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/live_events.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  HttpOverrides.global = null;
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('断开后启用回退并携带事件编号重新连接', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final reconnected = Completer<void>();
    var connected = 0;
    var disconnected = 0;
    var events = 0;
    String? resumed;
    server.listen((request) async {
      connected++;
      resumed = request.headers.value('last-event-id');
      request.response.headers.contentType = ContentType('text', 'event-stream');
      request.response.write('id: 42\nevent: state\ndata: {}\n\n');
      await request.response.flush();
      if (connected == 1) {
        await request.response.close();
      } else if (!reconnected.isCompleted) {
        reconnected.complete();
      }
    });
    var active = 0;
    final clientReconnected = Completer<void>();
    final live = LiveEvents(Uri.parse('http://127.0.0.1:${server.port}/'), 'device1234567890', () {
      active++;
      if (active == 2) clientReconnected.complete();
    }, () => disconnected++, () => events++);
    live.start();
    await reconnected.future.timeout(const Duration(seconds: 8));
    await clientReconnected.future.timeout(const Duration(seconds: 8));
    expect(disconnected, greaterThanOrEqualTo(1));
    expect(active, greaterThanOrEqualTo(2));
    expect(events, greaterThanOrEqualTo(2));
    expect(resumed, '42');
    live.close();
    await server.close(force: true);
  });

  test('AppState 在 SSE 断开时回退到 2 秒轮询，恢复后停止轮询', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    var catalogCount = 0;
    var sseConnections = 0;
    var rejectSse = false;
    HttpResponse? heldStream;
    final firstSseOpened = Completer<void>();
    final secondSseOpened = Completer<void>();

    String? catalogCountSecret;
    String? sseSecret;
    server.listen((request) async {
      if (request.uri.path == '/tablet/events') {
        sseSecret = request.headers.value('x-localdm-secret');
        if (rejectSse) {
          request.response.statusCode = 503;
          await request.response.close();
          return;
        }
        sseConnections++;
        request.response.headers.contentType = ContentType('text', 'event-stream');
        request.response.write('id: $sseConnections\nevent: state\ndata: {"type":"state","version":$sseConnections}\n\n');
        await request.response.flush();
        heldStream = request.response;
        if (sseConnections == 1 && !firstSseOpened.isCompleted) firstSseOpened.complete();
        if (sseConnections == 2 && !secondSseOpened.isCompleted) secondSseOpened.complete();
        return;
      }
      request.response.headers.contentType = ContentType.json;
      if (request.uri.path == '/tablet/catalog') {
        catalogCountSecret = request.headers.value('x-localdm-secret');
        catalogCount++;
        request.response.write(jsonEncode({
          'storyTitle': '测试',
          'storyState': 'Ready',
          'generation': 0,
          'sessionId': 's1',
          'roles': [{'roleId': 'r1', 'displayName': '甲'}],
          'claimedRoles': ['r1'],
          'mine': 'r1',
          'cards': <Object>[],
          'cardViews': <String, Object>{},
        }));
      } else if (request.uri.path == '/tablet/role/book') {
        request.response.write(jsonEncode({'roleId': 'r1', 'storyTitle': '测试', 'chapters': <Object>[], 'sourcePageCount': 1, 'handbookPageCount': 0, 'openedPages': 0}));
      } else if (request.uri.path == '/tablet/public') {
        request.response.write(jsonEncode({'sessionId': 's1', 'messages': <Object>[], 'nextSequence': 0, 'host': {'busy': false, 'speaking': false}}));
      } else if (request.uri.path == '/tablet/ui') {
        request.response.write(jsonEncode({'phaseTitle': '第一幕', 'phaseIndex': 1, 'phaseCount': 1, 'phases': <Object>[], 'controlsNote': '', 'pendingMaterialCount': 0, 'releasedMaterialCount': 0}));
      } else if (request.uri.path == '/tablet/floor') {
        request.response.write(jsonEncode({'version': 1, 'queue': <Object>[]}));
      }
      await request.response.close();
    });

    final app = AppState();
    await app.load();
    await app.connect('127.0.0.1:${server.port}');
    await firstSseOpened.future.timeout(const Duration(seconds: 5));
    expect(sseSecret, isNotNull);
    expect(sseSecret, catalogCountSecret);
    await Future<void>.delayed(const Duration(milliseconds: 300));
    final countWhileSseUp = catalogCount;
    await Future<void>.delayed(const Duration(milliseconds: 2400));
    // SSE 在线时不进行 2 秒周期轮询
    expect(catalogCount, countWhileSseUp);

    // 断开 SSE 并暂时拒绝重连，验证回退到 2 秒轮询
    rejectSse = true;
    await heldStream?.close();
    await Future<void>.delayed(const Duration(milliseconds: 2500));
    final countDuringFallback = catalogCount;
    expect(countDuringFallback, greaterThan(countWhileSseUp));

    // 允许 SSE 恢复，验证恢复后停止 2 秒轮询
    rejectSse = false;
    await secondSseOpened.future.timeout(const Duration(seconds: 6));
    await Future<void>.delayed(const Duration(milliseconds: 300));
    final countAfterRecover = catalogCount;
    await Future<void>.delayed(const Duration(milliseconds: 2400));
    expect(catalogCount, countAfterRecover);

    await app.disconnect();
    app.dispose();
    await server.close(force: true);
  });
}
