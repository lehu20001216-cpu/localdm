import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/cards.dart';
import 'package:localdm_tablet/screens/sheets.dart';
import 'package:localdm_tablet/screens/talk.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 构造精确尺寸的真实 RGBA PNG 字节，用于在无文件依赖的 widget 测试里复现竖长裁剪卡。
Uint8List _makeSolidPng(int width, int height) {
  Uint8List chunk(String type, List<int> data) {
    final typeBytes = ascii.encode(type);
    final payload = BytesBuilder()
      ..add(typeBytes)
      ..add(data);
    final body = payload.toBytes();
    final crc = _crc32(body);
    final out = BytesBuilder()
      ..add(_uint32be(data.length))
      ..add(body)
      ..add(_uint32be(crc));
    return out.toBytes();
  }

  final rawRows = BytesBuilder();
  final row = Uint8List(1 + width * 4);
  for (var x = 0; x < width; x++) {
    row[1 + x * 4] = 0xD8;
    row[1 + x * 4 + 1] = 0xC8;
    row[1 + x * 4 + 2] = 0xB0;
    row[1 + x * 4 + 3] = 0xFF;
  }
  for (var y = 0; y < height; y++) {
    rawRows.add(row);
  }
  final ihdr = BytesBuilder()
    ..add(_uint32be(width))
    ..add(_uint32be(height))
    ..addByte(8) // bit depth
    ..addByte(6) // RGBA
    ..addByte(0)
    ..addByte(0)
    ..addByte(0);

  return (BytesBuilder()
        ..add(const [137, 80, 78, 71, 13, 10, 26, 10])
        ..add(chunk('IHDR', ihdr.toBytes()))
        ..add(chunk('IDAT', zlib.encode(rawRows.toBytes())))
        ..add(chunk('IEND', const [])))
      .toBytes();
}

List<int> _uint32be(int value) => [
      (value >> 24) & 0xFF,
      (value >> 16) & 0xFF,
      (value >> 8) & 0xFF,
      value & 0xFF,
    ];

int _crc32(List<int> bytes) {
  var crc = 0xFFFFFFFF;
  for (final b in bytes) {
    crc ^= b;
    for (var i = 0; i < 8; i++) {
      final mask = -(crc & 1);
      crc = (crc >> 1) ^ (0xEDB88320 & mask);
    }
  }
  return (~crc) & 0xFFFFFFFF;
}

