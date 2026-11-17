import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 原稿批注只在本机保存，按本局、角色、物理页隔离。
enum InkTool { off, pen, highlighter, eraser }

class InkPoint {
  const InkPoint(this.x, this.y);

  InkPoint.fromJson(Map<String, dynamic> json)
      : x = (json['x'] as num).toDouble(),
        y = (json['y'] as num).toDouble();

  final double x;
  final double y;

  Map<String, dynamic> toJson() => {'x': x, 'y': y};
}

class InkStroke {
  const InkStroke({
    required this.tool,
    required this.color,
    required this.width,
    required this.points,
  });

  InkStroke.fromJson(Map<String, dynamic> json)
      : tool = InkTool.values.firstWhere(
          (tool) => tool.name == json['tool'],
          orElse: () => InkTool.pen,
        ),
        color = (json['color'] as num).toInt(),
        width = (json['width'] as num).toDouble(),
        points = [
          for (final value in json['points'] as List<dynamic>)
            InkPoint.fromJson(Map<String, dynamic>.from(value as Map)),
        ];

  final InkTool tool;
  final int color;
  final double width;
  final List<InkPoint> points;

  InkStroke withPoint(InkPoint point) => InkStroke(
        tool: tool, color: color, width: width, points: [...points, point],
      );

  Map<String, dynamic> toJson() => {
        'tool': tool.name,
        'color': color,
        'width': width,
        'points': [for (final point in points) point.toJson()],
      };
}

class NotebookEntry {
  const NotebookEntry({
    required this.id,
    required this.page,
    required this.text,
    this.blockId,
    this.quote,
  });

  NotebookEntry.fromJson(Map<String, dynamic> json)
      : id = json['id'] as String,
        page = (json['page'] as num).toInt(),
        text = json['text'] as String? ?? '',
        blockId = json['blockId'] as String?,
        quote = json['quote'] as String?;

  final String id;
  final int page;
  final String text;
  final String? blockId;
  final String? quote;

  Map<String, dynamic> toJson() => {
        'id': id,
        'page': page,
        'text': text,
        if (blockId != null) 'blockId': blockId,
        if (quote != null) 'quote': quote,
      };
}

/// 只有本局本人角色的笔记进入内存；异步读取用 epoch 拦截切局迟到数据。
class ReaderNotes extends ChangeNotifier {
  String? _sessionId;
  String? _roleId;
  int _epoch = 0;
  bool _disposed = false;
  int _entryIndex = 0;
  final Map<int, List<InkStroke>> _byPage = {};
  final List<NotebookEntry> _entries = [];
  Future<void> _pendingWrites = Future<void>.value();

  /// 连续画线和快速摘录也按操作顺序保存，防止旧写入覆盖新内容。
  void _scheduleWrite(String key, String value) {
    _pendingWrites = _pendingWrites.then((_) async {
      final preferences = await SharedPreferences.getInstance();
      await preferences.setString(key, value);
    });
  }

  @visibleForTesting
  Future<void> flush() => _pendingWrites;
  InkStroke? _draft;
  int? _draftPage;
  InkTool tool = InkTool.off;
  String? highlightedBlockId;
  bool notebookVisible = false;

  @override
  void dispose() {
    _disposed = true;
    _epoch++;
    super.dispose();
  }

  List<NotebookEntry> get entries => List.unmodifiable(_entries);
  bool get isBound => _sessionId != null && _roleId != null;
  InkStroke? draftFor(int page) => _draftPage == page ? _draft : null;
  List<InkStroke> strokesFor(int page) => List.unmodifiable(_byPage[page] ?? []);

  String _scope(String kind) =>
      'localdm.' + kind + '.v1.' +
      Uri.encodeComponent(_sessionId!) + '::' + Uri.encodeComponent(_roleId!);
  String _pageKey(int page) => _scope('ink') + '.page.' + page.toString();

  Future<void> bind(String? sessionId, String? roleId) async {
    if (_disposed) return;
    final session = sessionId?.isNotEmpty == true ? sessionId : null;
    final role = roleId?.isNotEmpty == true ? roleId : null;
    if (_sessionId == session && _roleId == role) return;

    final epoch = ++_epoch;
    _sessionId = session;
    _roleId = role;
    _byPage.clear();
    _entries.clear();
    _draft = null;
    _draftPage = null;
    highlightedBlockId = null;
    tool = InkTool.off;
    notebookVisible = false;
    notifyListeners();
    if (!isBound) return;

    final inkPrefix = _scope('ink') + '.page.';
    final notebookKey = _scope('notebook');
    await _pendingWrites;
    if (epoch != _epoch) return;
    final preferences = await SharedPreferences.getInstance();
    if (epoch != _epoch) return;

    for (final key in preferences.getKeys().where((key) => key.startsWith(inkPrefix))) {
      final page = int.tryParse(key.substring(inkPrefix.length));
      final raw = preferences.getString(key);
      if (page == null || page < 1 || raw == null) continue;
      try {
        _byPage[page] = [
          for (final item in jsonDecode(raw) as List<dynamic>)
            InkStroke.fromJson(Map<String, dynamic>.from(item as Map)),
        ];
      } on FormatException {
        // 无效旧缓存不扩散到其他角色；保留其它页的有效笔记。
      } on TypeError {
        // 旧版数据格式不符合约定，跳过该页。
      }
    }
    final rawNotebook = preferences.getString(notebookKey);
    if (rawNotebook != null) {
      try {
        _entries.addAll([
          for (final item in jsonDecode(rawNotebook) as List<dynamic>)
            NotebookEntry.fromJson(Map<String, dynamic>.from(item as Map)),
        ]);
      } on FormatException {
        // 无效本地笔记不阻断阅读。
      } on TypeError {
        // 旧版笔记结构不匹配时使用空列表。
      }
    }
    if (epoch == _epoch) notifyListeners();
  }

