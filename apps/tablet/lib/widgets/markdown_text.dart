import 'package:flutter/material.dart';

enum _SpanKind { plain, bold, italic, boldItalic, code }

class _SpanPart {
  _SpanPart(this.text, this.kind);
  String text;
  final _SpanKind kind;
}

final _fenceLine = RegExp(r'^\s*(```|~~~)');
final _horizontalRule = RegExp(r'^\s*(?:[-*_]\s*){3,}$');
final _tableSeparator = RegExp(r'^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$');
final _quotePrefix = RegExp(r'^\s{0,3}(?:>[ \t]?)+');
final _headingPrefix = RegExp(r'^\s{0,3}#{1,6}[ \t]+');
final _bulletPrefix = RegExp(r'^\s*[-*+][ \t]+');

/// 把轻量行内 Markdown 渲染成富文本，保留算式（如 `2 * 3 = 6`）和下划线标识（如 `card_1`）。
Widget markdownText(
  String text, {
  required TextStyle style,
  int? maxLines,
  TextOverflow? overflow,
}) {
  final spans = buildMarkdownSpans(text, baseStyle: style);
  return Text.rich(
    TextSpan(style: style, children: spans),
    maxLines: maxLines,
    overflow: overflow,
  );
}

List<InlineSpan> buildMarkdownSpans(String input, {TextStyle? baseStyle}) {
  if (input.isEmpty) return const [];
  final parts = <_SpanPart>[];
  final lines = input.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  var inFence = false;
  var hasEmittedLine = false;

  for (final rawLine in lines) {
    final trimmed = rawLine.trim();
    if (_fenceLine.hasMatch(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      if (hasEmittedLine) _append(parts, '\n', _SpanKind.plain);
      _append(parts, rawLine.trimRight(), _SpanKind.code);
      hasEmittedLine = true;
      continue;
    }
    if (trimmed.isEmpty) {
      if (hasEmittedLine) _append(parts, '\n', _SpanKind.plain);
      continue;
    }
    if (_horizontalRule.hasMatch(rawLine) || _tableSeparator.hasMatch(rawLine)) {
      continue;
    }

    var line = rawLine.replaceFirst(_quotePrefix, '');
    var isHeading = false;
    if (_headingPrefix.hasMatch(line)) {
      isHeading = true;
      line = line.replaceFirst(_headingPrefix, '');
    } else if (_bulletPrefix.hasMatch(line)) {
      line = line.replaceFirst(_bulletPrefix, '• ');
    }

    if (hasEmittedLine) _append(parts, '\n', _SpanKind.plain);
    _parseInline(line.trimRight(), bold: isHeading, italic: false, output: parts);
    hasEmittedLine = true;
  }

  return [
    for (final p in parts)
      TextSpan(
        text: p.text,
        style: switch (p.kind) {
          _SpanKind.plain => null,
          _SpanKind.bold => const TextStyle(fontWeight: FontWeight.w700),
          _SpanKind.italic => const TextStyle(fontStyle: FontStyle.italic),
          _SpanKind.boldItalic => const TextStyle(fontWeight: FontWeight.w700, fontStyle: FontStyle.italic),
          _SpanKind.code => TextStyle(
              fontFamily: 'monospace',
              fontSize: baseStyle?.fontSize != null ? baseStyle!.fontSize! * 0.92 : null,
            ),
        },
      ),
  ];
}

void _parseInline(String text, {required bool bold, required bool italic, required List<_SpanPart> output}) {
  var i = 0;
  var plainStart = 0;

  void flushPlain(int end) {
    if (end > plainStart) {
      _append(output, text.substring(plainStart, end), _kind(bold, italic));
    }
  }

  while (i < text.length) {
    final ch = text[i];

    if (ch == r'\' && i + 1 < text.length && _isEscapable(text[i + 1])) {
      flushPlain(i);
      _append(output, text[i + 1], _kind(bold, italic));
      i += 2;
      plainStart = i;
      continue;
    }

    if (ch == '`') {
      final len = _countRepeated(text, i, '`');
      final close = _findClosingBackticks(text, i + len, len);
      if (close >= 0) {
        flushPlain(i);
        final code = text.substring(i + len, close).trim();
        if (code.isNotEmpty) _append(output, code, _SpanKind.code);
        i = close + len;
        plainStart = i;
        continue;
      }
    }

    if (ch == '[' || (ch == '!' && i + 1 < text.length && text[i + 1] == '[')) {
      final link = _tryReadLink(text, i);
      if (link != null) {
        flushPlain(i);
        _parseInline(link.label, bold: bold, italic: italic, output: output);
        i = link.next;
        plainStart = i;
        continue;
      }
    }

    if (ch == '~' && i + 3 < text.length && text[i + 1] == '~' && !_isWhitespace(text[i + 2])) {
      final close = _findClosingDelimiter(text, i + 2, '~', 2, requireWordBoundary: false);
      if (close > i + 2) {
        flushPlain(i);
        _parseInline(text.substring(i + 2, close), bold: bold, italic: italic, output: output);
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    if (ch == '*' || ch == '_') {
      final runLen = _countRepeated(text, i, ch);
      final maxLen = runLen > 3 ? 3 : runLen;
      final match = _tryMatchEmphasis(text, i, ch, maxLen);
      if (match != null) {
        flushPlain(i);
        _parseInline(
          text.substring(i + match.len, match.close),
          bold: bold || match.len >= 2,
          italic: italic || match.len == 1 || match.len == 3,
          output: output,
        );
        i = match.close + match.len;
        plainStart = i;
        continue;
      }
      i += runLen;
      continue;
    }

    i++;
  }

  flushPlain(text.length);
}

({int len, int close})? _tryMatchEmphasis(String text, int start, String marker, int maxLen) {
  final isUnderscore = marker == '_';
  if (isUnderscore && start > 0 && _isAsciiAlphaNum(text[start - 1])) return null;
  for (var len = maxLen; len >= 1; len--) {
    if (start + len >= text.length || _isWhitespace(text[start + len])) continue;
    final close = _findClosingDelimiter(text, start + len, marker, len, requireWordBoundary: isUnderscore);
    if (close > start + len) return (len: len, close: close);
  }
  return null;
}

int _findClosingDelimiter(String text, int searchFrom, String marker, int len, {required bool requireWordBoundary}) {
  var index = searchFrom;
  while (index <= text.length - len) {
    final found = text.indexOf(marker, index);
    if (found < 0 || found > text.length - len) return -1;
    final run = _countRepeated(text, found, marker);
    final prevValid = found > searchFrom && !_isWhitespace(text[found - 1]) && text[found - 1] != r'\';
    final afterIdx = found + len;
    final afterValid = !requireWordBoundary || afterIdx >= text.length || !_isAsciiAlphaNum(text[afterIdx]);
    if (run >= len && prevValid && afterValid) return found;
    index = found + (run > 0 ? run : 1);
  }
  return -1;
}

int _findClosingBackticks(String text, int searchFrom, int len) {
  var index = searchFrom;
  while (index <= text.length - len) {
    final found = text.indexOf('`', index);
    if (found < 0) return -1;
    final run = _countRepeated(text, found, '`');
    if (run == len) return found;
    index = found + run;
  }
  return -1;
}

({String label, int next})? _tryReadLink(String text, int start) {
  final open = text[start] == '!' ? start + 1 : start;
  final close = text.indexOf(']', open + 1);
  if (close <= open + 1 || close + 1 >= text.length || text[close + 1] != '(') return null;
  var depth = 0;
  for (var j = close + 1; j < text.length; j++) {
    final ch = text[j];
    if (_isWhitespace(ch) && depth <= 1) break;
    if (ch == '(') {
      depth++;
    } else if (ch == ')') {
      depth--;
      if (depth == 0) return (label: text.substring(open + 1, close), next: j + 1);
    }
  }
  return null;
}

int _countRepeated(String text, int start, String ch) {
  var count = 0;
  while (start + count < text.length && text[start + count] == ch) {
    count++;
  }
  return count;
}

_SpanKind _kind(bool bold, bool italic) => switch ((bold, italic)) {
      (true, true) => _SpanKind.boldItalic,
      (true, false) => _SpanKind.bold,
      (false, true) => _SpanKind.italic,
      _ => _SpanKind.plain,
    };

void _append(List<_SpanPart> output, String text, _SpanKind kind) {
  if (text.isEmpty) return;
  if (output.isNotEmpty && output.last.kind == kind) {
    output.last.text += text;
    return;
  }
  output.add(_SpanPart(text, kind));
}

bool _isWhitespace(String ch) => ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r';

bool _isAsciiAlphaNum(String ch) {
  final c = ch.codeUnitAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

bool _isEscapable(String ch) => ch == r'\' || ch == '*' || ch == '_' || ch == '`' || ch == '~' || ch == '[' || ch == ']';
