import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('I007 连续两次轮询失败不能误报断线，第三次才离线', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    app.api = TabletApi(
      Uri.parse('http://pc:5188/'),
      'synthetic-device',
      MockClient((_) async => http.Response('unavailable', 503)),
    );
    expect(app.online, isTrue);
    await app.poll();
    expect(app.online, isTrue);
    await app.poll();
    expect(app.online, isTrue);
    await app.poll();
    expect(app.online, isFalse);
  });

  testWidgets('I018 远端共享 seen 更新不能覆盖本机 showBack', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    await app.recordCardView('card-1', showBack: true);
    expect(app.cardView('card-1').showBack, isTrue);
    app.api = TabletApi(
      Uri.parse('http://pc:5188/'),
      'synthetic-device',
      MockClient((req) async => http.Response(
        jsonEncode({
          'storyTitle': '合成对局',
          'storyState': 'Ready',
          'generation': 0,
          'sessionId': 'synthetic-session',
          'roles': [{'roleId': 'r1', 'displayName': '合成角色'}],
          'cards': [
            {'cardId': 'card-1', 'displayName': '合成卡',
             'groupName': '合成组', 'sourceOrder': 1,
             'isAvailable': true, 'hasBack': true}
          ],
          'claimedRoles': <String>[],
          'cardViews': {
            'card-1': {'seen': true, 'version': 1}
          }
        }),
        200,
      )),
    );
    await app.poll();
    expect(app.cardView('card-1').seen, isTrue);
    expect(app.cardView('card-1').showBack, isTrue);
  });

  test('I014 人物介绍模型支持可选公开说明且兼容旧包', () {
    final old = Role.fromJson({'roleId': 'r0', 'displayName': '旧角色'});
    final newRole = Role.fromJson({
      'roleId': 'r1', 'displayName': '新角色',
      'publicDescription': '公开合成人物简介',
      'publicImageUrl': '/tablet/roles/r1/introduction/image',
    });
    expect(old.publicDescription, isNull);
    expect(old.publicImageUrl, isNull);
    expect(newRole.publicDescription, '公开合成人物简介');
    expect(newRole.publicImageUrl, '/tablet/roles/r1/introduction/image');
  });
}
