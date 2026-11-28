import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:wakelock_plus_platform_interface/wakelock_plus_platform_interface.dart';

class FakeWakelock extends WakelockPlusPlatformInterface {
  final calls = <bool>[];
  @override
  Future<void> toggle({required bool enable}) async => calls.add(enable);
}

class TestState extends AppState {
  void setStage(Stage value) { stage = value; notifyListeners(); }
}

void main() {
  testWidgets('连接及等待时关闭常亮，进入对局开启，离开后关闭', (tester) async {
    final previous = WakelockPlusPlatformInterface.instance;
    final wakelock = FakeWakelock();
    WakelockPlusPlatformInterface.instance = wakelock;
    addTearDown(() => WakelockPlusPlatformInterface.instance = previous);
    tester.view.physicalSize = const Size(1180, 820);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final state = TestState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'waitingStory'});
    await tester.pumpWidget(TabletApp(state: state));
    await tester.pump();
    expect(wakelock.calls, [false]);
    state.applyLink({'stage': 'inGame'});
    state.setStage(Stage.inGame);
    await tester.pump();
    await tester.pump();
    expect(wakelock.calls, [false, true]);
    state.setStage(Stage.waitingStory);
    await tester.pump();
    await tester.pump();
    expect(wakelock.calls, [false, true, false]);
    state.setStage(Stage.connect);
    await tester.pump();
    await tester.pump();
    expect(wakelock.calls, [false, true, false, false]);
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    state.dispose();
  });
}