  void selectTool(InkTool next) {
    tool = tool == next ? InkTool.off : next;
    _draft = null;
    _draftPage = null;
    notifyListeners();
  }

  void setNotebookVisible(bool visible) {
    notebookVisible = visible;
    notifyListeners();
  }

  void selectBlock(String? blockId) {
    highlightedBlockId = blockId;
    notifyListeners();
  }

  InkPoint _normalize(Offset position, Size size) => InkPoint(
        (position.dx / math.max(size.width, 1)).clamp(0.0, 1.0).toDouble(),
        (position.dy / math.max(size.height, 1)).clamp(0.0, 1.0).toDouble(),
      );

  void beginStroke(int page, Offset position, Size size) {
    if (!isBound || tool == InkTool.off) return;
    final point = _normalize(position, size);
    if (tool == InkTool.eraser) {
      eraseNear(page, point);
      return;
    }
    _draftPage = page;
    _draft = InkStroke(
      tool: tool,
      color: tool == InkTool.highlighter
          ? const Color(0x99FFE062).toARGB32()
          : const Color(0xFF2A6BC9).toARGB32(),
      width: tool == InkTool.highlighter ? 0.020 : 0.0037,
      points: [point],
    );
    notifyListeners();
  }

  void extendStroke(Offset position, Size size) {
    if (_draft == null) return;
    final point = _normalize(position, size);
    final last = _draft!.points.last;
    if ((point.x - last.x).abs() + (point.y - last.y).abs() < 0.001) return;
    _draft = _draft!.withPoint(point);
    notifyListeners();
  }

  void endStroke() {
    if (_draft == null || _draftPage == null || !isBound) return;
    final page = _draftPage!;
    (_byPage[page] ??= []).add(_draft!);
    _draft = null;
    _draftPage = null;
    notifyListeners();
    _savePage(page);
  }

  void eraseNear(int page, InkPoint point) {
    final strokes = _byPage[page];
    if (strokes == null || strokes.isEmpty) return;
    var closest = -1;
    var distance = double.infinity;
    for (var i = 0; i < strokes.length; i++) {
      for (final p in strokes[i].points) {
        final d = math.sqrt(math.pow(p.x - point.x, 2) + math.pow(p.y - point.y, 2));
        if (d < distance) {
          distance = d;
          closest = i;
        }
      }
    }
    if (closest < 0 || distance > 0.035) return;
    strokes.removeAt(closest);
    notifyListeners();
    unawaited(_savePage(page));
  }

  void _savePage(int page) {
    if (!isBound) return;
    final key = _pageKey(page);
    final body = jsonEncode([for (final stroke in _byPage[page] ?? []) stroke.toJson()]);
    _scheduleWrite(key, body);
  }

  void addText(String text, {required int page}) {
    if (!isBound || text.trim().isEmpty) return;
    _entries.insert(0, NotebookEntry(
      id: DateTime.now().microsecondsSinceEpoch.toString() + '-' + (++_entryIndex).toString(),
      page: page,
      text: text.trim(),
    ));
    notifyListeners();
    _saveNotebook();
  }

  void quoteBlock(String blockId, String quote, {required int page}) {
    if (!isBound || quote.trim().isEmpty) return;
    highlightedBlockId = blockId;
    _entries.insert(0, NotebookEntry(
      id: DateTime.now().microsecondsSinceEpoch.toString() + '-' + (++_entryIndex).toString(),
      page: page,
      text: '',
      blockId: blockId,
      quote: quote,
    ));
    notifyListeners();
    unawaited(_saveNotebook());
  }

  void removeEntry(String id) {
    _entries.removeWhere((entry) => entry.id == id);
    notifyListeners();
    unawaited(_saveNotebook());
  }

  void _saveNotebook() {
    if (!isBound) return;
    final key = _scope('notebook');
    final body = jsonEncode([for (final entry in _entries) entry.toJson()]);
    _scheduleWrite(key, body);
  }
}
