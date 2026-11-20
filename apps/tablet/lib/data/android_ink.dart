import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../main.dart';
import 'reader_notes.dart';

/// 仅 Android 启用升级版 Flutter 手写笔引擎；iOS 保持原生 PencilKit，Web/桌面保持兼容。
bool? debugForceAndroidInk;

bool get isAndroidInkSupported =>
    debugForceAndroidInk ?? (!kIsWeb && defaultTargetPlatform == TargetPlatform.android);

enum AndroidInkTool { pen, highlighter, eraser }

class AndroidInkPoint {
  const AndroidInkPoint(this.x, this.y);

  AndroidInkPoint.fromJson(Map<String, dynamic> json)
      : x = (json['x'] as num).toDouble(),
        y = (json['y'] as num).toDouble();

  final double x;
  final double y;

  Map<String, dynamic> toJson() => {'x': x, 'y': y};
}

class AndroidInkStroke {
  const AndroidInkStroke({
    required this.tool,
    required this.color,
    required this.width,
    required this.points,
  });

  AndroidInkStroke.fromJson(Map<String, dynamic> json)
      : tool = AndroidInkTool.values.firstWhere(
          (t) => t.name == json['tool'],
          orElse: () => AndroidInkTool.pen,
        ),
        color = (json['color'] as num).toInt(),
        width = (json['width'] as num).toDouble(),
        points = [
          for (final v in (json['points'] as List<dynamic>? ?? const []))
            AndroidInkPoint.fromJson(Map<String, dynamic>.from(v as Map)),
        ];

  final AndroidInkTool tool;
  final int color;
  final double width;
  final List<AndroidInkPoint> points;

  AndroidInkStroke withPoint(AndroidInkPoint pt) => AndroidInkStroke(
        tool: tool,
        color: color,
        width: width,
        points: [...points, pt],
      );

  Map<String, dynamic> toJson() => {
        'tool': tool.name,
        'color': color,
        'width': width,
        'points': [for (final p in points) p.toJson()],
      };
}

/// Android 私有目录持久化桥接（localdm/android_notes）。
class AndroidNotesStorage {
  AndroidNotesStorage._();

  static const MethodChannel _channel = MethodChannel('localdm/android_notes');

  static Future<String?> readPage({
    required String sessionKey,
    required String roleId,
    required String pageKey,
  }) async {
    if (!isAndroidInkSupported) return null;
    try {
      return await _channel.invokeMethod<String>('readPage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': pageKey,
      });
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  static Future<void> writePage({
    required String sessionKey,
    required String roleId,
    required String pageKey,
    required String data,
  }) async {
    if (!isAndroidInkSupported) return;
    try {
      await _channel.invokeMethod<void>('writePage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': pageKey,
        'data': data,
      });
    } on MissingPluginException {
      // 测试或非 Android 静默降级
    } on PlatformException {
      // 静默降级
    }
  }

  static Future<void> clearPage({
    required String sessionKey,
    required String roleId,
    required String pageKey,
  }) async {
    if (!isAndroidInkSupported) return;
    try {
      await _channel.invokeMethod<void>('clearPage', {
        'sessionKey': sessionKey,
        'roleId': roleId,
        'pageKey': pageKey,
      });
    } on MissingPluginException {
      // 静默降级
    } on PlatformException {
      // 静默降级
    }
  }

  static Future<void> clearOtherSessions({String? keepSessionKey}) async {
    if (!isAndroidInkSupported) return;
    try {
      await _channel.invokeMethod<void>('clearOtherSessions', {
        'keepSessionKey': ?keepSessionKey,
      });
    } on MissingPluginException {
      // 静默降级
    } on PlatformException {
      // 静默降级
    }
  }
}

class _PageInkState {
  List<AndroidInkStroke> strokes = [];
  final List<List<AndroidInkStroke>> undoStack = [];
  final List<List<AndroidInkStroke>> redoStack = [];
  int version = 0;
  bool loaded = false;
  bool loading = false;
  Timer? saveTimer;
}

/// Android 全场景手写控制器：
/// 按「sessionKey + roleId + pageKey」隔离，支持每页独立撤销/重做、多色、粗细与防抖文件落盘。
class AndroidInkController extends ChangeNotifier {
  static const int maxUndoSteps = 80;

