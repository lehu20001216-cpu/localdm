import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_state.dart';
import '../main.dart';
import '../screens/reader.dart' show nightFilter;

enum DraftPaperStyle {
  blank('blank', '空白'),
  lined('lined', '横线'),
  grid('grid', '方格');

  const DraftPaperStyle(this.wire, this.label);
  final String wire;
  final String label;

  static DraftPaperStyle fromWire(String? raw) =>
      DraftPaperStyle.values.where((s) => s.wire == raw).firstOrNull ?? DraftPaperStyle.blank;
}

bool? debugForceIOSPencilKit;

bool get isIOSPencilKitSupported =>
    debugForceIOSPencilKit ?? (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS);

/// 只用笔写字：笔落下立即归画布认领，外层翻页、缩放、下滑关闭只收得到手指。
const stylusKinds = {PointerDeviceKind.stylus, PointerDeviceKind.invertedStylus};
const _fingerKinds = {PointerDeviceKind.touch};

final pencilOnlyGestureRecognizers = <Factory<OneSequenceGestureRecognizer>>{
  Factory<EagerGestureRecognizer>(() => EagerGestureRecognizer(supportedDevices: stylusKinds)),
};

Set<Factory<OneSequenceGestureRecognizer>> buildNativePencilGestureRecognizers({
  required bool tapEnabled,
  required bool longPressEnabled,
  required bool dismissEnabled,
}) =>
    <Factory<OneSequenceGestureRecognizer>>{
      Factory<EagerGestureRecognizer>(() => EagerGestureRecognizer(supportedDevices: stylusKinds)),
      if (tapEnabled) Factory<TapGestureRecognizer>(() => TapGestureRecognizer(supportedDevices: _fingerKinds)),
      if (longPressEnabled)
        Factory<LongPressGestureRecognizer>(() => LongPressGestureRecognizer(supportedDevices: _fingerKinds)),
      if (dismissEnabled)
        Factory<VerticalDragGestureRecognizer>(() => VerticalDragGestureRecognizer(supportedDevices: _fingerKinds)),
    };

class PencilKitBridge {
  PencilKitBridge._();

  static const MethodChannel _channel = MethodChannel('localdm/pencil_kit');

  static Future<void> _invoke(String method, Map<String, Object?> args) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>(method, args);
    } on MissingPluginException {
      return;
    }
  }

  static Future<void> setToolPickerVisible(bool visible) =>
      _invoke('setToolPickerVisible', {'visible': visible});

  static Future<void> undo({String? pageKey}) =>
      _invoke('undo', {'pageKey': ?pageKey});

  static Future<void> redo({String? pageKey}) =>
      _invoke('redo', {'pageKey': ?pageKey});

  static Future<void> clearPage({
    required String sessionKey,
    required String roleId,
    String? pageKey,
  }) =>
      _invoke('clearPage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': ?pageKey,
      });

  static Future<void> clearSession({String? keepSessionKey}) =>
      _invoke('clearSession', {'keepSessionKey': ?keepSessionKey});

  static Future<void> preloadImages(List<String> urls, {String? deviceHeader, String? secretHeader}) =>
      urls.isEmpty
          ? Future<void>.value()
          : _invoke('preloadImages', {
              'urls': urls,
              if (deviceHeader != null && deviceHeader.isNotEmpty) 'deviceHeader': deviceHeader,
              if (secretHeader != null && secretHeader.isNotEmpty) 'secretHeader': secretHeader,
            });
}

class NativePencilPage extends StatefulWidget {
  const NativePencilPage({
    super.key,
    required this.pageKey,
    this.apiPath,
    this.fakeAsset,
    this.backgroundStyle,
    this.zoomEnabled = true,
    this.onZoomChanged,
    this.placeholder,
    this.onTap,
    this.onLongPress,
    this.onDismissDragUpdate,
    this.onDismissDragEnd,
  });

  final String pageKey;
  final String? apiPath;
  final String? fakeAsset;
  final DraftPaperStyle? backgroundStyle;
  final bool zoomEnabled;
  final ValueChanged<bool>? onZoomChanged;

  /// Flutter 已缓存的同一张图：原生画布还没取到图或还没摆好位置时先垫在下面，不留白也不跳动。
  final ImageProvider? placeholder;

  /// 手指单击 / 长按（原生识别，笔不触发）。缩放开着时单击要等双击判定落空。
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;

  /// 未放大时单指下拉关闭回调（由原生识别，不与双指缩放冲突）。
  final ValueChanged<double>? onDismissDragUpdate;
  final ValueChanged<double>? onDismissDragEnd;

  @override
  State<NativePencilPage> createState() => _NativePencilPageState();
}

