import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:localdm_tablet/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('I015 人物介绍独立于角色认领且旧包无介绍能降级', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    app.stage = Stage.pickRole;
    app.catalog = Catalog.fromJson({
      'storyTitle': '合成对局',
      'storyState': 'Ready',
      'generation': 0,
      'roles': [
        {'roleId': 'public-role', 'displayName': '公开角色',
         'publicDescription': '此人物介绍经确认可公开'},
        {'roleId': 'legacy-role', 'displayName': '旧版角色'},
      ],
      'cards': <Object>[],
      'claimedRoles': <String>[],
    });
    await tester.pumpWidget(TabletApp(state: app));
    await tester.pumpAndSettle();
    expect(find.text('人物介绍'), findsOneWidget);
    expect(find.text('暂无人物介绍'), findsNothing);
    await tester.tap(find.text('人物介绍'));
    await tester.pumpAndSettle();
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('此人物介绍经确认可公开')), findsOneWidget);
    expect(app.claiming, isFalse);
    expect(app.myRoleId, isNull);
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(app.stage, Stage.pickRole);
  });

  testWidgets('选角卡片显示一句话摘要，点开人物介绍查看全文', (tester) async {
    final app = AppState();
    addTearDown(app.dispose);
    await tester.runAsync(app.load);
    app.stage = Stage.pickRole;
    app.catalog = Catalog.fromJson({
      'storyTitle': '合成对局',
      'storyState': 'Ready',
      'generation': 0,
      'roles': [
        {
          'roleId': 'public-role',
          'displayName': '公开角色',
          'publicDescription': '第一句公开摘要。第二句补充说明与更多公开设定。',
        },
      ],
      'cards': <Object>[],
      'claimedRoles': <String>[],
    });
    await tester.pumpWidget(TabletApp(state: app));
    await tester.pumpAndSettle();
    expect(find.text('第一句公开摘要。'), findsOneWidget);
    expect(find.text('第一句公开摘要。第二句补充说明与更多公开设定。'), findsNothing);
    await tester.tap(find.text('人物介绍'));
    await tester.pumpAndSettle();
    expect(find.text('第一句公开摘要。第二句补充说明与更多公开设定。'), findsOneWidget);
  });

  test('I014 旧版角色可选字段不影响 JSON 解析', () {
    final old = Role.fromJson({'roleId': 'old', 'displayName': '合成角色'});
    expect(old.publicDescription, isNull);
    expect(old.publicImageUrl, isNull);
  });
}
