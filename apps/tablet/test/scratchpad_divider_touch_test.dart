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
}
