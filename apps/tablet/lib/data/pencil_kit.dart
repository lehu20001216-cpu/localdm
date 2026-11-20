import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_state.dart';
import '../main.dart';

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

final pencilOnlyGestureRecognizers = <Factory<OneSequenceGestureRecognizer>>{
  Factory<OneSequenceGestureRecognizer>(() => EagerGestureRecognizer(supportedDevices: stylusKinds)),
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
    required String pageKey,
  }) =>
      _invoke('clearPage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': pageKey,
      });

  static Future<void> clearSession({String? keepSessionKey}) =>
      _invoke('clearSession', {'keepSessionKey': ?keepSessionKey});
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
    } catch (_) {}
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
      gestureRecognizers: pencilOnlyGestureRecognizers,
    );
  }
}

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
