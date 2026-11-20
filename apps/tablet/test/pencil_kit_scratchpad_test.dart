import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:localdm_tablet/data/android_ink.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/sheets.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    debugForceIOSPencilKit = null;
    debugForceAndroidInk = null;
  });

  tearDown(() {
    debugForceIOSPencilKit = null;
    debugForceAndroidInk = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pencil_kit'), null);
  });

  testWidgets('草稿本分区可进入、可加页并切换空白/横线/方格背景', (tester) async {
    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'book'});
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));

    // 侧栏新增「草稿」分区
    expect(find.text('草稿'), findsOneWidget);
    await tester.tap(find.text('草稿'));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('草稿本'), findsOneWidget);
    expect(find.text('第 1 / 1 页'), findsOneWidget);
    expect(app.scratchpadStyleFor(1), DraftPaperStyle.blank);

    // 切到横线与方格
    await tester.tap(find.text('横线'));
    await tester.pump(const Duration(milliseconds: 200));
    expect(app.scratchpadStyleFor(1), DraftPaperStyle.lined);

    await tester.tap(find.text('方格'));
    await tester.pump(const Duration(milliseconds: 200));
    expect(app.scratchpadStyleFor(1), DraftPaperStyle.grid);

    // 加一页
    await tester.tap(find.text('加一页'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(app.scratchpadPageCount, 2);
    expect(app.scratchpadPage, 2);
    expect(find.text('第 2 / 2 页'), findsOneWidget);
    expect(app.scratchpadStyleFor(2), DraftPaperStyle.blank);
  });

  testWidgets('iOS 模式：阅读设置显示「用手指书写」开关，切换后通知原生 PencilKit 通道', (tester) async {
    debugForceIOSPencilKit = true;
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pencil_kit'), (call) async {
      calls.add(call);
      return null;
    });

    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'book'});
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));

    expect(app.fingerDrawing, isFalse);

    // 打开阅读设置
    final ctx = tester.element(find.byType(Scaffold).first);
    showReadingSheet(ctx);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));

    expect(find.text('用手指书写'), findsOneWidget);
    await tester.ensureVisible(find.byType(Switch));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(Switch));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump();

    expect(app.fingerDrawing, isTrue);
    expect(
      calls.any((c) => c.method == 'setFingerDrawing' && (c.arguments as Map)['enabled'] == true),
      isTrue,
    );
  });

  testWidgets('桌面/网页模式（非 iOS/Android）不显示「用手指书写」开关，保持原 Flutter 画笔', (tester) async {
    debugForceIOSPencilKit = false;
    debugForceAndroidInk = false;
    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'book', 'opened': '3'});
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));

    final ctx = tester.element(find.byType(Scaffold).first);
    showReadingSheet(ctx);
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('用手指书写'), findsNothing);
  });
}
