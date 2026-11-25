import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';

void main() {
  testWidgets('scratchpad_portrait_divider_has_32_logical_pixel_hit_target_and_preserves_drag_and_drawing', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final app = AppState();
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'clean': '1', 'section': 'book', 'opened': '3'});
    tester.view.physicalSize = const Size(768, 1024);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(TabletApp(state: app));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('scratch-panel-toggle')).first);
    await tester.pump(const Duration(milliseconds: 400));
    final divider = find.byKey(const ValueKey('scratch-panel-divider'));
    expect(divider, findsOneWidget);
    expect(tester.getSize(divider).width, 32);
    final before = app.scratchPanelFraction;
    await tester.dragFrom(tester.getTopLeft(divider) + Offset(3, tester.getSize(divider).height / 2), const Offset(-100, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, greaterThan(before));
    await tester.drag(divider, const Offset(-2000, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, AppState.scratchPanelMax);
    await tester.drag(divider, const Offset(2000, 0));
    await tester.pump();
    expect(app.scratchPanelFraction, AppState.scratchPanelMin);
  });
  for (final dpr in [1.0, 2.0, 3.0]) {
    testWidgets('scratchpad_divider_real_edges_at_dpr_$dpr', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final app = AppState();
      await tester.runAsync(app.load);
      app.applyLink({'stage': 'inGame', 'clean': '1', 'section': 'book', 'opened': '3'});
      tester.view.devicePixelRatio = dpr;
      tester.view.physicalSize = Size(768 * dpr, 1024 * dpr);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(TabletApp(state: app));
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.byKey(const ValueKey('scratch-panel-toggle')).first);
      await tester.pump(const Duration(milliseconds: 400));
      final divider = find.byKey(const ValueKey('scratch-panel-divider'));
      expect(tester.getSize(divider).width, 32);
      final page = app.scratchpadPage;
      final count = app.scratchpadPageCount;
      for (final offset in [1.0, 16.0, 31.0]) {
        app.setScratchPanelFraction(0.4);
        await tester.pump();
        final rect = tester.getRect(divider);
        await tester.dragFrom(Offset(rect.left + offset, rect.center.dy), const Offset(-80, 0));
        await tester.pump();
        expect(app.scratchPanelFraction, greaterThan(0.4), reason: 'hit offset=$offset');
        expect(app.scratchpadPage, page);
        expect(app.scratchpadPageCount, count);
      }
      final before = app.scratchPanelFraction;
      final rect = tester.getRect(divider);
      await tester.dragFrom(Offset(rect.left - 8, rect.center.dy), const Offset(80, 0));
      await tester.pump();
      expect(app.scratchPanelFraction, before);
      await tester.pumpWidget(const SizedBox.shrink());
      app.dispose();
    });
  }
}
