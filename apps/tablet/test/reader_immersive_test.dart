import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/reader.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  for (final size in [const Size(820, 1180), const Size(1180, 820)]) {
    testWidgets('I016/I017 阅读器单击不隐式沉浸、按钮可往返切换：$size', (tester) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final app = AppState();
      addTearDown(app.dispose);
      await tester.runAsync(app.load);
      app.applyLink({'stage': 'inGame', 'section': 'book', 'page': '1', 'opened': '12'});
      await tester.pumpWidget(TabletApp(state: app));
      await tester.pumpAndSettle();
      expect(app.immersive, isFalse);
      await tester.tapAt(Offset(size.width / 2, size.height / 2));
      await tester.pumpAndSettle();
      expect(app.immersive, isFalse);
      // 横屏点原稿页仍可进入单页放大；放大不是沉浸，先关闭放大页再检查显式入口。
      if (find.byType(PageViewer).evaluate().isNotEmpty) {
        await tester.tap(find.byTooltip('关闭'));
        await tester.pumpAndSettle();
        expect(app.immersive, isFalse);
      }
      await tester.tap(find.byTooltip('收起控件'));
      await tester.pumpAndSettle();
      expect(app.immersive, isTrue);
      expect(find.byTooltip('显示导航和控件'), findsOneWidget);
      await tester.tap(find.byTooltip('显示导航和控件'));
      await tester.pumpAndSettle();
      expect(app.immersive, isFalse);
    });
  }
}