class _NativePencilPageState extends State<NativePencilPage> {
  MethodChannel? _viewChannel;
  Uint8List? _fakeBytes;
  String? _loadedAsset;
  bool _nativeReady = false;
  late Set<Factory<OneSequenceGestureRecognizer>> _gestureRecognizers;

  bool get _tapEnabled => widget.onTap != null;
  bool get _longPressEnabled => widget.onLongPress != null;
  bool get _dismissEnabled => widget.onDismissDragUpdate != null || widget.onDismissDragEnd != null;

  @override
  void initState() {
    super.initState();
    _gestureRecognizers = buildNativePencilGestureRecognizers(
      tapEnabled: _tapEnabled,
      longPressEnabled: _longPressEnabled,
      dismissEnabled: _dismissEnabled,
    );
    _loadFakeAssetIfNeeded();
  }

  @override
  void didUpdateWidget(covariant NativePencilPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldTap = oldWidget.onTap != null;
    final oldLongPress = oldWidget.onLongPress != null;
    final oldDismiss = oldWidget.onDismissDragUpdate != null || oldWidget.onDismissDragEnd != null;
    if (oldTap != _tapEnabled || oldLongPress != _longPressEnabled || oldDismiss != _dismissEnabled) {
      _gestureRecognizers = buildNativePencilGestureRecognizers(
        tapEnabled: _tapEnabled,
        longPressEnabled: _longPressEnabled,
        dismissEnabled: _dismissEnabled,
      );
    }
    if (oldWidget.pageKey != widget.pageKey ||
        oldWidget.apiPath != widget.apiPath ||
        oldWidget.fakeAsset != widget.fakeAsset ||
        oldWidget.backgroundStyle != widget.backgroundStyle) {
      _nativeReady = false;
    }
    if (oldWidget.fakeAsset != widget.fakeAsset) {
      _loadFakeAssetIfNeeded();
    }
    _pushConfig();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _pushConfig();
  }

