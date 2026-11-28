import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/talk.dart';

void main() {
  testWidgets('举手队列突出当前发言人', (tester) async {
    tester.view.physicalSize = const Size(1180, 820);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final state = AppState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'inGame', 'section': 'talk'});
    state.floorQueue = state.catalog.roles.take(2).toList();
    await tester.pumpWidget(TabletApp(state: state));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('举手'), findsOneWidget);
    final first = tester.widget<Chip>(find.ancestor(of: find.text(state.floorQueue.first.displayName), matching: find.byType(Chip)).first);
    final second = tester.widget<Chip>(find.ancestor(of: find.text(state.floorQueue.last.displayName), matching: find.byType(Chip)).first);
    expect(first.backgroundColor, isNotNull);
    expect(second.backgroundColor, isNull);
    expect(find.text('跳过'), findsNothing);
    expect(find.text('清空'), findsNothing);
  });

  testWidgets('管理员可见跳过与清空按钮', (tester) async {
    final state = AppState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'inGame', 'section': 'talk'});
    state.isAdmin = true;
    state.floorQueue = state.catalog.roles.take(1).toList();
    await tester.pumpWidget(MaterialApp(home: AppScope(state: state, child: const Scaffold(body: TalkScreen()))));
    await tester.pump();
    expect(find.text('跳过'), findsOneWidget);
    expect(find.text('清空'), findsOneWidget);
  });
}