http.Response _json(Object body, [int status = 200]) => http.Response.bytes(
      utf8.encode(jsonEncode(body)),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

class _FakeCardServer {
  final Map<String, Map<String, dynamic>> cardViews = {};
  final List<({String cardId, Map<String, dynamic> body})> viewPosts = [];
  Future<http.Response> Function(String cardId, Map<String, dynamic> body)? viewOverride;
  late final Uint8List portraitPng = _makeSolidPng(460, 720);
  late final Uint8List landscapePng = _makeSolidPng(996, 648);
  String sessionId = 's1';
  int generation = 0;
  final List<Map<String, dynamic>> cards = [
    {
      'cardId': 'card-1',
      'displayName': '双面物证',
      'label': '双面物证',
      'groupName': '一楼',
      'sourceOrder': 1,
      'isAvailable': true,
      'hasBack': true,
    },
    {
      'cardId': 'card-crop',
      'displayName': '竖长裁剪卡',
      'label': '竖长裁剪卡',
      'groupName': '裁剪组',
      'sourceOrder': 1,
      'isAvailable': true,
      'hasBack': false,
    },
  ];

  Future<http.Response> handle(http.Request req) async {
    final p = req.url.path;
    final viewMatch = RegExp(r'^/tablet/cards/([^/]+)/view$').firstMatch(p);
    if (req.method == 'POST' && viewMatch != null) {
      final cardId = Uri.decodeComponent(viewMatch.group(1)!);
      final raw = jsonDecode(req.body.isEmpty ? '{}' : req.body) as Map<String, dynamic>;
      viewPosts.add((cardId: cardId, body: raw));
      if (viewOverride != null) {
        return await viewOverride!(cardId, raw);
      }
      final card = cards.where((c) => c['cardId'] == cardId).firstOrNull;
      if (card == null) return _json({'ok': false}, 404);
      final prev = cardViews[cardId];
      final showBack = (card['hasBack'] == true) && ((raw['showBack'] as bool?) ?? (prev?['showBack'] as bool? ?? false));
      final nextVer = ((prev?['version'] as int?) ?? 0) + 1;
      final seen = (raw['seen'] as bool?) ?? (prev?['seen'] as bool? ?? false);
      final next = {'seen': seen, 'showBack': showBack, 'version': nextVer};
      cardViews[cardId] = next;
      return _json(next);
    }
    if (p == '/tablet/catalog') {
      return _json({
        'storyTitle': '测试剧本',
        'storyState': 'Ready',
        'generation': generation,
        'roles': [
          {'roleId': 'role-1', 'displayName': '甲'},
          {'roleId': 'role-2', 'displayName': '乙'},
        ],
        'cards': cards,
        'claimedRoles': ['role-1'],
        'mine': 'role-1',
        'cardViews': cardViews,
      });
    }
    if (p == '/tablet/role/book') {
      return _json({
        'roleId': 'role-1',
        'storyTitle': '测试剧本',
        'sourcePageCount': 1,
        'handbookPageCount': 0,
        'openedPages': 0,
        'chapters': const [],
      });
    }
    if (p == '/tablet/role/progress') return http.Response('', 404);
    if (p == '/tablet/public') {
      return _json({
        'sessionId': sessionId,
        'generation': generation,
        'phase': {'id': 'p1', 'title': '搜证'},
        'messages': const [],
        'nextSequence': 0,
        'host': {'busy': false, 'speaking': false},
        'cardViews': cardViews,
      });
    }
    if (p == '/tablet/ui') return http.Response('', 404);
    if (p == '/tablet/cards/card-crop/front') {
      return http.Response.bytes(portraitPng, 200, headers: {'content-type': 'image/png'});
    }
    if (p == '/tablet/cards/card-1/front' || p == '/tablet/cards/card-1/back') {
      return http.Response.bytes(landscapePng, 200, headers: {'content-type': 'image/png'});
    }
    return http.Response('not found: $p', 404);
  }
}

class _FakeTabletApi extends TabletApi {
  _FakeTabletApi(this.pc)
      : super(Uri.parse('http://pc:5188/'), 'device-0123456789abcdef', MockClient(pc.handle));
  final _FakeCardServer pc;

  @override
  ImageProvider image(String path) {
    final clean = path.split('?').first;
    if (clean == '/tablet/cards/card-crop/front') {
      return MemoryImage(pc.portraitPng);
    }
    return MemoryImage(pc.landscapePng);
  }
}

Future<AppState> _connectedState(WidgetTester tester, _FakeCardServer pc) async {
  SharedPreferences.setMockInitialValues({});
  final state = AppState();
  addTearDown(state.dispose);
  await tester.runAsync(() async {
    await state.load();
    state.api = _FakeTabletApi(pc);
    await state.poll();
  });
  return state;
}

Widget _wrap(AppState state, Widget child) => AppScope(
      state: state,
      child: MaterialApp(home: Scaffold(body: child)),
    );

Future<void> _settleImages(WidgetTester tester) async {
  await tester.pump();
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 350));
}