  Future<void> _loadFakeAssetIfNeeded() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.iOS) return;
    final asset = widget.fakeAsset;
    if (asset == null || widget.backgroundStyle != null) {
      _fakeBytes = null;
      _loadedAsset = null;
      return;
    }
    if (_loadedAsset == asset && _fakeBytes != null) return;
    try {
      final data = await rootBundle.load(asset);
      if (!mounted || widget.fakeAsset != asset) return;
      _loadedAsset = asset;
      _fakeBytes = data.buffer.asUint8List();
      if (_viewChannel != null) {
        _pushConfig();
      } else {
        setState(() {});
      }
    } catch (_) {}
  }

  Map<String, dynamic> _buildParams(AppState app) {
    final api = app.api;
    final local = widget.apiPath == null ? null :
        app.localReaderUrl(widget.apiPath!) ?? app.localCardUrl(widget.apiPath!);
    final url = local ?? ((api != null && widget.apiPath != null)
        ? api.base
            .resolve(
              '${widget.apiPath}?v=${Uri.encodeQueryComponent('${app.catalog.storyTitle}|${app.catalog.generation}|${app.catalog.sessionId ?? app.sessionId}|${app.myRoleId}')}',
            )
            .toString()
        : null);
    return <String, dynamic>{
      'sessionKey': app.pencilSessionKey,
      'roleId': app.pencilRoleKey,
      'pageKey': widget.pageKey,
      'imageUrl': ?url,
      if (api != null) 'deviceHeader': api.device,
      if (api != null && api.secret != null && api.secret!.isNotEmpty) 'secretHeader': api.secret,
      if (url == null && _fakeBytes != null && widget.backgroundStyle == null)
        'assetBytes': _fakeBytes,
      if (widget.backgroundStyle != null) 'backgroundStyle': widget.backgroundStyle!.wire,
      'nightMode': app.night.name,
      'zoomEnabled': widget.zoomEnabled,
      'tapEnabled': widget.onTap != null,
      'longPressEnabled': widget.onLongPress != null,
      'dismissEnabled': widget.onDismissDragUpdate != null || widget.onDismissDragEnd != null,
      'showToolPicker': app.pencilToolPickerVisible && !app.immersive,
    };
  }

  void _pushConfig() {
    final channel = _viewChannel;
    if (channel == null || !mounted) return;
    final app = AppScope.of(context);
    unawaited(
      channel.invokeMethod<void>('updateConfig', _buildParams(app)).catchError((_) {}),
    );
  }

  void _onPlatformViewCreated(int viewId) {
    final channel = MethodChannel('localdm/pencil_canvas_$viewId');
    _viewChannel = channel;
    channel.setMethodCallHandler((call) async {
      switch (call.method) {
        case 'onReady':
          if (!_nativeReady && mounted) setState(() => _nativeReady = true);
        case 'onZoomChanged':
          final args = call.arguments as Map<dynamic, dynamic>?;
          widget.onZoomChanged?.call(args?['zoomed'] == true);
        case 'onTap':
          widget.onTap?.call();
        case 'onLongPress':
          widget.onLongPress?.call();
        case 'onDismissDragUpdate':
          final args = call.arguments as Map<dynamic, dynamic>?;
          final dy = (args?['dy'] as num?)?.toDouble();
          if (dy != null) widget.onDismissDragUpdate?.call(dy);
        case 'onDismissDragEnd':
          final args = call.arguments as Map<dynamic, dynamic>?;
          final vy = (args?['velocityY'] as num?)?.toDouble() ?? 0;
          widget.onDismissDragEnd?.call(vy);
      }
    });
    _pushConfig();
  }

  @override
  void dispose() {
    _viewChannel?.setMethodCallHandler(null);
    _viewChannel = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final placeholder = widget.placeholder;
    // 非 iOS 测试宿主上用假画布代替 UiKitView：手势和原生一致（只认手指，缩放开着时有双击）。
    final Widget surface = kIsWeb || defaultTargetPlatform != TargetPlatform.iOS
        ? GestureDetector(
            key: ValueKey('pencil-native-${widget.pageKey}'),
            behavior: HitTestBehavior.opaque,
            supportedDevices: const {PointerDeviceKind.touch},
            onTap: widget.onTap,
            onLongPress: widget.onLongPress,
            onDoubleTap: widget.zoomEnabled && widget.onTap != null ? () {} : null,
            child: const SizedBox.expand(),
          )
        : UiKitView(
            viewType: 'localdm/pencil_canvas',
            creationParams: _buildParams(app),
            creationParamsCodec: const StandardMessageCodec(),
            onPlatformViewCreated: _onPlatformViewCreated,
            gestureRecognizers: _gestureRecognizers,
          );
    if (placeholder == null) return surface;
    // 原生画布底色透明，始终叠在占位图上：原生原稿图没加载出来也照样能写、能点。
    // 不能等原生「就绪」再显示 UiKitView——Opacity 0 的平台视图不参与合成，笔和点击全部收不到。
    // 原生就绪后撤掉底层占位图，避免缩放/回弹时露出静止占位图造成重影。
    return Stack(fit: StackFit.expand, children: [
      if (!_nativeReady)
        Center(
          child: nightFilter(
            app.night,
            Image(image: placeholder, fit: BoxFit.contain, gaplessPlayback: true, errorBuilder: (_, _, _) => const SizedBox()),
          ),
        ),
      surface,
    ]);
  }
}

class PencilKitToolbar extends StatelessWidget {
  const PencilKitToolbar({
    super.key,
    required this.pageKey,
    this.compact = false,
  });

  final String? pageKey;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final scheme = Theme.of(context).colorScheme;
    final iconColor = compact ? Colors.white : null;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      IconButton(
        tooltip: app.pencilToolPickerVisible ? '隐藏画笔工具' : '显示画笔工具',
        color: app.pencilToolPickerVisible ? scheme.primary : iconColor,
        icon: Icon(app.pencilToolPickerVisible ? Icons.edit_rounded : Icons.edit_outlined),
        onPressed: () => app.setPencilToolPickerVisible(!app.pencilToolPickerVisible),
      ),
      IconButton(
        tooltip: '撤销（双指点按）',
        color: iconColor,
        icon: const Icon(Icons.undo_rounded),
        onPressed: () => PencilKitBridge.undo(pageKey: pageKey),
      ),
      IconButton(
        tooltip: '重做（三指点按）',
        color: iconColor,
        icon: const Icon(Icons.redo_rounded),
        onPressed: () => PencilKitBridge.redo(pageKey: pageKey),
      ),
      IconButton(
        tooltip: '清空本页笔迹',
        color: iconColor,
        icon: const Icon(Icons.delete_sweep_outlined),
        onPressed: () async {
          final yes = await showDialog<bool>(
            context: context,
            builder: (ctx) => AlertDialog(
              title: const Text('清空本页笔迹？'),
              content: const Text('仅清空当前这一页的手写笔迹，不影响其他页。'),
              actions: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
                FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('清空')),
              ],
            ),
          );
          if (yes == true) {
            await PencilKitBridge.clearPage(
              sessionKey: app.pencilSessionKey,
              roleId: app.pencilRoleKey,
              pageKey: pageKey,
            );
          }
        },
      ),
    ]);
  }
}
