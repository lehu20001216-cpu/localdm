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

    // 建立与真实轮询一致的有效对局：原先的 mock 把 catalog 当成所有接口响应，
    // 且伪造了不同的剧本标题与未认领状态，会触发 _loadBook/离开角色，混淆本机翻面与换局清理。
    app.stage = Stage.inGame;
    app.myRoleId = 'role-1';
    final title = app.catalog.storyTitle;
    const serverViews = {
      'card-1': {'seen': true, 'showBack': false, 'version': 1},
    };
    app.api = TabletApi(
      Uri.parse('http://pc:5188/'),
      'synthetic-device',
      MockClient((req) async {
        final payload = switch (req.url.path) {
          '/tablet/catalog' => {
              'storyTitle': title,
              'storyState': 'Ready',
              'generation': 0,
              'sessionId': 'synthetic-session',
              'roles': [
                {'roleId': 'role-1', 'displayName': '合成角色'},
              ],
              'cards': [
                {
                  'cardId': 'card-1', 'displayName': '合成卡',
                  'groupName': '合成组', 'sourceOrder': 1,
                  'isAvailable': true, 'hasBack': true,
                },
              ],
              'claimedRoles': ['role-1'],
              'mine': 'role-1',
              'cardViews': serverViews,
            },
          '/tablet/public' => {
              'sessionId': 'synthetic-session',
              'messages': <Object>[],
              'nextSequence': 0,
              'host': {'busy': false, 'speaking': false},
              'cardViews': serverViews,
            },
          '/tablet/ui' => {
              'sessionId': 'synthetic-session',
              'phaseTitle': '合成阶段',
              'phaseIndex': 1,
              'phaseCount': 1,
              'hint': null,
              'phases': <Object>[],
              'controlsNote': '合成提示',
              'pendingMaterialCount': 0,
              'releasedMaterialCount': 0,
            },
          _ => null,
        };
        return payload == null
            ? http.Response('', 404)
            : http.Response.bytes(
                utf8.encode(jsonEncode(payload)),
                200,
                headers: {'content-type': 'application/json; charset=utf-8'},
              );
      }),
    );
    await tester.runAsync(app.poll);
    expect(app.debugLastPollError, isNull,
        reason: '完整轮询必须成功；异常：${app.debugLastPollError}');
    expect(app.sessionId, 'synthetic-session');
    expect(app.stage, Stage.inGame);
    expect(app.online, isTrue);
    expect(app.cardView('card-1').seen, isTrue, reason: '共享已看状态必须与服务端同步');
    expect(app.cardView('card-1').showBack, isTrue,
        reason: '服务端即使返回旧版 showBack=false，也不得覆盖本机朝向');
    expect(app.cardView('card-1').version, 1);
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
