import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/debug_panel.dart';
import 'package:localdm_tablet/screens/reader.dart';

// 只验行为：测试环境的字体是方块字，外观靠浏览器截图看。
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

void main() {
  testWidgets('iPad Air 4 横竖屏都用侧边导航栏，分屏变窄后换底部导航', (tester) async {
    await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'talk'});
    expect(find.byType(NavigationRail), findsOneWidget);

    tester.view.physicalSize = const Size(820, 1180);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(NavigationRail), findsOneWidget);

    tester.view.physicalSize = const Size(500, 900);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(NavigationRail), findsNothing);
    expect(find.byType(NavigationBar), findsOneWidget);
  });

  testWidgets('认领时被别人抢先：留在选角色页并提示', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'pickRole'});
    state.nextClaimTaken = true;
    await tester.tap(find.text('合成角色 4'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('就是我'));
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(milliseconds: 300));
    expect(state.stage, Stage.pickRole);
    expect(find.textContaining('刚被别人选走了'), findsOneWidget);
    expect(state.catalog.claimedRoles, contains('role-4'));
  });

  testWidgets('竖屏轻点右侧翻页不隐式收起控件，显式按钮仍可进入沉浸', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0'});
    await tester.tapAt(const Offset(800, 600));
    await tester.pumpAndSettle();
    expect(state.page, 2);
    expect(state.immersive, isFalse);
    await tester.tap(find.byTooltip('收起控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isTrue);
  });

  testWidgets('竖屏从右边缘起手往左滑也能翻页', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0', 'opened': '5'});
    await tester.dragFrom(const Offset(780, 600), const Offset(-500, 0));
    await tester.pumpAndSettle();
    expect(state.page, 2);
  });

  testWidgets('横屏一次显示两页，右侧翻页跳两页', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0'});
    await tester.tapAt(const Offset(1160, 400));
    await tester.pumpAndSettle();
    expect(state.page, 3);
  });

  testWidgets('线索卡翻面；没有背面的卡提示', (tester) async {
    await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'cards'});
    await tester.tap(find.text('翻到背面'));
    await tester.pumpAndSettle();
    expect(find.text('看正面'), findsOneWidget);

    await tester.tap(find.text('书房').at(1)); // card-2，没有卡背
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('没有背面'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('这张卡没有背面'), findsOneWidget);
  });

  testWidgets('盖着的下一页按住 0.65 秒翻开；中途松手不翻；更后面的页翻不开', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'page': '2', 'opened': '1', 'text': '0'});
    expect(find.text('按住拆封'), findsOneWidget);

    var g = await tester.startGesture(const Offset(450, 600));
    await tester.pump(); // 动画从下一帧开始计时
    await tester.pump(const Duration(milliseconds: 300));
    await g.up();
    await tester.pumpAndSettle();
    expect(state.openedPages, 1, reason: '只按了 300ms');

    g = await tester.startGesture(const Offset(450, 600));
    await tester.pump(); // 动画从下一帧开始计时
    await tester.pump(const Duration(milliseconds: 700));
    await g.up();
    await tester.pumpAndSettle();
    expect(state.openedPages, 2);

    expect(state.openPage(4), isFalse, reason: '只能按顺序翻');
  });

  testWidgets('横屏点左页只单独全屏这一页', (tester) async {
    await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'page': '1', 'opened': '12', 'text': '0'});
    await tester.tapAt(const Offset(420, 400));
    await tester.pumpAndSettle();
    expect(find.byType(PageViewer), findsOneWidget);
    expect(tester.widget<PageViewer>(find.byType(PageViewer)).page, 1);
  });

  testWidgets('单页全屏里能左右滑到别的页，关掉后阅读页停在看到的那一页', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'page': '1', 'opened': '12', 'text': '0'});
    await tester.tapAt(const Offset(420, 400));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(PageViewer), const Offset(-700, 0));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(PageViewer), const Offset(-700, 0));
    await tester.pumpAndSettle();
    expect(find.text('第 3 页'), findsOneWidget);
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    expect(find.byType(PageViewer), findsNothing);
    expect(state.page, 3);
  });

  testWidgets('单页全屏只能滑到已翻开的页', (tester) async {
    await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'page': '1', 'opened': '2', 'text': '0'});
    await tester.tapAt(const Offset(420, 400));
    await tester.pumpAndSettle();
    for (var i = 0; i < 3; i++) {
      await tester.drag(find.byType(PageViewer), const Offset(-700, 0));
      await tester.pumpAndSettle();
    }
    expect(find.text('第 2 页'), findsOneWidget);
  });

  testWidgets('横屏翻页不隐式收起控件，按钮可进出沉浸', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0'});
    await tester.tapAt(const Offset(1160, 400));
    await tester.pumpAndSettle();
    expect(state.page, 3);
    expect(state.immersive, isFalse);
    await tester.tap(find.byTooltip('收起控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isTrue);
    await tester.tap(find.byTooltip('显示导航和控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isFalse);
  });

  testWidgets('竖屏轻点页面不切换沉浸，使用显式按钮进出', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0'});
    await tester.tapAt(const Offset(410, 600));
    await tester.pump(const Duration(milliseconds: 400));
    expect(state.immersive, isFalse);
    await tester.tap(find.byTooltip('收起控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isTrue);
    await tester.tap(find.byTooltip('显示导航和控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isFalse);
  });

  testWidgets('手册横屏翻页不隐式收起控件，显式按钮可进出', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'handbook'});
    await tester.tapAt(const Offset(1160, 400));
    await tester.pumpAndSettle();
    expect(state.immersive, isFalse);
    await tester.tap(find.byTooltip('收起控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isTrue);
    await tester.tap(find.byTooltip('显示导航和控件'));
    await tester.pumpAndSettle();
    expect(state.immersive, isFalse);
  });

  testWidgets('文字版滚动后记下读到哪，重新进文字版回到同一处', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'section': 'book', 'page': '1', 'opened': '12', 'text': '1'});
    expect(state.textOffset, 0);
    await tester.drag(find.byType(ListView).first, const Offset(0, -3000));
    await tester.pumpAndSettle();
    expect(state.textOffset, greaterThan(0));
  });

  testWidgets('阅读设置面板里的行距和字号都在电脑端允许的范围内', (tester) async {
    // 电脑端只认行距 1.75 / 1.95 / 2.2、字号 16–26，超出的重开 App 后会被改回去。
    await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'book', 'sheet': 'reading'});
    await tester.pump(const Duration(milliseconds: 600));
    final spacing = tester.widget<SegmentedButton<double>>(find.byType(SegmentedButton<double>));
    expect([for (final s in spacing.segments) s.value], [1.75, 1.95, 2.2]);
    final font = tester.widgetList<Slider>(find.byType(Slider)).singleWhere((s) => s.min == 16); // 另一条是翻页滑条
    expect(font.max, 26.0);
  });

  testWidgets('横屏滑条一格是两页：手册 4 页拖到第二格就到第 3–4 页', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'handbook'});
    final slider = tester.widget<Slider>(find.byType(Slider));
    expect(slider.divisions, 1);
    slider.onChanged!(1);
    await tester.pumpAndSettle();
    expect(state.handbookPage, 3);
  });

  testWidgets('原型内置资源不冒充持久化缓存；可访问性与网络状态分离', (tester) async {
    final state = await pump(tester, const Size(820, 1180), {'stage': 'inGame', 'page': '5', 'opened': '12'});
    state.setOnline(false);
    expect([for (var p = 1; p <= 12; p++) if (state.pageCached(p)) p], isEmpty);
    expect(state.pageAvailable(12), isTrue, reason: '原型资源已随应用打包，不依赖当前页距离');
    state.setOnline(true);
    expect(state.pageCached(12), isFalse, reason: '在线不等于已经写入缓存');
    expect(state.pageAvailable(12), isTrue);
  });

  testWidgets('正式版默认不显示原型调试把手，只有原型参数下才显示', (tester) async {
    final normal = await pump(tester, const Size(1180, 820), const {});
    expect(normal.showDebug, isFalse);
    expect(find.byType(DebugHandle), findsNothing);

    final proto = await pump(tester, const Size(1180, 820), {'stage': 'waitingStory'});
    expect(proto.showDebug, isTrue);
    expect(find.byType(DebugHandle), findsOneWidget);
  });

  testWidgets('全部线索卡暂停分发时横屏不崩溃，显示等待提示', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'cards'});
    state.update(() {
      for (final c in state.catalog.cards) {
        c.isAvailable = false;
      }
    });
    await tester.pumpAndSettle();
    expect(find.text('还没有可用的线索卡，等主持人发放'), findsOneWidget);
  });

  testWidgets('公开对话页能发言；主持忙时发送键灰掉，正在朗读时换成停止键', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'talk'});
    final before = state.messages.length;
    await tester.enterText(find.byType(TextField), '我想问一下');
    await tester.tap(find.byTooltip('发送'));
    await tester.pump(const Duration(milliseconds: 100));
    expect(state.messages.length, before + 1);
    expect(state.messages.last.text, '我想问一下');

    state.update(() => state.hostBusy = true);
    await tester.pump();
    expect(tester.widget<IconButton>(find.widgetWithIcon(IconButton, Icons.send_rounded)).onPressed, isNull);

    state.update(() => state.hostSpeaking = true);
    await tester.pump();
    expect(find.byTooltip('停止朗读'), findsOneWidget);
  });

  testWidgets('主持说完回到空闲后，公开对话页不再持续出帧', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'talk'});
    state.update(() => state.hostSpeaking = true);
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.binding.transientCallbackCount, greaterThan(0));
    state.update(() => state.hostSpeaking = false);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(tester.binding.transientCallbackCount, 0);
  });

  testWidgets('没有原稿图的角色本：文字版不受翻开限制，全部显示', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'book', 'text': '1', 'opened': '0'});
    state.update(() => state.rolePageCount = 0);
    await tester.pumpAndSettle();
    expect(find.textContaining('后面的内容还盖着'), findsNothing);
  });

  test('地址规范化：自动补默认端口并去掉协议与路径', () {
    expect(AppState.normalizeAddress('192.168.1.50'), '192.168.1.50:5188');
    expect(AppState.normalizeAddress('http://192.168.1.50:5188/app/'), '192.168.1.50:5188');
    expect(AppState.normalizeAddress('https://10.0.0.2:6000/'), '10.0.0.2:6000');
    expect(AppState.normalizeAddress('   '), '');
  });

  testWidgets('stage 退回 pickRole 时自动关闭根 Navigator 上的 PageViewer', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'page': '1', 'opened': '12', 'text': '0'});
    await tester.tapAt(const Offset(420, 400));
    await tester.pumpAndSettle();
    expect(find.byType(PageViewer), findsOneWidget);

    state.release();
    await tester.pumpAndSettle();
    expect(state.stage, Stage.pickRole);
    expect(find.byType(PageViewer), findsNothing);
  });

  testWidgets('PhaseDial 在 phaseCount == 0 时不除零崩溃', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'talk'});
    state.update(() {
      state.ui = TableUi.fromJson({
        'phaseTitle': '未开始',
        'phaseIndex': 0,
        'phaseCount': 0,
        'hint': null,
        'phases': [],
        'controlsNote': '由主持人在电脑上操作',
        'pendingMaterialCount': 0,
        'releasedMaterialCount': 0,
      });
    });
    await tester.pump();
    expect(tester.takeException(), isNull);
  });

  testWidgets('发言中途切到其他页时，发送失败提示仍能显示', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'talk', 'text': '0'});
    final gate = Completer<http.Response>();
    state.api = TabletApi(
      Uri.parse('http://pc/'),
      'device',
      MockClient((_) => gate.future),
    );
    await tester.enterText(find.byType(TextField), '测试发言');
    await tester.tap(find.byTooltip('发送'));
    await tester.pump();

    state.rolePageCount = 0;
    state.select(Section.book);
    await tester.pumpAndSettle();

    gate.complete(http.Response.bytes(utf8.encode(jsonEncode({'ok': false, 'message': '主持正忙，请稍后'})), 200));
    await tester.pumpAndSettle();
    expect(find.text('主持正忙，请稍后'), findsOneWidget);
  });

  testWidgets('RolePickScreen 认领期间禁用并发点击', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'pickRole'});
    final gate = Completer<http.Response>();
    var claimCalls = 0;
    state.api = TabletApi(
      Uri.parse('http://pc/'),
      'device',
      MockClient((r) {
        if (r.url.path == '/tablet/claim') {
          claimCalls++;
          return gate.future;
        }
        return Future.value(http.Response('', 404));
      }),
    );

    await tester.tap(find.text('合成角色 4'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('就是我'));
    await tester.pump(const Duration(milliseconds: 400));

    // 认领进行中再点另一个角色，不应弹出第二个确认框或发起第二次认领
    await tester.tap(find.text('合成角色 1'));
    await tester.pumpAndSettle();
    expect(find.text('就是我'), findsNothing);
    expect(claimCalls, 1);

    gate.complete(http.Response('', 500));
    await tester.pumpAndSettle();
  });

  testWidgets('看角色本和线索卡时都能一键调出浮层发言条并显示最近主持回复', (tester) async {
    final state = await pump(tester, const Size(1180, 820), {'stage': 'inGame', 'section': 'book', 'page': '1', 'text': '0'});
    state.addHostMessage('第一条旧回复');
    state.addHostMessage('第二条回复');
    state.addHostMessage('第三条最新回复');
    await tester.pump();

    await tester.tap(find.byTooltip('对主持人说'));
    await tester.pumpAndSettle();
    expect(find.text('第二条回复'), findsOneWidget);
    expect(find.text('第三条最新回复'), findsOneWidget);
    expect(find.text('第一条旧回复'), findsNothing);
    expect(find.byType(TextField), findsOneWidget);

    Navigator.of(tester.element(find.byType(TextField))).pop();
    await tester.pumpAndSettle();

    state.select(Section.cards);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('对主持人说'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);
  });
}
