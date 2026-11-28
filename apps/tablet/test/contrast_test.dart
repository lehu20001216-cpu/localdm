import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/reader.dart';
import 'package:localdm_tablet/screens/role_pick.dart';
import 'package:localdm_tablet/theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

// 设计里用到的每一对文字/底色都要 ≥4.5:1（WCAG AA 正文），图形边界都要 ≥3.0:1（WCAG 1.4.11）。
void main() {
  for (final (name, scheme) in [('深色', Palette.dark), ('浅色', Palette.light)]) {
    test('$name配色文字对比度 ≥ 4.5', () {
      for (final (pair, fg, bg) in Palette.textPairs(scheme)) {
        final ratio = contrast(fg, bg);
        // ignore: avoid_print
        print('$name | $pair | ${ratio.toStringAsFixed(2)}');
        expect(ratio, greaterThanOrEqualTo(4.5), reason: '$name $pair');
      }
    });

    test('$name配色图形与锁徽章对比度 ≥ 3.0', () {
      for (final (pair, fg, bg) in Palette.graphicPairs(scheme)) {
        final ratio = contrast(fg, bg);
        // ignore: avoid_print
        print('$name | $pair | ${ratio.toStringAsFixed(2)}');
        expect(ratio, greaterThanOrEqualTo(3.0), reason: '$name $pair');
      }
    });

    testWidgets('$name选角页已被认领锁图标与卡片/圆底对比度 ≥ 3.0', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final app = AppState();
      addTearDown(app.dispose);
      await tester.runAsync(app.load);
      app.stage = Stage.pickRole;
      app.catalog = Catalog.fromJson({
        'storyTitle': '合成对局',
        'storyState': 'Ready',
        'generation': 0,
        'roles': [
          {'roleId': 'role-1', 'displayName': '一号角色'},
          {'roleId': 'role-2', 'displayName': '二号角色'},
        ],
        'cards': <Object>[],
        'claimedRoles': ['role-2'],
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(scheme),
          home: AppScope(state: app, child: const Scaffold(body: RolePickScreen())),
        ),
      );
      await tester.pumpAndSettle();

      final icon = tester.widget<Icon>(find.byIcon(Icons.lock_outline_rounded));
      final avatar = tester.widget<CircleAvatar>(
        find.ancestor(of: find.byIcon(Icons.lock_outline_rounded), matching: find.byType(CircleAvatar)),
      );
      final card = tester.widget<Material>(
        find.ancestor(of: find.byIcon(Icons.lock_outline_rounded), matching: find.byType(Material)).first,
      );
      final fg = icon.color!;
      final avatarBg = avatar.backgroundColor!;
      final cardBg = card.color!;
      expect(contrast(fg, avatarBg), greaterThanOrEqualTo(3.0), reason: '$name 锁图标 / 圆底');
      expect(contrast(fg, cardBg), greaterThanOrEqualTo(3.0), reason: '$name 锁图标 / 卡片底');
    });
  }

  // 原稿夜读：用 reader.dart 里同样的矩阵算扫描页纸色和字色变换后的对比度。
  // 纸 (246,242,233)、字 (52,46,40) 取自占位页；真实扫描页要用真页抽样复核。
  test('原稿夜读后纸与字的对比度 ≥ 4.5', () {
    Color apply(List<double> m, Color c) {
      double ch(int row) => ((m[row * 5] * c.r * 255 + m[row * 5 + 1] * c.g * 255 + m[row * 5 + 2] * c.b * 255 + m[row * 5 + 4]) / 255).clamp(0, 1);
      return Color.from(alpha: 1, red: ch(0), green: ch(1), blue: ch(2));
    }

    const paper = Color(0xFFF6F2E9), ink = Color(0xFF342E28);
    for (final (name, m) in [('原样', identityMatrix), ('压暗', dimMatrix), ('反白', invertMatrix)]) {
      final ratio = contrast(apply(m, ink), apply(m, paper));
      // ignore: avoid_print
      print('原稿夜读 | $name | ${ratio.toStringAsFixed(2)}');
      expect(ratio, greaterThanOrEqualTo(4.5), reason: name);
    }
  });
}
