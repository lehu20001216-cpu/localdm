import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/cards.dart';
import 'package:shared_preferences/shared_preferences.dart';

bool showsFace(WidgetTester tester, String id, String side) =>
    tester.widgetList<Image>(find.byType(Image))
        .any((image) => image.image.toString().contains('${id}_$side.'));

void main() {
  testWidgets('I018/I019 卡墙已看过显示双面卡正文，取消恢复；单面卡不翻', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(720, 1180);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    app.applyLink({'stage': 'inGame', 'section': 'cards'});
    await tester.pumpWidget(AppScope(
      state: app,
      child: const MaterialApp(home: Scaffold(body: CardsScreen())),
    ));
    await tester.pump();
    expect(showsFace(tester, 'card-1', 'front'), isTrue);
    expect(showsFace(tester, 'card-1', 'back'), isFalse);

    app.update(() {
      app.cardViews['card-1'] = const CardViewState(seen: true, showBack: false);
      app.cardViews['card-2'] = const CardViewState(seen: true, showBack: false);
    });
    await tester.pump();
    expect(showsFace(tester, 'card-1', 'back'), isTrue);
    expect(showsFace(tester, 'card-2', 'back'), isFalse);

    app.update(() {
      app.cardViews['card-1'] = const CardViewState(seen: false, showBack: false);
    });
    await tester.pump();
    expect(showsFace(tester, 'card-1', 'front'), isTrue);
    expect(showsFace(tester, 'card-1', 'back'), isFalse);
  });
}