  static const List<int> palette = [
    0xFF1F2328, // 墨黑
    0xFFD93025, // 朱红
    0xFF1A73E8, // 钴蓝
    0xFF188038, // 松绿
    0xFFE37400, // 琥珀
    0xFFF4D03F, // 亮黄（荧光笔常用）
  ];

  static const List<double> widthPresets = [0.0032, 0.0055, 0.009];

  String _sessionKey = '';
  String _roleId = '';
  int _epoch = 0;

  AndroidInkTool tool = AndroidInkTool.pen;
  int colorValue = 0xFFD93025;
  int widthIndex = 1; // 0 细 / 1 中 / 2 粗

  final Map<String, _PageInkState> _pages = {};
  AndroidInkStroke? _draft;
  String? _draftPageKey;
  bool _disposed = false;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void bind(String sessionKey, String roleId, {bool notify = true}) {
    if (_sessionKey == sessionKey && _roleId == roleId) return;
    _flushAllTimers();
    _epoch++;
    _sessionKey = sessionKey;
    _roleId = roleId;
    _pages.clear();
    _draft = null;
    _draftPageKey = null;
    if (notify) _notify();
  }

  void clearOtherSessions(String? keepSessionKey) {
    _flushAllTimers();
    _epoch++;
    _pages.clear();
    _draft = null;
    _draftPageKey = null;
    unawaited(AndroidNotesStorage.clearOtherSessions(keepSessionKey: keepSessionKey));
    _notify();
  }

  void setTool(AndroidInkTool next) {
    if (tool == next) return;
    tool = next;
    _notify();
  }

  void setColor(int value) {
    if (colorValue == value) return;
    colorValue = value;
    if (tool == AndroidInkTool.eraser) {
      tool = AndroidInkTool.pen;
    }
    _notify();
  }

  void setWidthIndex(int idx) {
    final clamped = idx.clamp(0, widthPresets.length - 1);
    if (widthIndex == clamped) return;
    widthIndex = clamped;
    _notify();
  }

  _PageInkState _stateFor(String pageKey) => _pages.putIfAbsent(pageKey, _PageInkState.new);

  void ensureLoaded(String pageKey) {
    if (_sessionKey.isEmpty || _roleId.isEmpty) return;
    final state = _stateFor(pageKey);
    if (state.loaded || state.loading) return;
    state.loading = true;
    final epoch = _epoch;
    final session = _sessionKey;
    final role = _roleId;
    unawaited(() async {
      final raw = await AndroidNotesStorage.readPage(
        sessionKey: session,
        roleId: role,
        pageKey: pageKey,
      );
      if (_disposed || epoch != _epoch) return;
      state.loading = false;
      state.loaded = true;
      if (raw != null && raw.isNotEmpty) {
        try {
          final decoded = jsonDecode(raw) as List<dynamic>;
          final parsed = [
            for (final item in decoded)
              AndroidInkStroke.fromJson(Map<String, dynamic>.from(item as Map)),
          ];
          if (state.strokes.isEmpty) {
            state.strokes = parsed;
            state.version++;
          }
        } catch (_) {
          // 损坏文件静默忽略
        }
      }
      _notify();
    }());
  }

  List<AndroidInkStroke> strokesFor(String pageKey) =>
      List.unmodifiable(_pages[pageKey]?.strokes ?? const []);

  int versionFor(String pageKey) => _pages[pageKey]?.version ?? 0;

  AndroidInkStroke? draftFor(String pageKey) => _draftPageKey == pageKey ? _draft : null;

  bool canUndo(String pageKey) => (_pages[pageKey]?.undoStack.isNotEmpty) ?? false;

  bool canRedo(String pageKey) => (_pages[pageKey]?.redoStack.isNotEmpty) ?? false;

  void _pushUndo(_PageInkState state) {
    state.undoStack.add(List<AndroidInkStroke>.from(state.strokes));
    if (state.undoStack.length > maxUndoSteps) {
      state.undoStack.removeAt(0);
    }
    state.redoStack.clear();
  }

  AndroidInkPoint _normalize(Offset local, Size size) => AndroidInkPoint(
        (local.dx / math.max(size.width, 1)).clamp(0.0, 1.0),
        (local.dy / math.max(size.height, 1)).clamp(0.0, 1.0),
      );

