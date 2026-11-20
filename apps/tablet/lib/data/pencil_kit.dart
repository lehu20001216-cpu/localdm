import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_state.dart';
import '../main.dart';

/// 草稿纸背景样式。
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

/// 仅 iOS（iPad）启用原生 PencilKit；安卓与 Web 保持原 Flutter 实现不动。
bool? debugForceIOSPencilKit;

bool get isIOSPencilKitSupported =>
    debugForceIOSPencilKit ?? (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS);

/// 全局 PencilKit 控制通道（localdm/pencil_kit）。
class PencilKitBridge {
  PencilKitBridge._();

  static const MethodChannel _channel = MethodChannel('localdm/pencil_kit');

  static Future<void> setFingerDrawing(bool enabled) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('setFingerDrawing', {'enabled': enabled});
    } on MissingPluginException {
      // 非 iOS 或测试环境静默降级
    }
  }

  static Future<void> setToolPickerVisible(bool visible) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('setToolPickerVisible', {'visible': visible});
    } on MissingPluginException {
      // 非 iOS 或测试环境静默降级
    }
  }

  static Future<void> undo({String? pageKey}) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('undo', {'pageKey': ?pageKey});
    } on MissingPluginException {
      // 静默降级
    }
  }

  static Future<void> redo({String? pageKey}) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('redo', {'pageKey': ?pageKey});
    } on MissingPluginException {
      // 静默降级
    }
  }

  static Future<void> clearPage({
    required String sessionKey,
    required String roleId,
    required String pageKey,
  }) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('clearPage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': pageKey,
      });
    } on MissingPluginException {
      // 静默降级
    }
  }

  static Future<void> clearSession({String? keepSessionKey}) async {
    if (!isIOSPencilKitSupported) return;
    try {
      await _channel.invokeMethod<void>('clearSession', {
        'keepSessionKey': ?keepSessionKey,
      });
    } on MissingPluginException {
      // 静默降级
    }
  }
}

/// iOS 整页原生 PencilKit 视图封装（UiKitView）：
/// 外层 UIScrollView 管缩放 + 原稿图/草稿纸 + 同尺寸 PKCanvasView。
class NativePencilPage extends StatefulWidget {
  const NativePencilPage({
    super.key,
    required this.pageKey,
    this.apiPath,
    this.fakeAsset,
    this.backgroundStyle,
    this.zoomEnabled = true,
    this.onZoomChanged,
  });

  final String pageKey;
  final String? apiPath;
  final String? fakeAsset;
  final DraftPaperStyle? backgroundStyle;
  final bool zoomEnabled;
  final ValueChanged<bool>? onZoomChanged;

  @override
  State<NativePencilPage> createState() => _NativePencilPageState();
}

class _NativePencilPageState extends State<NativePencilPage> {
  MethodChannel? _viewChannel;
  Uint8List? _fakeBytes;
  String? _loadedAsset;

  @override
  void initState() {
    super.initState();
    _loadFakeAssetIfNeeded();
  }

  @override
  void didUpdateWidget(covariant NativePencilPage oldWidget) {
    super.didUpdateWidget(oldWidget);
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
    } catch (_) {
      // 假图不存在时留空
    }
  }

  Map<String, dynamic> _buildParams(AppState app) {
    final api = app.api;
    final url = (api != null && widget.apiPath != null)
        ? api.base
            .resolve(
              '${widget.apiPath}?v=${Uri.encodeQueryComponent('${app.catalog.storyTitle}|${app.catalog.generation}|${app.myRoleId}')}',
            )
            .toString()
        : null;
    return <String, dynamic>{
      'sessionKey': app.pencilSessionKey,
      'roleId': app.pencilRoleKey,
      'pageKey': widget.pageKey,
      'imageUrl': ?url,
      if (api != null) 'deviceHeader': api.device,
      if (url == null && _fakeBytes != null && widget.backgroundStyle == null)
        'assetBytes': _fakeBytes,
      if (widget.backgroundStyle != null) 'backgroundStyle': widget.backgroundStyle!.wire,
      'nightMode': app.night.name,
      'fingerDrawing': app.fingerDrawing,
      'zoomEnabled': widget.zoomEnabled,
      'showToolPicker': app.pencilToolPickerVisible,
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
      if (call.method == 'onZoomChanged') {
        final args = call.arguments as Map<dynamic, dynamic>?;
        final zoomed = args?['zoomed'] == true;
        widget.onZoomChanged?.call(zoomed);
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
    // 在非 iOS 测试中开启 debugForceIOSPencilKit 时返回占位，避免在 Windows 测试宿主机触发 UiKitView 断言。
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.iOS) {
      return SizedBox.expand(
        key: ValueKey('pencil-native-${widget.pageKey}'),
        child: const ColoredBox(color: Colors.transparent),
      );
    }
    return UiKitView(
      viewType: 'localdm/pencil_canvas',
      creationParams: _buildParams(app),
      creationParamsCodec: const StandardMessageCodec(),
      onPlatformViewCreated: _onPlatformViewCreated,
      gestureRecognizers: const <Factory<OneSequenceGestureRecognizer>>{},
    );
  }
}

/// iOS PencilKit 精简工具栏：开关系统 PKToolPicker + 撤销 + 重做 + 清空本页。
class PencilKitToolbar extends StatelessWidget {
  const PencilKitToolbar({
    super.key,
    required this.pageKey,
    this.compact = false,
  });

  final String pageKey;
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
