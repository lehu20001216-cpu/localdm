import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/talk.dart';

void main() {
  testWidgets('公开对话不再显示举手按钮', (tester) async {
    tester.view.physicalSize = const Size(1180, 820);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final state = AppState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'inGame', 'section': 'talk'});
    await tester.pumpWidget(TabletApp(state: state));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('举手'), findsNothing);
    expect(find.text('跳过'), findsNothing);
    expect(find.text('清空'), findsNothing);
  });

  testWidgets('管理员不再有发言队列操作', (tester) async {
    final state = AppState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'inGame', 'section': 'talk'});
    state.isAdmin = true;
    await tester.pumpWidget(MaterialApp(home: AppScope(state: state, child: const Scaffold(body: TalkScreen()))));
    await tester.pump();
    expect(find.text('跳过'), findsNothing);
    expect(find.text('清空'), findsNothing);
  });
}
