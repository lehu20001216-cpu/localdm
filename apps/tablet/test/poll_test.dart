import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 模拟电脑上的平板服务：只给轮询用到的几个接口。
class FakePc {
  String storyState = 'Ready';
  String title = '甲';
  int generation = 0;
  String? mine; // 本设备在电脑上持有的角色
  bool bookFails = false;
  String sessionId = 's1';
  List<Map<String, Object?>> messages = [];

  http.Response _json(Object body, [int status = 200]) => http.Response.bytes(utf8.encode(jsonEncode(body)), status);

  Future<http.Response> handle(http.Request r) async {
    switch (r.url.path) {
      case '/tablet/catalog':
        return _json({
          'storyTitle': title,
          'storyState': storyState,
          'generation': generation,
          'roles': [
            {'roleId': 'role-1', 'displayName': '一'},
            {'roleId': 'role-2', 'displayName': '二'},
          ],
          'cards': [],
          'claimedRoles': [if (mine != null) mine],
          'mine': mine ?? '',
        });
      case '/tablet/claim':
        mine = r.url.queryParameters['roleId'];
        return _json({'claimed': true});
      case '/tablet/role/book':
        if (bookFails) throw http.ClientException('超时');
        if (mine == null) return http.Response('', 404);
        return _json({'roleId': mine, 'storyTitle': title, 'chapters': [], 'sourcePageCount': 3, 'handbookPageCount': 0, 'openedPages': 0});
      case '/tablet/public':
        final after = int.parse(r.url.queryParameters['after'] ?? '0');
        final fresh = messages.where((m) => (m['sequence'] as int) > after).toList();
        return _json({'sessionId': sessionId, 'messages': fresh, 'nextSequence': messages.length, 'host': {'busy': false, 'speaking': false}});
      default:
        return http.Response('', 404);
    }
  }

  void say(String text) => messages.add({'sequence': messages.length + 1, 'author': 'Host', 'kind': 'HostReply', 'text': text, 'createdAt': '2026-11-13T10:00:00Z'});
}

Future<AppState> connectTo(FakePc pc) async {
  final state = AppState();
  await state.load();
  await state.connect('pc:5188');
  addTearDown(state.disconnect);
  state.api = TabletApi(Uri.parse('http://pc:5188/'), 'device-0123456789abcdef', MockClient(pc.handle));
  await state.poll();
  return state;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('电脑没开剧本时等；开了剧本、没认领就去选角色', () async {
    final pc = FakePc()..storyState = 'None';
    final state = await connectTo(pc);
    expect(state.stage, Stage.waitingStory);
    expect(state.online, isTrue);
    pc.storyState = 'Ready';
    await state.poll();
    expect(state.stage, Stage.pickRole);
  });

  test('App 重开时电脑还记着认领，直接回到阅读页', () async {
    final state = await connectTo(FakePc()..mine = 'role-2');
    expect(state.stage, Stage.inGame);
    expect(state.myRoleId, 'role-2');
  });

  test('电脑上释放了角色，平板退回选角色', () async {
    final pc = FakePc()..mine = 'role-1';
    final state = await connectTo(pc);
    pc.mine = null;
    await state.poll();
    expect(state.stage, Stage.pickRole);
    expect(state.myRoleId, isNull);
  });

  test('重新开始本局：旧对话清掉，没认领就回选角色', () async {
    final pc = FakePc()..mine = 'role-1';
    final state = await connectTo(pc);
    pc.say('欢迎');
    await state.poll();
    expect(state.messages.map((m) => m.text), ['欢迎']);
    pc
      ..generation = 1
      ..mine = null
      ..messages = [];
    await state.poll();
    expect(state.stage, Stage.pickRole);
    expect(state.messages, isEmpty);
  });

  test('认领到一半断网：给出原因，自己的角色在选角页仍能再点', () async {
    final pc = FakePc();
    final state = await connectTo(pc);
    pc.bookFails = true;
    expect(await state.claim('role-1'), '没连上电脑，请再点一次');
    expect(state.stage, Stage.pickRole);
    await state.poll();
    expect(state.stage, Stage.pickRole);
    expect(state.ownsOrFree('role-1'), isTrue);
    expect(state.ownsOrFree('role-2'), isTrue);
    pc.bookFails = false;
    expect(await state.claim('role-1'), isNull);
    expect(state.stage, Stage.inGame);
  });
}