void main() {
  testWidgets('#1 主持人回复与快捷发言浮层把 **加粗** 渲染为粗体而非显示星号，并保留算式', (tester) async {
    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);
    state.addHostMessage('请重点核对**密室钥匙**，算式 2 * 3 = 6 与标识 card_1。');

    await tester.pumpWidget(_wrap(state, const TalkScreen()));
    await tester.pumpAndSettle();

    final hostTexts = tester.widgetList<RichText>(find.byType(RichText)).map((r) => r.text).toList();
    final renderedSpans = <InlineSpan>[];
    var foundHostPlain = '';
    for (final root in hostTexts) {
      final plain = root.toPlainText();
      if (plain.contains('密室钥匙')) {
        foundHostPlain = plain;
        root.visitChildren((span) {
          renderedSpans.add(span);
          return true;
        });
        break;
      }
    }

    expect(foundHostPlain, isNotEmpty);
    expect(foundHostPlain, isNot(contains('**')));
    expect(foundHostPlain, contains('2 * 3 = 6'));
    expect(foundHostPlain, contains('card_1'));
    expect(
      renderedSpans.any((s) => s is TextSpan && s.toPlainText() == '密室钥匙' && (s.style?.fontWeight?.value ?? 0) >= FontWeight.w600.value),
      isTrue,
      reason: 'TalkScreen 里的 **密室钥匙** 应渲染成粗体 TextSpan',
    );

    // 快捷发言浮层最近回复同样不应显示原始 **。
    await tester.pumpWidget(_wrap(
      state,
      Builder(
        builder: (context) => ElevatedButton(
          onPressed: () => showSaySheet(context),
          child: const Text('说'),
        ),
      ),
    ));
    await tester.tap(find.text('说'));
    await tester.pumpAndSettle();

    final sheetPlains = tester.widgetList<RichText>(find.byType(RichText)).map((r) => r.text.toPlainText()).toList();
    expect(sheetPlains.any((t) => t.contains('密室钥匙') && !t.contains('**')), isTrue);
  });

  testWidgets('#3 翻开线索卡后记住正反面并全桌同步已看过标记', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    await tester.pumpWidget(_wrap(state, const CardsScreen()));
    await _settleImages(tester);

    // 先点卡墙上的卡片，再点翻到背面；点卡本身不自动标已看过，手动点「标记已看过」后全桌同步。
    await tester.tap(find.text('双面物证').first);
    await _settleImages(tester);
    await tester.tap(find.text('翻到背面'));
    await _settleImages(tester);

    expect(find.text('看正面'), findsOneWidget);
    expect(find.text('已看过'), findsNothing);
    expect(pc.cardViews['card-1']?['showBack'], isTrue);
    expect(pc.cardViews['card-1']?['seen'], isFalse);

    await tester.tap(find.text('标记已看过'));
    await _settleImages(tester);
    expect(find.text('已看过'), findsOneWidget);
    expect(find.text('取消已看过'), findsOneWidget);
    expect(pc.cardViews['card-1']?['seen'], isTrue);

    // 离开线索卡页再回来：必须仍停在背面并保留已看过标记。
    await tester.pumpWidget(_wrap(state, const SizedBox()));
    await _settleImages(tester);
    await tester.pumpWidget(_wrap(state, const CardsScreen()));
    await _settleImages(tester);

    expect(find.text('看正面'), findsOneWidget);
    expect(find.text('已看过'), findsOneWidget);

    // 另一台平板通过轮询拿到全桌共享状态：卡墙与默认卡片也同步呈现已看过与背面，且可手动取消。
    final other = await _connectedState(tester, pc);
    await tester.pumpWidget(_wrap(other, const CardsScreen()));
    await _settleImages(tester);

    expect(find.text('看正面'), findsOneWidget);
    expect(find.text('已看过'), findsOneWidget);
    await tester.tap(find.text('取消已看过'));
    await _settleImages(tester);
    expect(find.text('已看过'), findsNothing);
    expect(find.text('标记已看过'), findsOneWidget);
    expect(pc.cardViews['card-1']?['seen'], isFalse);
  });

  testWidgets('#8 横屏宽屏下点击右侧卡片详情可打开全屏大图查看器', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    await tester.pumpWidget(_wrap(state, const CardsScreen()));
    await _settleImages(tester);

    expect(find.byType(CardViewer), findsNothing);
    await tester.tap(find.byType(FlipCard));
    await _settleImages(tester);

    expect(find.byType(CardViewer), findsOneWidget);
  });

  testWidgets('#9 竖长裁剪线索卡放大后可上下拖动查看，且不触发下滑关闭；1倍时仍可下滑关闭', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);
    final cropCard = state.catalog.cards.firstWhere((c) => c.cardId == 'card-crop');

    await tester.pumpWidget(_wrap(
      state,
      Builder(
        builder: (context) => ElevatedButton(
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => CardViewer(card: cropCard)),
          ),
          child: const Text('打开竖卡'),
        ),
      ),
    ));
    await tester.tap(find.text('打开竖卡'));
    await _settleImages(tester);

    final viewerFinder = find.byType(InteractiveViewer);
    expect(viewerFinder, findsOneWidget);
    final iv = tester.widget<InteractiveViewer>(viewerFinder);
    final controller = iv.transformationController;
    expect(controller, isNotNull, reason: '需要可监听的 TransformationController 来协同屏蔽外层下滑关闭');

    // 通过缩放手柄/双指缩放把图片放大到 2.5 倍。
    final center = tester.getCenter(viewerFinder);
    final p1 = await tester.startGesture(center - const Offset(0, 40));
    final p2 = await tester.startGesture(center + const Offset(0, 40));
    await tester.pump();
    await p1.moveBy(const Offset(0, -120));
    await p2.moveBy(const Offset(0, 120));
    await _settleImages(tester);
    await p1.up();
    await p2.up();
    await _settleImages(tester);

    final scaleAfterPinch = controller!.value.getMaxScaleOnAxis();
    expect(scaleAfterPinch, greaterThan(1.5), reason: '双指张开应放大竖卡，实际倍率 $scaleAfterPinch');

    final yBeforeDrag = controller.value.getTranslation().y;
    await tester.drag(viewerFinder, const Offset(0, -160));
    await _settleImages(tester);

    // 放大状态下竖向拖动不能关闭 CardViewer，且必须实际移动视口。
    expect(find.byType(CardViewer), findsOneWidget);
    final yAfterDrag = controller.value.getTranslation().y;
    expect((yAfterDrag - yBeforeDrag).abs(), greaterThan(20), reason: '放大后竖向拖动应移动画面，而不是原地卡住或关闭');

    // 恢复到 1 倍后再快速下滑，仍应支持关闭查看器。
    controller.value = Matrix4.identity();
    await _settleImages(tester);
    await tester.drag(viewerFinder, const Offset(0, 260));
    await tester.pumpAndSettle();
    expect(find.byType(CardViewer), findsNothing);
  });

  testWidgets('F-007 连续快翻正反面时，旧请求晚返回不能覆盖最新操作意图', (tester) async {
    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    final pending = <({Completer<http.Response> gate, Map<String, dynamic> body})>[];
    var serverShowBack = false;
    var serverVer = 0;
    pc.viewOverride = (cardId, body) {
      final gate = Completer<http.Response>();
      pending.add((gate: gate, body: body));
      return gate.future;
    };

    await tester.runAsync(() async {
      final f1 = state.recordCardView('card-1', showBack: true);
      final f2 = state.recordCardView('card-1', showBack: false);
      await Future<void>.delayed(Duration.zero);

      if (pending.length >= 2) {
        // 未修复的并发实现会同时放出 2 个请求：故意让第 2 个先返回，第 1 个最后返回以复现乱序覆盖。
        final p1 = pending[0];
        final p2 = pending[1];
        serverVer++;
        serverShowBack = p2.body['showBack'] == true;
        p2.gate.complete(_json({'seen': true, 'showBack': serverShowBack, 'version': serverVer}));
        await f2;
        serverVer++;
        serverShowBack = p1.body['showBack'] == true;
        p1.gate.complete(_json({'seen': true, 'showBack': serverShowBack, 'version': serverVer}));
        await f1;
      } else {
        // 串行合并队列：第 1 个完成前不会发第 2 个，且旧响应不会覆盖更新的本地意图。
        final p1 = pending[0];
        serverVer++;
        serverShowBack = p1.body['showBack'] == true;
        p1.gate.complete(_json({'seen': true, 'showBack': serverShowBack, 'version': serverVer}));
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(state.cardView('card-1').showBack, isFalse, reason: '旧请求的响应不能回写覆盖本地最新的正面意图');
        if (pending.length > 1) {
          final p2 = pending[1];
          serverVer++;
          serverShowBack = p2.body['showBack'] == true;
          p2.gate.complete(_json({'seen': true, 'showBack': serverShowBack, 'version': serverVer}));
        }
        await Future.wait([f1, f2]);
      }
    });

    expect(state.cardView('card-1').showBack, isFalse);
    expect(serverShowBack, isFalse);
  });

  testWidgets('F-008 进入线索页或点卡片不自动标已看过，必须点按钮手动切换', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    await tester.pumpWidget(_wrap(state, const CardsScreen()));
    await _settleImages(tester);

    expect(state.cardView('card-1').seen, isFalse);
    expect(state.cardView('card-crop').seen, isFalse);
    expect(find.text('已看过'), findsNothing);
    expect(pc.cardViews, isEmpty);

    await tester.tap(find.text('标记已看过'));
    await _settleImages(tester);
    expect(state.cardView('card-1').seen, isTrue);
    expect(find.text('已看过'), findsOneWidget);
    expect(pc.cardViews['card-1']?['seen'], isTrue);
  });

  testWidgets('F-009 服务器拒绝卡片更新后应回滚乐观状态，且后续轮询清理服务端不存在的旧记录', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    // 模拟其它途径先存在过一个陈旧本地条目，以及即将被服务器 409 拒绝的新操作。
    pc.cardViews['card-1'] = {'seen': true, 'showBack': false, 'version': 1};
    await tester.runAsync(state.poll);
    expect(state.cardView('card-1').seen, isTrue);

    pc.viewOverride = (cardId, body) async => _json({'reason': 'GroupNotReady'}, 409);
    await tester.runAsync(() => state.recordCardView('card-crop', seen: true));
    expect(state.cardView('card-crop').seen, isFalse, reason: '服务器 409 拒绝后应立即回滚本地已看过状态');

    // 服务器后续轮询返回空快照时，客户端必须清掉服务端已不存在的陈旧条目。
    pc.cardViews.clear();
    await tester.runAsync(state.poll);
    expect(state.cardView('card-1').seen, isFalse);
    expect(state.cardViews, isEmpty);
  });

  testWidgets('Network_failure_does_not_strand_card_view_queue', (tester) async {
    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    final firstGate = Completer<http.Response>();
    pc.viewOverride = (cardId, body) => firstGate.future;

    await tester.runAsync(() async {
      final f1 = state.recordCardView('card-1', seen: true, showBack: true);
      await Future<void>.delayed(Duration.zero);
      final f2 = state.recordCardView('card-1', seen: true, showBack: false);

      // 第一笔请求遇网络异常断开，第二笔已在队列中等待。
      firstGate.completeError(http.ClientException('network drop'));
      await Future.wait([f1, f2]);
    });

    // 网络恢复后，下一次正常轮询必须自动重试提交队列中的最新意图，并解除 busy 状态。
    pc.viewOverride = null;
    await tester.runAsync(state.poll);

    expect(pc.cardViews['card-1']?['seen'], isTrue, reason: '网络恢复后，排队中的操作应最终提交到服务器');
    expect(pc.cardViews['card-1']?['showBack'], isFalse);
    expect(state.cardView('card-1').showBack, isFalse);

    // 确认轮询不再被队列卡住：其他平板在服务端更新朝向后，下轮轮询能同步回来。
    final nextVer = (pc.cardViews['card-1']?['version'] as int? ?? 1) + 1;
    pc.cardViews['card-1'] = {'seen': true, 'showBack': true, 'version': nextVer};
    await tester.runAsync(state.poll);
    expect(state.cardView('card-1').showBack, isTrue, reason: '队列排空后，后续轮询必须正常同步服务器最新朝向');

    // 排队操作在尚未重发前若电脑已重启新局（s1 -> s2），旧局待发意图必须被丢弃，绝不能重发写入新局。
    pc.viewOverride = (cardId, body) async => throw http.ClientException('offline');
    await tester.runAsync(() => state.recordCardView('card-crop', seen: true));
    pc.viewOverride = null;
    pc.sessionId = 's2';
    pc.cardViews.clear();
    await tester.runAsync(state.poll);
    expect(pc.cardViews, isEmpty, reason: '切换新局后不得重发上一局滞留的卡片操作');
  });

  testWidgets('Landscape_default_card_stays_unseen_after_session_restart_until_toggled', (tester) async {
    tester.view.physicalSize = const Size(1194, 834);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final pc = _FakeCardServer();
    final state = await _connectedState(tester, pc);

    await tester.pumpWidget(_wrap(state, const CardsScreen()));
    await _settleImages(tester);
    expect(pc.cardViews, isEmpty);

    await tester.tap(find.text('标记已看过'));
    await _settleImages(tester);
    expect(pc.cardViews['card-1']?['seen'], isTrue);

    // 同 generation 下重启到新对局 s2，保持 CardsScreen 不卸载：旧局已看过清零，不再自动标记。
    pc.sessionId = 's2';
    pc.cardViews.clear();
    await tester.runAsync(state.poll);
    await _settleImages(tester);

    expect(state.cardView('card-1').seen, isFalse);
    expect(pc.cardViews, isEmpty);
  });
}
