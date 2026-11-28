import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'data/api.dart';
import 'data/app_state.dart';
import 'screens/connect.dart';
import 'screens/debug_panel.dart';
import 'screens/role_pick.dart';
import 'screens/shell.dart';
import 'screens/waiting.dart';
import 'theme.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // 一本最多六七十张卡，按详情尺寸解码每张约 7MB；默认 100MB 会边预加载边挤掉前面的，卡墙又变成一张张慢慢出。
  PaintingBinding.instance.imageCache.maximumSizeBytes = 768 << 20;
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky); // 全屏：状态栏和导航条从边缘滑出才出现
  final state = AppState();
  await state.load();
  await state.loadLocalPrefs();
  final link = Uri.base.queryParameters;
  state.applyLink(link);
  // 电脑上的平板服务托管的网页版（/app/）同源直连；装在平板上的 App 连上次存下的地址。
  // 带原型网址参数（stage=…）时留在原型假数据里。
  // 在 runApp 前发起 connect：它会同步切到等待页，避免网页端首帧挂出扫码相机请求权限。
  Future<void>? connecting;
  if (!link.containsKey('stage')) {
    final address = kIsWeb && Uri.base.path.startsWith('/app') ? Uri.base.authority : kIsWeb ? null : await TabletApi.savedAddress();
    if (address != null) connecting = state.connect(address);
  }
  runApp(TabletApp(state: state));
  await connecting;
}

/// 让任意一屏都能拿到 AppState，并在它变化时重建。
class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);

  static AppState of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;
}

class TabletApp extends StatelessWidget {
  const TabletApp({super.key, required this.state});
  final AppState state;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      state: state,
      child: ListenableBuilder(
        listenable: state,
        builder: (context, _) => MaterialApp(
          title: '绘合·Paletale',
          debugShowCheckedModeBanner: false,
          theme: buildTheme(Palette.light),
          darkTheme: buildTheme(Palette.dark),
          themeMode: switch (state.themePref) {
            ThemeModePref.system => ThemeMode.system,
            ThemeModePref.light => ThemeMode.light,
            ThemeModePref.dark => ThemeMode.dark,
          },
          home: const RootScreen(),
        ),
      ),
    );
  }
}

class RootScreen extends StatefulWidget {
  const RootScreen({super.key});

  @override
  State<RootScreen> createState() => _RootScreenState();
}

class _RootScreenState extends State<RootScreen> with WidgetsBindingObserver {
  Stage? _lastStage;
  AppState? _app;
  Future<void> _wakelockChange = Future.value();

  void _setWakelock(bool enabled) {
    _wakelockChange = _wakelockChange.then((_) => WakelockPlus.toggle(enable: enabled)).catchError((Object error) {
      debugPrint('屏幕常亮设置失败：$error');
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final app = AppScope.of(context);
    _app = app;
    if (_lastStage != app.stage) _setWakelock(app.stage == Stage.inGame);
    if (_lastStage != null && _lastStage != app.stage && app.stage != Stage.inGame) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Navigator.of(context, rootNavigator: true).popUntil((r) => r.isFirst);
      });
    }
    _lastStage = app.stage;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _app?.refreshNow();
      _setWakelock(_app?.stage == Stage.inGame);
    }
  }

  @override
  void dispose() {
    _setWakelock(false);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final screen = switch (app.stage) {
      Stage.connect => const ConnectScreen(),
      Stage.waitingStory || Stage.preparing => const WaitingScreen(),
      Stage.pickRole => const RolePickScreen(),
      Stage.inGame => const Shell(),
    };
    return Scaffold(
      endDrawer: app.showDebug ? const DebugPanel() : null,
      body: Stack(children: [
        // 各步之间用淡入淡出（Material 的 fade through），不是网页式整页跳转。
        AnimatedSwitcher(
          duration: const Duration(milliseconds: 280),
          switchInCurve: Curves.easeOutCubic,
          child: KeyedSubtree(key: ValueKey(app.stage), child: screen),
        ),
        if (app.showDebug) const DebugHandle(),
      ]),
    );
  }
}
