import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/cards.dart';
import 'package:localdm_tablet/screens/scratchpad.dart';

const _landscape = Size(1180, 820);

Future<AppState> _pump(WidgetTester tester, Size size, Map<String, String> link, {void Function(AppState)? mutate}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final state = AppState();
  await tester.runAsync(state.load);
  state.applyLink(link);
  mutate?.call(state);
  await tester.pumpWidget(TabletApp(state: state));
  await tester.pump(const Duration(milliseconds: 400));
  return state;
}

Set<Type> _recognizerTypes(UiKitView view) {
  final types = <Type>{};
  for (final f in view.gestureRecognizers ?? const <Factory<OneSequenceGestureRecognizer>>{}) {
    final instance = f.constructor();
    types.add(instance.runtimeType);
    instance.dispose();
  }
  return types;
}

void main() {
  final pencilCalls = <MethodCall>[];

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    pencilCalls.clear();
    debugForceIOSPencilKit = null;
    debugDefaultTargetPlatformOverride = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pencil_kit'), (c) async {
      pencilCalls.add(c);
      return null;
    });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter/platform_views'), (c) async => null);
  });

  tearDown(() {
    debugForceIOSPencilKit = null;
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('P0-1: iPad 横屏角色本与线索卡的 UiKitView 声明了对应手指手势（防外层抢走单击/长按/下拉）', (tester) async {
    debugForceIOSPencilKit = true;

    // 1. 横屏角色本：必须声明 TapGestureRecognizer 才能赢过外层空白区的 GestureDetector(onTap)
    await _pump(tester, _landscape, {'stage': 'inGame', 'section': 'book', 'page': '1', 'opened': '12', 'text': '0'});
    final bookView = tester.widget<UiKitView>(find.byType(UiKitView).first);
    final bookTypes = _recognizerTypes(bookView);
    expect(bookTypes, contains(EagerGestureRecognizer));
    expect(bookTypes, contains(TapGestureRecognizer), reason: '缺少 TapGestureRecognizer，外层 GestureDetector 会抢走横屏单击');
    expect(bookTypes, isNot(contains(HorizontalDragGestureRecognizer)), reason: '不能抢走 PageView 水平翻页');

    // 2. 线索详情：需要 Tap（放大）+ LongPress（翻面）
    await _pump(tester, _landscape, {'stage': 'inGame', 'section': 'cards'});
    final cardDetailView = tester.widget<UiKitView>(find.byType(UiKitView).first);
    final detailTypes = _recognizerTypes(cardDetailView);
    expect(detailTypes, contains(TapGestureRecognizer));
    expect(detailTypes, contains(LongPressGestureRecognizer));

    // 3. 全屏看卡：需要 LongPress（翻面）+ VerticalDrag（下拉关闭），不需要 Tap
    await tester.tap(find.text('放大查看'));
    await tester.pumpAndSettle();
    expect(find.byType(CardViewer), findsOneWidget);
    final viewerView = tester.widget<UiKitView>(
      find.descendant(of: find.byType(CardViewer), matching: find.byType(UiKitView)).first,
    );
    final viewerTypes = _recognizerTypes(viewerView);
    expect(viewerTypes, contains(LongPressGestureRecognizer));
    expect(viewerTypes, contains(VerticalDragGestureRecognizer));
    expect(viewerTypes, isNot(contains(TapGestureRecognizer)));
  }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

  test('P1-1: 换角色 release() 保留同局 sessionId（不退回 prototype-session）且重置草稿页数', () async {
    final state = AppState();
    await state.load();
    final mockClient = MockClient((req) async {
      final headers = {'content-type': 'application/json; charset=utf-8'};
      if (req.url.path == '/tablet/catalog') {
        return http.Response(
          '{"storyTitle":"Test","storyState":"Ready","generation":3,"sessionId":"sess-real-99","roles":[{"roleId":"role-1","displayName":"A"},{"roleId":"role-2","displayName":"B"}],"claimedRoles":["role-1"],"mine":"role-1","cards":[],"isAdmin":false}',
          200,
          headers: headers,
        );
      }
      if (req.url.path == '/tablet/role/book') {
        return http.Response(
          '{"roleId":"role-1","displayName":"A","sourcePageCount":4,"handbookPageCount":2,"openedPages":1,"chapters":[]}',
          200,
          headers: headers,
        );
      }
      if (req.url.path == '/tablet/public') {
        return http.Response(
          '{"sessionId":"sess-real-99","messages":[],"nextSequence":0,"host":{"busy":false,"speaking":false}}',
          200,
          headers: headers,
        );
      }
      if (req.url.path == '/tablet/ui') {
        return http.Response(
          '{"sessionId":"sess-real-99","contentGeneration":3,"phaseId":"p1","phaseTitle":"P1","phaseIndex":1,"phaseCount":3,"revision":1,"reviewUnlocked":false}',
          200,
          headers: headers,
        );
      }
      return http.Response('{}', 200, headers: headers);
    });
    state.api = TabletApi(Uri.parse('http://127.0.0.1:5188/'), 'dev-1', mockClient);
    await state.poll();
    expect(state.pencilSessionKey, 'sess-real-99_3');

    state.addScratchpadPage();
    state.addScratchpadPage();
    expect(state.scratchpadPageCount, 3);

    state.release();
    expect(state.pencilSessionKey, 'sess-real-99_3', reason: '换角色未换局，不应退回 prototype-session');
    expect(state.scratchpadPageCount, 1, reason: '换角色应重置草稿页数');
    expect(state.scratchpadPage, 1);
    state.dispose();
  });

  testWidgets('P1-2: 手册切换公开流程与真相复盘时各自独立 PageReader，页码不串位', (tester) async {
    debugForceIOSPencilKit = true;
    final state = await _pump(
      tester,
      const Size(820, 1180),
      {'stage': 'inGame', 'section': 'handbook'},
      mutate: (s) {
        s.handbookPageCount = 4;
        s.handbookPage = 3;
        s.truthUnlocked = true;
        s.truthPageCount = 3;
        s.truthPage = 1;
      },
    );

    // 当前在公开流程第 3 页
    final pvBefore = tester.widget<PageView>(find.byType(PageView));
    expect(pvBefore.controller!.page!.round(), 2);

    // 切到真相复盘：应回到第 1 页（index 0），不沿用公开流程的 PageController 位置
    await tester.tap(find.text('真相复盘'));
    await tester.pumpAndSettle();
    expect(state.viewingTruthInHandbook, isTrue);
    final pvAfter = tester.widget<PageView>(find.byType(PageView));
    expect(pvAfter.controller!.page!.round(), 0, reason: '切到真相复盘后 PageView 仍停在公开流程旧页');
  });

  testWidgets('P1-4: 横屏双页点工具栏撤销/重做不锁死左页 pageKey（交给原生当前焦点页）', (tester) async {
    debugForceIOSPencilKit = true;
    await _pump(tester, _landscape, {'stage': 'inGame', 'section': 'book', 'page': '1', 'opened': '12', 'text': '0'});

    pencilCalls.clear();
    await tester.tap(find.byTooltip('撤销（双指点按）'));
    await tester.pump();
    final undoCall = pencilCalls.lastWhere((c) => c.method == 'undo');
    expect((undoCall.arguments as Map)['pageKey'], isNull, reason: '横屏双页不应把撤销锁死在左页 role_1');
  });

  testWidgets('P1-5: 草稿本切到第 2 页后，第 1 页的延迟 onZoomChanged(true) 不应锁住第 2 页翻页', (tester) async {
    debugForceIOSPencilKit = true;
    final state = await _pump(tester, _landscape, {'stage': 'inGame', 'section': 'scratchpad'});
    state.addScratchpadPage();
    await tester.pumpAndSettle();
    expect(state.scratchpadPage, 2);

    // 模拟第 1 页（非当前页）的 onZoomChanged(true)
    final page1 = tester.widgetList<NativePencilPage>(find.byType(NativePencilPage)).where((w) => w.pageKey == 'scratch_1').firstOrNull;
    // 若第 1 页仍在树中（或跳回第 1 页再验证），切到第 1 页触发 zoom 后再切第 2 页
    if (page1 != null) {
      page1.onZoomChanged?.call(true);
      await tester.pump();
      final pv = tester.widget<PageView>(find.descendant(of: find.byType(ScratchpadPane), matching: find.byType(PageView)));
      expect(pv.physics, isA<PageScrollPhysics>(), reason: '非当前页的 onZoomChanged 不应锁住当前页翻页');
    } else {
      // PageView 只渲染相邻页，第 1 页正好是第 2 页的相邻页或直接测回调过滤
      // 翻到第 1 页，再点下一页
      await tester.tap(find.byTooltip('上一页'));
      await tester.pumpAndSettle();
      final p1 = tester.widget<NativePencilPage>(find.byType(NativePencilPage).first);
      expect(p1.pageKey, 'scratch_1');
      await tester.tap(find.byTooltip('下一页'));
      await tester.pumpAndSettle();
      p1.onZoomChanged?.call(true);
      await tester.pump();
      final pv = tester.widget<PageView>(find.descendant(of: find.byType(ScratchpadPane), matching: find.byType(PageView)));
      expect(pv.physics, isA<PageScrollPhysics>(), reason: '非当前页的 onZoomChanged 不应锁住当前页翻页');
    }
  });
}
