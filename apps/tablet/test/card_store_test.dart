import 'dart:convert';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/card_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 电脑上的平板服务：两张已放出的卡（一张双面）、一张未放出的卡；记录每次卡图请求。
class _CardPc {
  final cardRequests = <String>[];
  String hashA = 'aaa';
  bool cardsFail = false;
  bool emptyCatalog = false;

  http.Response _json(Object body) => http.Response.bytes(utf8.encode(jsonEncode(body)), 200);

  Future<http.Response> handle(http.Request r) async {
    final path = r.url.path;
    if (path == '/tablet/catalog') {
      return _json({
        'storyTitle': '测试本',
        'storyState': 'Ready',
        'generation': 0,
        'roles': [
          {'roleId': 'role-1', 'displayName': '一'},
        ],
        'cards': emptyCatalog ? [] : [
          {'cardId': 'a', 'displayName': 'A', 'groupName': 'g', 'sourceOrder': 1, 'isAvailable': true, 'hasBack': true, 'frontHash': hashA, 'backHash': 'aaa-back'},
          {'cardId': 'b', 'displayName': 'B', 'groupName': 'g', 'sourceOrder': 2, 'isAvailable': true, 'frontHash': 'bbb'},
          {'cardId': 'c', 'displayName': 'C', 'groupName': 'h', 'sourceOrder': 1, 'isAvailable': false, 'frontHash': 'ccc'},
        ],
        'claimedRoles': [],
        'mine': '',
      });
    }
    if (path.startsWith('/tablet/cards/')) {
      cardRequests.add(path);
      if (cardsFail) throw http.ClientException('断网');
      return http.Response.bytes(utf8.encode('img:$path'), 200, headers: {'content-type': 'image/png'});
    }
    return http.Response('', 404);
  }
}

Future<AppState> _connect(_CardPc pc, String dir) async {
  final state = AppState()..cardStore = CardStore.at(dir);
  await state.load();
  await state.connect('pc:5188');
  addTearDown(state.disconnect);
  state.api = TabletApi(Uri.parse('http://pc:5188/'), 'device-0123456789abcdef', MockClient(pc.handle));
  return state;
}

/// 等后台卡片准备跑完：进度到头且不再有新请求。
Future<void> _settle(AppState state) async {
  for (var i = 0; i < 50 && (state.cardsToPrepare == 0 || state.cardsPrepared < state.cardsToPrepare); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
  await Future<void>.delayed(const Duration(milliseconds: 20));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('cards-'));
  tearDown(() => dir.deleteSync(recursive: true));

  test('一连上就把已放出的卡面全部存到平板，未放出的不下；进度走到头', () async {
    final pc = _CardPc();
    final state = await _connect(pc, dir.path);
    final progress = <int>[];
    state.addListener(() => progress.add(state.cardsPrepared));
    await state.poll();
    await _settle(state);

    expect(pc.cardRequests.toSet(), {'/tablet/cards/a/front', '/tablet/cards/a/back', '/tablet/cards/b/front'});
    expect(state.cardsToPrepare, 3);
    expect(state.cardsPrepared, 3);
    expect(progress.first, 0, reason: '先报出 0/3，再往上走');
    expect(state.cardImage('a', 'back'), isA<FileImage>());
    expect(state.localCardUrl('/tablet/cards/a/front'), startsWith('file://'));
    expect(state.localCardUrl('/tablet/cards/c/front'), isNull);
  });

  test('App 重启后直接读本地，不再向电脑要卡图；卡面换了才重下，旧文件删掉', () async {
    final pc = _CardPc();
    final first = await _connect(pc, dir.path);
    await first.poll();
    await _settle(first);
    pc.cardRequests.clear();

    final restarted = await _connect(pc, dir.path);
    await restarted.poll();
    await _settle(restarted);
    expect(pc.cardRequests, isEmpty);
    expect(restarted.cardsPrepared, 3);
    expect(restarted.cardImage('b', 'front'), isA<FileImage>());

    pc.hashA = 'aaa2';
    await restarted.poll();
    await _settle(restarted);
    expect(pc.cardRequests, ['/tablet/cards/a/front']);
    expect(dir.listSync().length, 3, reason: '旧版 A 正面被清掉');
  });

  test('电脑暂时没开剧本（目录为空）时不删已存的卡', () async {
    final pc = _CardPc();
    final state = await _connect(pc, dir.path);
    await state.poll();
    await _settle(state);
    pc.emptyCatalog = true;
    await state.poll();
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(dir.listSync().length, 3);
  });

  test('下载失败不算准备好，下次轮询补上；失败时看卡照旧走网络', () async {
    final pc = _CardPc()..cardsFail = true;
    final state = await _connect(pc, dir.path);
    await state.poll();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(state.cardsPrepared, 0);
    expect(state.cardImage('a', 'front'), isNot(isA<FileImage>()));

    pc.cardsFail = false;
    await state.poll();
    await _settle(state);
    expect(state.cardsPrepared, 3);
    expect(dir.listSync().where((f) => f.path.endsWith('.part')), isEmpty);
  });
}