  void beginStroke(
    String pageKey,
    Offset localPosition,
    Size size, {
    bool forceEraser = false,
  }) {
    if (size.width <= 0 || size.height <= 0) return;
    final state = _stateFor(pageKey);
    final pt = _normalize(localPosition, size);
    final activeTool = forceEraser ? AndroidInkTool.eraser : tool;

    if (activeTool == AndroidInkTool.eraser) {
      _eraseAt(pageKey, state, pt, pushUndoOnHit: true);
      return;
    }

    final effectiveColor = activeTool == AndroidInkTool.highlighter
        ? (colorValue & 0x00FFFFFF) | 0x59000000
        : (colorValue & 0x00FFFFFF) | 0xFF000000;
    final effectiveWidth = activeTool == AndroidInkTool.highlighter
        ? widthPresets[widthIndex] * 3.4
        : widthPresets[widthIndex];

    _draftPageKey = pageKey;
    _draft = AndroidInkStroke(
      tool: activeTool,
      color: effectiveColor,
      width: effectiveWidth,
      points: [pt],
    );
    _notify();
  }

  void extendStroke(
    String pageKey,
    Offset localPosition,
    Size size, {
    bool forceEraser = false,
  }) {
    if (size.width <= 0 || size.height <= 0) return;
    final pt = _normalize(localPosition, size);
    final activeTool = forceEraser ? AndroidInkTool.eraser : tool;
    if (activeTool == AndroidInkTool.eraser) {
      _eraseAt(pageKey, _stateFor(pageKey), pt, pushUndoOnHit: true);
      return;
    }
    if (_draft == null || _draftPageKey != pageKey) return;
    final last = _draft!.points.last;
    final dx = pt.x - last.x;
    final dy = pt.y - last.y;
    // 过近采样点去重，减少 2000 笔场景下的点数与 JSON 体积
    if (dx * dx + dy * dy < 0.000002) return;
    _draft = _draft!.withPoint(pt);
    _notify();
  }

  void endStroke() {
    final draft = _draft;
    final pageKey = _draftPageKey;
    _draft = null;
    _draftPageKey = null;
    if (draft == null || pageKey == null) return;
    final state = _stateFor(pageKey);
    _pushUndo(state);
    state.strokes = [...state.strokes, draft];
    state.version++;
    _scheduleSave(pageKey, state);
    _notify();
  }

  void _eraseAt(
    String pageKey,
    _PageInkState state,
    AndroidInkPoint pt, {
    required bool pushUndoOnHit,
  }) {
    const thresholdSq = 0.028 * 0.028;
    final remaining = <AndroidInkStroke>[];
    var removed = false;
    for (final s in state.strokes) {
      final hit = s.points.any((p) {
        final dx = p.x - pt.x;
        final dy = p.y - pt.y;
        return dx * dx + dy * dy <= thresholdSq;
      });
      if (hit) {
        removed = true;
      } else {
        remaining.add(s);
      }
    }
    if (!removed) return;
    if (pushUndoOnHit) _pushUndo(state);
    state.strokes = remaining;
    state.version++;
    _scheduleSave(pageKey, state);
    _notify();
  }

  void undo(String pageKey) {
    final state = _pages[pageKey];
    if (state == null || state.undoStack.isEmpty) return;
    state.redoStack.add(List<AndroidInkStroke>.from(state.strokes));
    state.strokes = state.undoStack.removeLast();
    state.version++;
    _scheduleSave(pageKey, state);
    _notify();
  }

  void redo(String pageKey) {
    final state = _pages[pageKey];
    if (state == null || state.redoStack.isEmpty) return;
    state.undoStack.add(List<AndroidInkStroke>.from(state.strokes));
    state.strokes = state.redoStack.removeLast();
    state.version++;
    _scheduleSave(pageKey, state);
    _notify();
  }

  void clearPage(String pageKey) {
    final state = _stateFor(pageKey);
    if (state.strokes.isEmpty) return;
    _pushUndo(state);
    state.strokes = [];
    state.version++;
    state.saveTimer?.cancel();
    state.saveTimer = null;
    unawaited(AndroidNotesStorage.clearPage(
      sessionKey: _sessionKey,
      roleId: _roleId,
      pageKey: pageKey,
    ));
    _notify();
  }

