// 对照表 docs/plans/2026-11-21-ipad-native-parity.md：同一条行为在 Flutter 分支和 iPad 原生分支各跑一遍。
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/cards.dart';
import 'package:localdm_tablet/screens/reader.dart';

const landscape = Size(1180, 820);
const portrait = Size(820, 1180);

Future<AppState> pump(WidgetTester tester, Size size, Map<String, String> link) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final state = AppState();
  await tester.runAsync(state.load);
  state.applyLink(link);
  await tester.pumpWidget(TabletApp(state: state));
  await tester.pump(const Duration(milliseconds: 400));
  return state;
}

const book = {'stage': 'inGame', 'section': 'book', 'page': '1', 'opened': '12', 'text': '0'};

void main() {
  final pencilCalls = <MethodCall>[];

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    pencilCalls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pencil_kit'), (c) async {
      pencilCalls.add(c);
      return null;
    });
  });
  tearDown(() => debugForceIOSPencilKit = null);

  for (final ios in [false, true]) {
    final tag = ios ? '[iPad 原生]' : '[Flutter]';
    void force() => debugForceIOSPencilKit = ios;

    testWidgets('$tag #1 横屏手指单击左页：全屏看这一页', (tester) async {
      force();
      await pump(tester, landscape, book);
      await tester.tapAt(const Offset(420, 400));
      await tester.pumpAndSettle();
      expect(find.byType(PageViewer), findsOneWidget);
      expect(tester.widget<PageViewer>(find.byType(PageViewer)).page, 1);
    });

    testWidgets('$tag #1 横屏笔点左页：不打开全屏', (tester) async {
      force();
      await pump(tester, landscape, book);
      await tester.tapAt(const Offset(420, 400), kind: PointerDeviceKind.stylus);
      await tester.pumpAndSettle();
      expect(find.byType(PageViewer), findsNothing);
    });

    testWidgets('$tag #2 横屏页面上没有「全屏看这一页」按钮', (tester) async {
      force();
      await pump(tester, landscape, book);
      expect(find.byTooltip('全屏看这一页'), findsNothing);
    });

    testWidgets('$tag #3 竖屏手指单击页面中间：切换收起控件', (tester) async {
      force();
      final state = await pump(tester, portrait, book);
      final before = state.immersive;
      await tester.tapAt(const Offset(410, 600));
      await tester.pump(const Duration(milliseconds: 500)); // 等过双击判定
      await tester.pumpAndSettle();
      expect(state.immersive, !before);
      expect(state.page, 1);
      expect(find.byType(PageViewer), findsNothing);
    });

    testWidgets('$tag #5 笔点页边翻页区：不翻页', (tester) async {
      force();
      final state = await pump(tester, portrait, book);
      await tester.tapAt(const Offset(800, 600), kind: PointerDeviceKind.stylus);
      await tester.pumpAndSettle();
      expect(state.page, 1);
    });

    testWidgets('$tag #5 手指点页边翻页区：翻页，不打开全屏', (tester) async {
      force();
      final state = await pump(tester, landscape, book);
      await tester.tapAt(const Offset(1160, 400));
      await tester.pumpAndSettle();
      expect(state.page, 3);
      expect(find.byType(PageViewer), findsNothing);
    });

    testWidgets('$tag B 翻页区下面没有按钮；沉浸模式左上角菜单不翻页', (tester) async {
      force();
      final state = await pump(tester, landscape, {...book, 'page': '3'});
      final width = landscape.width;
      final pageButtons = find.descendant(of: find.byType(PageView), matching: find.byType(IconButton));
      for (final e in pageButtons.evaluate()) {
        final x = tester.getCenter(find.byWidget(e.widget)).dx;
        expect(x > width * 0.18 && x < width * 0.82, isTrue, reason: '按钮 x=$x 落在翻页区');
      }
      state.toggleImmersive(true);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('显示导航和控件'));
      await tester.pumpAndSettle();
      expect(state.page, 3);
      expect(state.immersive, isFalse);
    });

    testWidgets('$tag #10 #11 线索卡：单击放大，长按翻面，没有多余说明', (tester) async {
      force();
      await pump(tester, landscape, {'stage': 'inGame', 'section': 'cards'});
      expect(find.textContaining('Apple Pencil'), findsNothing);
      // 卡面图片要真解码出来才有尺寸，Flutter 分支才点得到。
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
      await tester.pump();
      final face = find.descendant(of: find.byType(FlipCard), matching: find.byType(Image)).first;
      await tester.longPress(face);
      await tester.pumpAndSettle();
      expect(find.text('看正面'), findsOneWidget);
      await tester.tap(face);
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      expect(find.byType(CardViewer), findsOneWidget);
    });
  }

  testWidgets('[iPad 原生] #6 #12 原稿页先显示 Flutter 缓存图，原生画布叠在上面', (tester) async {
    debugForceIOSPencilKit = true;
    await pump(tester, portrait, book);
    final native = find.byType(NativePencilPage).first;
    expect(find.descendant(of: find.ancestor(of: native, matching: find.byType(Stack)).first, matching: find.byType(Image)), findsWidgets);
  });

  testWidgets('[iPad 原生] #14 收起控件时笔工具栏一起收起，恢复时回到之前', (tester) async {
    debugForceIOSPencilKit = true;
    final state = await pump(tester, portrait, book);
    state.toggleImmersive(false);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('显示画笔工具'));
    await tester.pumpAndSettle();
    expect(state.pencilToolPickerVisible, isTrue);
    state.toggleImmersive(true);
    await tester.pumpAndSettle();
    expect(pencilCalls.last.arguments, {'visible': false});
    state.toggleImmersive(false);
    await tester.pumpAndSettle();
    expect(pencilCalls.last.arguments, {'visible': true});
  });
}
