import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/android_ink.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/sheets.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    debugForceIOSPencilKit = false;
    debugForceAndroidInk = true;
  });

  tearDown(() {
    debugForceIOSPencilKit = null;
    debugForceAndroidInk = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/android_notes'), null);
  });

  test('AndroidInkController 支持按页撤销重做、私有目录读写与换局清空', () async {
    final stored = <String, String>{};
    final clearedKeep = <String?>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/android_notes'), (call) async {
      final args = Map<String, dynamic>.from(call.arguments as Map? ?? const {});
      final key = '${args['sessionKey']}|${args['roleId']}|${args['pageKey']}';
      switch (call.method) {
        case 'readPage':
          return stored[key];
        case 'writePage':
          stored[key] = args['data'] as String;
          return null;
        case 'clearPage':
          stored.remove(key);
          return null;
        case 'clearOtherSessions':
          clearedKeep.add(args['keepSessionKey'] as String?);
          return null;
      }
      return null;
    });

    final ink = AndroidInkController();
    addTearDown(ink.dispose);
    ink.bind('s1_0', 'roleA');

    // 在不同场景页键书写，互相独立
    ink.beginStroke('role_1', const Offset(10, 10), const Size(100, 100));
    ink.extendStroke('role_1', const Offset(50, 50), const Size(100, 100));
    ink.endStroke();

    ink.beginStroke('handbook_1', const Offset(20, 20), const Size(100, 100));
    ink.endStroke();

    expect(ink.strokesFor('role_1'), hasLength(1));
    expect(ink.strokesFor('handbook_1'), hasLength(1));
    expect(ink.canUndo('role_1'), isTrue);

    // 撤销与重做只影响当前页
    ink.undo('role_1');
    expect(ink.strokesFor('role_1'), isEmpty);
    expect(ink.strokesFor('handbook_1'), hasLength(1));
    expect(ink.canRedo('role_1'), isTrue);

    ink.redo('role_1');
    expect(ink.strokesFor('role_1'), hasLength(1));

    // 等待 200ms 防抖落盘
    await Future<void>.delayed(const Duration(milliseconds: 260));
    expect(stored['s1_0|roleA|role_1'], isNotNull);

    // 模拟误关重开：新控制器绑定同一局+角色，能读回笔迹
    final restored = AndroidInkController();
    addTearDown(restored.dispose);
    restored.bind('s1_0', 'roleA');
    restored.ensureLoaded('role_1');
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(restored.strokesFor('role_1'), hasLength(1));

    // 换局触发 clearOtherSessions
    restored.clearOtherSessions('s2_0');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(clearedKeep, contains('s2_0'));
    expect(restored.strokesFor('role_1'), isEmpty);
  });

  testWidgets('Android 草稿本默认仅手写笔落笔，开启「用手指书写」后手指也可书写，且双指撤销三指重做', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/android_notes'), (_) async => null);

    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'scratchpad'});
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));

    final overlay = find.byType(AndroidInkOverlay);
    expect(overlay, findsOneWidget);
    final center = tester.getCenter(overlay);

    // 默认关「用手指书写」：手指拖动不落笔
    final touch = await tester.startGesture(center, kind: PointerDeviceKind.touch);
    await touch.moveBy(const Offset(40, 30));
    await touch.up();
    await tester.pump();
    expect(app.androidInk.strokesFor('scratch_1'), isEmpty);

    // 手写笔（stylus）直接落笔
    final stylus = await tester.startGesture(center, kind: PointerDeviceKind.stylus);
    await stylus.moveBy(const Offset(50, 40));
    await stylus.up();
    await tester.pump();
    expect(app.androidInk.strokesFor('scratch_1'), hasLength(1));

    // 双指点按 = 撤销
    final f1 = await tester.startGesture(center + const Offset(-20, 0), kind: PointerDeviceKind.touch);
    final f2 = await tester.startGesture(center + const Offset(20, 0), kind: PointerDeviceKind.touch);
    await f1.up();
    await f2.up();
    await tester.pump();
    expect(app.androidInk.strokesFor('scratch_1'), isEmpty);

    // 三指点按 = 重做
    final r1 = await tester.startGesture(center + const Offset(-30, 0), kind: PointerDeviceKind.touch);
    final r2 = await tester.startGesture(center, kind: PointerDeviceKind.touch);
    final r3 = await tester.startGesture(center + const Offset(30, 0), kind: PointerDeviceKind.touch);
    await r1.up();
    await r2.up();
    await r3.up();
    await tester.pump();
    expect(app.androidInk.strokesFor('scratch_1'), hasLength(1));

    // 打开阅读设置，显示并开启「用手指书写」
    final ctx = tester.element(find.byType(Scaffold).first);
    showReadingSheet(ctx);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    expect(find.text('用手指书写'), findsOneWidget);
    await tester.ensureVisible(find.byType(Switch));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byType(Switch));
    await tester.pump(const Duration(milliseconds: 200));
    expect(app.fingerDrawing, isTrue);
    Navigator.of(ctx).pop();
    await tester.pump(const Duration(milliseconds: 400));

    // 开启后单指可落笔
    final touch2 = await tester.startGesture(center, kind: PointerDeviceKind.touch);
    await touch2.moveBy(const Offset(35, 25));
    await touch2.up();
    await tester.pump(const Duration(milliseconds: 250));
    expect(app.androidInk.strokesFor('scratch_1'), hasLength(2));
  });
}