  void _scheduleSave(String pageKey, _PageInkState state) {
    if (_sessionKey.isEmpty || _roleId.isEmpty) return;
    state.saveTimer?.cancel();
    final session = _sessionKey;
    final role = _roleId;
    final snapshot = List<AndroidInkStroke>.from(state.strokes);
    state.saveTimer = Timer(const Duration(milliseconds: 200), () {
      final encoded = jsonEncode([for (final s in snapshot) s.toJson()]);
      unawaited(AndroidNotesStorage.writePage(
        sessionKey: session,
        roleId: role,
        pageKey: pageKey,
        data: encoded,
      ));
    });
  }

  void _flushAllTimers() {
    for (final entry in _pages.entries) {
      final timer = entry.value.saveTimer;
      if (timer != null && timer.isActive) {
        timer.cancel();
        final encoded = jsonEncode([for (final s in entry.value.strokes) s.toJson()]);
        unawaited(AndroidNotesStorage.writePage(
          sessionKey: _sessionKey,
          roleId: _roleId,
          pageKey: entry.key,
          data: encoded,
        ));
      }
      entry.value.saveTimer = null;
    }
  }

  @override
  void dispose() {
    _flushAllTimers();
    _disposed = true;
    super.dispose();
  }
}

/// Android 笔迹叠加层：
/// - 默认手写笔（PointerDeviceKind.stylus / invertedStylus）直接书写，手指留给外层缩放与翻页；
/// - 开启「用手指书写」后，单指也可书写；
/// - 双指点按 = 撤销当前页，三指点按 = 重做当前页；
/// - 已完成笔迹烘焙到 ui.Picture 离屏缓存，避免长页 2000 笔重绘卡顿。
class AndroidInkOverlay extends StatefulWidget {
  const AndroidInkOverlay({
    super.key,
    required this.pageKey,
    this.onDrawingActiveChanged,
  });

  final String pageKey;
  final ValueChanged<bool>? onDrawingActiveChanged;

  @override
  State<AndroidInkOverlay> createState() => _AndroidInkOverlayState();
}

class _AndroidInkOverlayState extends State<AndroidInkOverlay> {
  int? _activeDrawPointer;
  bool _activeForceEraser = false;

  // 多指点按检测（双指撤销 / 三指重做）
  final Map<int, Offset> _touchDownPositions = {};
  int _maxSimultaneousTouches = 0;
  DateTime? _multiTouchStart;
  bool _multiTouchMoved = false;

