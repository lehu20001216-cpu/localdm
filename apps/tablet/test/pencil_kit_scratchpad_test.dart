import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:localdm_tablet/data/android_ink.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/cards.dart';
import 'package:localdm_tablet/screens/scratchpad.dart';
import 'package:localdm_tablet/screens/sheets.dart';

Future<AppState> _open(WidgetTester tester, Map<String, String> link, {Size size = const Size(1024, 768)}) async {
  final app = AppState();
  await tester.runAsync(app.load);
  app.applyLink({'stage': 'inGame', 'clean': '1', ...link});
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(TabletApp(state: app));
  await tester.pump(const Duration(milliseconds: 400));
  return app;
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    debugForceIOSPencilKit = null;
    debugForceAndroidInk = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/android_notes'), (_) async => null);
  });

  tearDown(() {
    debugForceIOSPencilKit = null;
    debugForceAndroidInk = null;
  });

  testWidgets('全屏草稿页签可进入、可加页并切换空白/横线/方格背景', (tester) async {
    final app = await _open(tester, {'section': 'book'});

    expect(find.text('草稿'), findsOneWidget);
    await tester.tap(find.text('草稿'));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('草稿本'), findsOneWidget);
    expect(find.text('1 / 1'), findsOneWidget);
    expect(app.scratchpadStyleFor(1), DraftPaperStyle.blank);

    for (final (label, style) in [('横线', DraftPaperStyle.lined), ('方格', DraftPaperStyle.grid)]) {
      await tester.tap(find.byTooltip('底纹'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      await tester.tap(find.text(label).last);
      await tester.pump(const Duration(milliseconds: 400));
      expect(app.scratchpadStyleFor(1), style);
    }

    await tester.tap(find.byTooltip('加一页'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(app.scratchpadPageCount, 2);
    expect(app.scratchpadPage, 2);
    expect(find.text('2 / 2'), findsOneWidget);
    expect(app.scratchpadStyleFor(2), DraftPaperStyle.blank);
  });

  testWidgets('角色本右侧调出草稿：拖分隔线调宽且限在 25%–60%，和全屏草稿是同一份', (tester) async {
    final app = await _open(tester, {'section': 'book', 'opened': '3'});
    expect(find.byType(ScratchpadPane), findsNothing);

    await tester.tap(find.byKey(const ValueKey('scratch-panel-toggle')).first);
    await tester.pump(const Duration(milliseconds: 400));
    expect(app.scratchPanelOpen, isTrue);
    expect(find.byType(ScratchpadPane), findsOneWidget);

    final divider = find.byKey(const ValueKey('scratch-panel-divider'));
    final before = app.scratchPanelFraction;
    await tester.drag(divider, const Offset(-120, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, greaterThan(before));

    await tester.drag(divider, const Offset(-2000, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, AppState.scratchPanelMax);
    await tester.drag(divider, const Offset(2000, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, AppState.scratchPanelMin);

    // 在侧边加一页，全屏页签看到的是同一份、停在同一页
    await tester.tap(find.byTooltip('加一页'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(app.scratchpadPage, 2);
    await tester.tap(find.text('草稿').last);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.descendant(of: find.byType(ScratchpadScreen), matching: find.text('2 / 2')), findsOneWidget);

    // 收起
    app.select(Section.book);
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('scratch-panel-toggle')).first);
    await tester.pump(const Duration(milliseconds: 400));
    expect(app.scratchPanelOpen, isFalse);
    expect(find.byType(ScratchpadPane), findsNothing);
  });

  testWidgets('竖屏：草稿从右侧盖上来，左边缘可拖，线索页也能调出', (tester) async {
    final app = await _open(tester, {'section': 'cards'}, size: const Size(768, 1024));
    await tester.tap(find.byKey(const ValueKey('scratch-panel-toggle')).first);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(ScratchpadPane), findsOneWidget);
    expect(find.byType(CardsScreen), findsOneWidget); // 面板盖在上面，线索页还在底下
    final before = app.scratchPanelFraction;
    await tester.drag(find.byKey(const ValueKey('scratch-panel-divider')), const Offset(-100, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, greaterThan(before));
  });

  testWidgets('笔在角色本原稿上横划：落下笔迹，不翻页', (tester) async {
    final app = await _open(tester, {'section': 'book', 'opened': '3'});
    final overlay = find.byType(AndroidInkOverlay).first;
    final key = tester.widget<AndroidInkOverlay>(overlay).pageKey;
    final pageBefore = app.page;

    final pen = await tester.startGesture(tester.getCenter(overlay), kind: PointerDeviceKind.stylus);
    for (var i = 0; i < 10; i++) {
      await pen.moveBy(const Offset(-30, 2));
      await tester.pump(const Duration(milliseconds: 16));
    }
    await pen.up();
    await tester.pump(const Duration(milliseconds: 600));

    expect(app.androidInk.strokesFor(key), hasLength(1));
    expect(app.page, pageBefore);
  });

  test('iPad 画布只认领手写笔，手指留给翻页和缩放', () {
    final recognizer = pencilOnlyGestureRecognizers.single.constructor();
    expect(recognizer.supportedDevices, {PointerDeviceKind.stylus, PointerDeviceKind.invertedStylus});
    recognizer.dispose();
  });

  testWidgets('阅读设置里不再有「用手指书写」', (tester) async {
    await _open(tester, {'section': 'book'});
    showReadingSheet(tester.element(find.byType(Scaffold).first));
    await tester.pump(const Duration(milliseconds: 600));
    expect(find.text('用手指书写'), findsNothing);
  });
}
