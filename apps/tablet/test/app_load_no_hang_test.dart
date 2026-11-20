import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';

void main() {
  testWidgets('AppState.load 在未 mock SharedPreferences 时不得挂起', (tester) async {
    final app = AppState();
    await tester.runAsync(
      () => app.load().timeout(const Duration(seconds: 5)),
    );
    expect(app.catalog.roles, isNotEmpty);
  });
}