  // 离屏静态层缓存
  ui.Picture? _cachedPicture;
  int _cachedVersion = -1;
  Size _cachedSize = Size.zero;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final app = AppScope.of(context);
    app.androidInk.bind(app.pencilSessionKey, app.pencilRoleKey, notify: false);
    app.androidInk.ensureLoaded(widget.pageKey);
  }

  @override
  void didUpdateWidget(covariant AndroidInkOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pageKey != widget.pageKey) {
      _disposeCache();
      final app = AppScope.of(context);
      app.androidInk.bind(app.pencilSessionKey, app.pencilRoleKey, notify: false);
      app.androidInk.ensureLoaded(widget.pageKey);
    }
  }

  void _disposeCache() {
    _cachedPicture?.dispose();
    _cachedPicture = null;
    _cachedVersion = -1;
    _cachedSize = Size.zero;
  }

  @override
  void dispose() {
    _disposeCache();
    super.dispose();
  }

  bool _isStylus(PointerDeviceKind kind) =>
      kind == PointerDeviceKind.stylus || kind == PointerDeviceKind.invertedStylus;

  void _handlePointerDown(PointerDownEvent event, Size size) {
    final app = AppScope.of(context);
    final isStylus = _isStylus(event.kind);

    if (event.kind == PointerDeviceKind.touch) {
      if (_touchDownPositions.isEmpty) {
        _multiTouchStart = DateTime.now();
        _maxSimultaneousTouches = 0;
        _multiTouchMoved = false;
      }
      _touchDownPositions[event.pointer] = event.position;
      if (_touchDownPositions.length > _maxSimultaneousTouches) {
        _maxSimultaneousTouches = _touchDownPositions.length;
      }
      // 第二根手指按下时如果正在手指书写，立刻取消笔迹并让位给缩放/多指手势
      if (_touchDownPositions.length >= 2 && _activeDrawPointer != null) {
        _activeDrawPointer = null;
        _activeForceEraser = false;
        widget.onDrawingActiveChanged?.call(false);
        app.androidInk.endStroke();
      }
    }

    final shouldDraw = isStylus ||
        (app.fingerDrawing &&
            event.kind == PointerDeviceKind.touch &&
            _touchDownPositions.length == 1);
    if (!shouldDraw || _activeDrawPointer != null) return;

    _activeDrawPointer = event.pointer;
    _activeForceEraser = event.kind == PointerDeviceKind.invertedStylus;
    widget.onDrawingActiveChanged?.call(true);
    app.androidInk.beginStroke(
      widget.pageKey,
      event.localPosition,
      size,
      forceEraser: _activeForceEraser,
    );
  }

  void _handlePointerMove(PointerMoveEvent event, Size size) {
    final startPos = _touchDownPositions[event.pointer];
    if (startPos != null && (event.position - startPos).distance > 18) {
      _multiTouchMoved = true;
    }
    if (_activeDrawPointer != event.pointer) return;
    AppScope.of(context).androidInk.extendStroke(
          widget.pageKey,
          event.localPosition,
          size,
          forceEraser: _activeForceEraser,
        );
  }

  void _handlePointerUpOrCancel(PointerEvent event, {required bool cancelled}) {
    final app = AppScope.of(context);
    if (_activeDrawPointer == event.pointer) {
      _activeDrawPointer = null;
      _activeForceEraser = false;
      widget.onDrawingActiveChanged?.call(false);
      app.androidInk.endStroke();
    }

    if (event.kind == PointerDeviceKind.touch) {
      _touchDownPositions.remove(event.pointer);
      if (_touchDownPositions.isEmpty) {
        final started = _multiTouchStart;
        final maxFingers = _maxSimultaneousTouches;
        final moved = _multiTouchMoved;
        _multiTouchStart = null;
        _maxSimultaneousTouches = 0;
        _multiTouchMoved = false;

        if (!cancelled &&
            !moved &&
            started != null &&
            DateTime.now().difference(started) <= const Duration(milliseconds: 320)) {
          if (maxFingers == 2) {
            app.androidInk.undo(widget.pageKey);
          } else if (maxFingers == 3) {
            app.androidInk.redo(widget.pageKey);
          }
        }
      }
    }
  }

  ui.Picture _ensureStaticPicture(List<AndroidInkStroke> strokes, int version, Size size) {
    if (_cachedPicture != null && _cachedVersion == version && _cachedSize == size) {
      return _cachedPicture!;
    }
    _cachedPicture?.dispose();
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    _paintStrokes(canvas, size, strokes);
    _cachedPicture = recorder.endRecording();
    _cachedVersion = version;
    _cachedSize = size;
    return _cachedPicture!;
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final ink = app.androidInk;
    return AnimatedBuilder(
      animation: ink,
      builder: (context, _) => LayoutBuilder(
        builder: (context, constraints) {
          final size = constraints.biggest;
          final strokes = ink.strokesFor(widget.pageKey);
          final version = ink.versionFor(widget.pageKey);
          final draft = ink.draftFor(widget.pageKey);
          final picture = size.width > 0 && size.height > 0
              ? _ensureStaticPicture(strokes, version, size)
              : null;

          return Listener(
            behavior: HitTestBehavior.translucent,
            onPointerDown: (e) => _handlePointerDown(e, size),
            onPointerMove: (e) => _handlePointerMove(e, size),
            onPointerUp: (e) => _handlePointerUpOrCancel(e, cancelled: false),
            onPointerCancel: (e) => _handlePointerUpOrCancel(e, cancelled: true),
            child: CustomPaint(
              painter: _CachedInkPainter(picture: picture, draft: draft),
              child: const SizedBox.expand(),
            ),
          );
        },
      ),
    );
  }
}

