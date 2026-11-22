import 'dart:async';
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
  int handbookPageCount = 0;
  String sessionId = 's1';
  bool hostBusy = false;
  bool hostSpeaking = false;
  String phaseTitle = '第一幕';
  int phaseIndex = 1;
  int phaseCount = 3;
  List<Map<String, Object?>> messages = [];
  Completer<http.Response>? pendingCatalog;
  Completer<http.Response>? pendingClaim;

  http.Response _json(Object body, [int status = 200]) => http.Response.bytes(utf8.encode(jsonEncode(body)), status);

  Future<http.Response> handle(http.Request r) async {
    switch (r.url.path) {
      case '/tablet/catalog':
        if (pendingCatalog != null) return pendingCatalog!.future;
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
        if (pendingClaim != null) return pendingClaim!.future;
        mine = r.url.queryParameters['roleId'];
        return _json({'claimed': true});
      case '/tablet/role/book':
        if (bookFails) throw http.ClientException('超时');
        if (mine == null) return http.Response('', 404);
        return _json({'roleId': mine, 'storyTitle': title, 'chapters': [], 'sourcePageCount': 3, 'handbookPageCount': handbookPageCount, 'openedPages': 0});
      case '/tablet/public':
        final after = int.parse(r.url.queryParameters['after'] ?? '0');
        final fresh = messages.where((m) => (m['sequence'] as int) > after).toList();
        return _json({'sessionId': sessionId, 'messages': fresh, 'nextSequence': messages.length, 'host': {'busy': hostBusy, 'speaking': hostSpeaking}});
      case '/tablet/ui':
        return _json({
          'phaseTitle': phaseTitle,
          'phaseIndex': phaseIndex,
          'phaseCount': phaseCount,
          'hint': null,
          'phases': [],
          'controlsNote': '由主持人在电脑上操作',
          'pendingMaterialCount': 0,
          'releasedMaterialCount': 0,
        });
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

  test('旧连接 poll 挂起时不阻塞新连接 poll；disconnect 后晚到 poll 不写回状态', () async {
    final oldPc = FakePc()..mine = 'role-1';
    final state = await connectTo(oldPc);

    final gate = Completer<http.Response>();
    oldPc.pendingCatalog = gate;
    final oldPoll = state.poll(); // 挂在旧连接上
    await pumpEventQueue();

    // 换新电脑：旧连接还在挂起，新连接的 poll 应能立刻完成而不被旧 _polling 阻塞
    final newPc = FakePc()
      ..title = '新剧本'
      ..mine = 'role-2';
    await state.connect('new-pc:5188');
    state.api = TabletApi(Uri.parse('http://new-pc:5188/'), 'device-0123456789abcdef', MockClient(newPc.handle));
    await state.poll();
    expect(state.stage, Stage.inGame);
    expect(state.myRoleId, 'role-2');
    expect(state.catalog.storyTitle, '新剧本');

    // 此时旧请求超时/返回，不能污染新连接状态
    gate.complete(http.Response('', 500));
    await oldPoll;
    expect(state.stage, Stage.inGame);
    expect(state.myRoleId, 'role-2');

    // 断开连接后，即便有晚到的 poll 响应也不再切回游戏态
    final lateGate = Completer<http.Response>();
    newPc.pendingCatalog = lateGate;
    final latePoll = state.poll();
    await pumpEventQueue();
    await state.disconnect();
    lateGate.complete(http.Response('', 500));
    await latePoll;
    expect(state.stage, Stage.connect);
    expect(state.api, isNull);
  });

  test('切本或重开局 _loadBook 断网失败时不残留旧本，恢复网络后补拉新本', () async {
    final pc = FakePc()
      ..title = '旧本'
      ..mine = 'role-1';
    final state = await connectTo(pc);
    expect(state.book.storyTitle, '旧本');

    pc
      ..title = '新本'
      ..bookFails = true;
    // 模拟服务采用内存 MockClient；不能把重试连接换成真实的 pc:5188 TCP 连接。
    state.serverAddress = '';
    await state.poll();
    expect(state.online, isTrue, reason: '第一次完整轮询失败不能误报已建立的连接断开');
    await state.poll();
    expect(state.online, isTrue, reason: '第二次完整轮询失败仍保持在线');
    await state.poll();
    expect(state.online, isFalse, reason: '连续第三次失败才显示断线');

    // 网络恢复后，即使 catalog.storyTitle 与上一轮相同，也应补拉新本
    pc.bookFails = false;
    await state.poll();
    expect(state.online, isTrue);
    expect(state.reconnectAttempt, 0);
    expect(state.book.storyTitle, '新本');
  });

  test('release() 完整清理状态；sessionId 变更不跳过 ui 与 host 状态更新', () async {
    final pc = FakePc()
      ..mine = 'role-1'
      ..handbookPageCount = 4;
    final state = await connectTo(pc);
    pc.say('主持回复');
    await state.poll();
    state.select(Section.handbook);
    state.setHandbookPage(3);
    state.saveTextOffset(500);
    state.addHostMessage('额外消息');
    expect(state.unreadTalk, greaterThan(0));

    // sessionId 变更且 _nextSequence != 0 时，仍应更新 ui、hostBusy、hostSpeaking 并清 unreadTalk
    pc
      ..sessionId = 's2'
      ..hostBusy = true
      ..hostSpeaking = true
      ..phaseTitle = '第二幕'
      ..phaseIndex = 2
      ..phaseCount = 4;
    await state.poll();
    expect(state.unreadTalk, 0);
    expect(state.hostBusy, isTrue);
    expect(state.hostSpeaking, isTrue);
    expect(state.ui.phaseTitle, '第二幕');
    expect(state.ui.phaseIndex, 2);

    // release() 清理全部对局态
    state.release();
    expect(state.stage, Stage.pickRole);
    expect(state.myRoleId, isNull);
    expect(state.section, Section.book);
    expect(state.handbookPage, 1);
    expect(state.textOffset, 0);
    expect(state.messages, isEmpty);
    expect(state.unreadTalk, 0);
    expect(state.hostBusy, isFalse);
    expect(state.hostSpeaking, isFalse);
    expect(state.ui.phaseTitle, '等待开局');
  });

  test('_loadBook 与 _leaveRole 会 clamp/重置 handbookPage 防止 Slider 越界', () async {
    final pc = FakePc()
      ..mine = 'role-1'
      ..handbookPageCount = 5;
    final state = await connectTo(pc);
    state.setHandbookPage(5);
    expect(state.handbookPage, 5);

    // 换到只有 2 页手册的新本
    pc
      ..title = '短手册本'
      ..handbookPageCount = 2;
    await state.poll();
    expect(state.handbookPage, 2);

    // 释放角色后回到 1
    pc.mine = null;
    await state.poll();
    expect(state.handbookPage, 1);
  });

  test('claim() await 后校验 identical(api, this.api)，断开后晚到认领不拉回 inGame', () async {
    final pc = FakePc();
    final state = await connectTo(pc);
    final gate = Completer<http.Response>();
    pc.pendingClaim = gate;

    final claiming = state.claim('role-1');
    await pumpEventQueue();
    await state.disconnect();
    gate.complete(http.Response('{"claimed":true}', 200));
    await claiming;

    expect(state.stage, Stage.connect);
    expect(state.myRoleId, isNull);
  });

  test('connect() 同步切到等待页，首帧不挂扫码页', () async {
    final state = AppState();
    await state.load();
    final connecting = state.connect('pc:5188');
    expect(state.stage, Stage.waitingStory);
    expect(state.online, isFalse);
    await state.disconnect();
    await connecting;
  });

  test('TabletApi.close() 与 AppState.dispose() 关闭底层 client', () async {
    var closed = false;
    final inner = MockClient((_) async => http.Response('', 404));
    final trackingClient = _TrackingClient(inner, () => closed = true);
    final state = AppState();
    await state.load();
    state.api = TabletApi(Uri.parse('http://pc:5188/'), 'device', trackingClient);
    state.dispose();
    expect(closed, isTrue);
    expect(state.api, isNull);
  });
}

class _TrackingClient extends http.BaseClient {
  _TrackingClient(this._inner, this._onClose);
  final http.Client _inner;
  final void Function() _onClose;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => _inner.send(request);

  @override
  void close() {
    _onClose();
    _inner.close();
  }
}
