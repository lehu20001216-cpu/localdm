import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/pencil_kit.dart';
import 'package:localdm_tablet/data/role_pdf_exporter.dart';
import 'package:localdm_tablet/main.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    debugForceIOSPencilKit = null;
  });

  tearDown(() {
    debugForceIOSPencilKit = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pdf_export'), null);
  });

  test('在线模式按原顺序拉取全部原稿页并调用原生导出通道（不含线索卡与笔迹）', () async {
    debugForceIOSPencilKit = true;
    final requestedPaths = <String>[];
    final client = MockClient((req) async {
      requestedPaths.add(req.url.path);
      final page = int.parse(req.url.pathSegments.last);
      return http.Response.bytes(Uint8List.fromList([0xFF, 0xD8, page]), 200);
    });

    final app = AppState();
    app.api = TabletApi(Uri.parse('http://127.0.0.1:5188/'), 'device0123456789abcdef', client);
    app.rolePageCount = 3;
    app.myRoleId = 'role-1';
    await app.load();
    app.myRoleId = app.catalog.roles.first.roleId;

    MethodCall? captured;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('localdm/pdf_export'), (call) async {
      captured = call;
      return '/tmp/out.pdf';
    });

    final res = await RolePdfExporter.export(app);
    expect(res.ok, isTrue);
    expect(requestedPaths, [
      '/tablet/role/source/1',
      '/tablet/role/source/2',
      '/tablet/role/source/3',
    ]);
    expect(captured, isNotNull);
    expect(captured!.method, 'exportRolePdf');
    final args = captured!.arguments as Map<Object?, Object?>;
    expect(args['fileName'], '${app.myRole!.displayName}-角色本.pdf');
    final pages = (args['pages'] as List).cast<Uint8List>();
    expect(pages.length, 3);
    expect(pages[0], Uint8List.fromList([0xFF, 0xD8, 1]));
    expect(pages[1], Uint8List.fromList([0xFF, 0xD8, 2]));
    expect(pages[2], Uint8List.fromList([0xFF, 0xD8, 3]));
  });

  testWidgets('角色本顶栏仅在 iOS 显示「导出 PDF」按钮，非 iOS 不显示', (tester) async {
    debugForceIOSPencilKit = true;
    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'book', 'opened': '3'});
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('导出 PDF'), findsOneWidget);

    debugForceIOSPencilKit = false;
    app.update(() {});
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('导出 PDF'), findsNothing);
  });
}