void _paintStrokes(Canvas canvas, Size size, Iterable<AndroidInkStroke> strokes) {
  final minSide = math.min(size.width, size.height);
  for (final stroke in strokes) {
    if (stroke.points.isEmpty) continue;
    final paint = Paint()
      ..color = Color(stroke.color)
      ..strokeWidth = stroke.width * minSide
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke
      ..isAntiAlias = true;
    if (stroke.points.length == 1) {
      final pt = stroke.points.first;
      canvas.drawCircle(
        Offset(pt.x * size.width, pt.y * size.height),
        paint.strokeWidth / 2,
        paint..style = PaintingStyle.fill,
      );
      continue;
    }
    final first = stroke.points.first;
    final path = Path()..moveTo(first.x * size.width, first.y * size.height);
    for (var i = 1; i < stroke.points.length; i++) {
      final p = stroke.points[i];
      path.lineTo(p.x * size.width, p.y * size.height);
    }
    canvas.drawPath(path, paint);
  }
}

class _CachedInkPainter extends CustomPainter {
  const _CachedInkPainter({required this.picture, required this.draft});

  final ui.Picture? picture;
  final AndroidInkStroke? draft;

  @override
  void paint(Canvas canvas, Size size) {
    if (picture != null) {
      canvas.drawPicture(picture!);
    }
    if (draft != null) {
      _paintStrokes(canvas, size, [draft!]);
    }
  }

  @override
  bool shouldRepaint(_CachedInkPainter oldDelegate) =>
      !identical(oldDelegate.picture, picture) || oldDelegate.draft != draft;
}

/// Android 全场景手写工具栏：笔 / 荧光笔 / 橡皮 / 颜色 / 粗细 / 撤销 / 重做 / 清空本页。
class AndroidInkToolbar extends StatelessWidget {
  const AndroidInkToolbar({
    super.key,
    required this.pageKey,
    this.compact = false,
  });

  final String pageKey;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final ink = app.androidInk;
    final scheme = Theme.of(context).colorScheme;
    final iconColor = compact ? Colors.white : null;

    return AnimatedBuilder(
      animation: ink,
      builder: (context, _) => Row(mainAxisSize: MainAxisSize.min, children: [
        IconButton(
          tooltip: '画笔',
          color: ink.tool == AndroidInkTool.pen ? scheme.primary : iconColor,
          icon: const Icon(Icons.edit_rounded),
          onPressed: () {
            ink.setTool(AndroidInkTool.pen);
            app.readerNotes.tool = InkTool.pen;
          },
        ),
        IconButton(
          tooltip: '荧光笔',
          color: ink.tool == AndroidInkTool.highlighter ? scheme.primary : iconColor,
          icon: const Icon(Icons.highlight_rounded),
          onPressed: () {
            ink.setTool(AndroidInkTool.highlighter);
            app.readerNotes.tool = InkTool.highlighter;
          },
        ),
        IconButton(
          tooltip: '橡皮',
          color: ink.tool == AndroidInkTool.eraser ? scheme.primary : iconColor,
          icon: const Icon(Icons.cleaning_services_outlined),
          onPressed: () {
            ink.setTool(AndroidInkTool.eraser);
            app.readerNotes.tool = InkTool.eraser;
          },
        ),
        const SizedBox(width: 4),
        for (final c in AndroidInkController.palette)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: () => ink.setColor(c),
              child: Container(
                width: 22,
                height: 22,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: Color(c),
                  border: Border.all(
                    color: ink.colorValue == c
                        ? (compact ? Colors.white : scheme.primary)
                        : Colors.white24,
                    width: ink.colorValue == c ? 2.5 : 1,
                  ),
                ),
              ),
            ),
          ),
        const SizedBox(width: 6),
        PopupMenuButton<int>(
          tooltip: '笔迹粗细',
          initialValue: ink.widthIndex,
          icon: Icon(Icons.line_weight_rounded, color: iconColor),
          onSelected: ink.setWidthIndex,
          itemBuilder: (_) => const [
            PopupMenuItem(value: 0, child: Text('细')),
            PopupMenuItem(value: 1, child: Text('中')),
            PopupMenuItem(value: 2, child: Text('粗')),
          ],
        ),
        IconButton(
          tooltip: '撤销（双指点按）',
          color: iconColor,
          icon: const Icon(Icons.undo_rounded),
          onPressed: ink.canUndo(pageKey) ? () => ink.undo(pageKey) : null,
        ),
        IconButton(
          tooltip: '重做（三指点按）',
          color: iconColor,
          icon: const Icon(Icons.redo_rounded),
          onPressed: ink.canRedo(pageKey) ? () => ink.redo(pageKey) : null,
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
              ink.clearPage(pageKey);
            }
          },
        ),
      ]),
    );
  }
}
