import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../data/android_ink.dart';
import '../data/pencil_kit.dart';
import '../main.dart';
import 'sheets.dart';

/// 草稿本分区：支持多页（可加页），背景可选 空白 / 横线 / 方格。
/// iOS 上整页使用原生 PencilKit（UIScrollView + 纸面背景 + PKCanvasView），按本局+角色+页保存。
class ScratchpadScreen extends StatefulWidget {
  const ScratchpadScreen({super.key});

  @override
  State<ScratchpadScreen> createState() => _ScratchpadScreenState();
}

class _ScratchpadScreenState extends State<ScratchpadScreen> {
  PageController? _pages;
  bool _zoomed = false;
  bool _drawingActive = false;

  @override
  void dispose() {
    _pages?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final scheme = Theme.of(context).colorScheme;
    final pageCount = app.scratchpadPageCount;
    final currentPage = app.scratchpadPage.clamp(1, pageCount);
    final currentStyle = app.scratchpadStyleFor(currentPage);
    final pageKey = 'scratch_$currentPage';

    _pages ??= PageController(initialPage: currentPage - 1);

    void goToPage(int target) {
      final clamped = target.clamp(1, app.scratchpadPageCount);
      app.setScratchpadPage(clamped);
      if (_pages?.hasClients == true) {
        _pages!.animateToPage(
          clamped - 1,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
        );
      }
    }

    return Column(children: [
      Material(
        color: scheme.surfaceContainer,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 10, 16, 10),
            child: Wrap(
              spacing: 12,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              alignment: WrapAlignment.spaceBetween,
              children: [
                Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(
                    '草稿本',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(width: 12),
                  IconButton(
                    tooltip: '上一页',
                    icon: const Icon(Icons.chevron_left_rounded),
                    onPressed: currentPage > 1 ? () => goToPage(currentPage - 1) : null,
                  ),
                  Text('第 $currentPage / $pageCount 页', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 14)),
                  IconButton(
                    tooltip: '下一页',
                    icon: const Icon(Icons.chevron_right_rounded),
                    onPressed: currentPage < pageCount ? () => goToPage(currentPage + 1) : null,
                  ),
                  FilledButton.tonalIcon(
                    onPressed: () {
                      final added = app.addScratchpadPage();
                      WidgetsBinding.instance.addPostFrameCallback((_) {
                        if (mounted) goToPage(added);
                      });
                    },
                    icon: const Icon(Icons.add_rounded, size: 18),
                    label: const Text('加一页'),
                  ),
                ]),
                Row(mainAxisSize: MainAxisSize.min, children: [
                  SegmentedButton<DraftPaperStyle>(
                    showSelectedIcon: false,
                    segments: [
                      for (final s in DraftPaperStyle.values)
                        ButtonSegment(value: s, label: Text(s.label)),
                    ],
                    selected: {currentStyle},
                    onSelectionChanged: (v) => app.setScratchpadStyle(currentPage, v.first),
                  ),
                  const SizedBox(width: 8),
                  if (isIOSPencilKitSupported)
                    PencilKitToolbar(pageKey: pageKey)
                  else if (isAndroidInkSupported)
                    AndroidInkToolbar(pageKey: pageKey),
                  const QuickSayButton(),
                  IconButton(
                    tooltip: '阅读设置',
                    icon: const Icon(Icons.text_fields_rounded),
                    onPressed: () => showReadingSheet(context),
                  ),
                ]),
              ],
            ),
          ),
        ),
      ),
      Expanded(
        child: ColoredBox(
          color: scheme.surfaceContainerLowest,
          child: PageView.builder(
            controller: _pages,
            itemCount: pageCount,
            physics: (_zoomed || _drawingActive)
                ? const NeverScrollableScrollPhysics()
                : const PageScrollPhysics(),
            onPageChanged: (index) {
              setState(() {
                _zoomed = false;
                _drawingActive = false;
              });
              app.setScratchpadPage(index + 1);
            },
            itemBuilder: (context, index) {
              final pageNum = index + 1;
              final style = app.scratchpadStyleFor(pageNum);
              if (isIOSPencilKitSupported) {
                return Padding(
                  padding: const EdgeInsets.all(12),
                  child: NativePencilPage(
                    key: ValueKey('scratch-native-$pageNum-${app.pencilSessionKey}-${app.pencilRoleKey}'),
                    pageKey: 'scratch_$pageNum',
                    backgroundStyle: style,
                    zoomEnabled: true,
                    onZoomChanged: (z) {
                      if (z != _zoomed) setState(() => _zoomed = z);
                    },
                  ),
                );
              }
              if (isAndroidInkSupported) {
                return _AndroidDraftPage(
                  key: ValueKey('scratch-android-$pageNum-${app.pencilSessionKey}-${app.pencilRoleKey}'),
                  pageKey: 'scratch_$pageNum',
                  style: style,
                  drawingActive: _drawingActive,
                  onZoomChanged: (z) {
                    if (z != _zoomed) setState(() => _zoomed = z);
                  },
                  onDrawingActiveChanged: (d) {
                    if (d != _drawingActive) setState(() => _drawingActive = d);
                  },
                );
              }
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: AspectRatio(
                    aspectRatio: 1 / math.sqrt2,
                    child: CustomPaint(
                      painter: _FallbackDraftPaperPainter(
                        style: style,
                        isDark: Theme.of(context).brightness == Brightness.dark,
                      ),
                      child: Center(
                        child: Text(
                          '第 $pageNum 页（${style.label}）\nApple Pencil 原生书写仅在 iPad 上可用',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 15, height: 1.6),
                        ),
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    ]);
  }
}

class _FallbackDraftPaperPainter extends CustomPainter {
  const _FallbackDraftPaperPainter({required this.style, required this.isDark});

  final DraftPaperStyle style;
  final bool isDark;

  @override
  void paint(Canvas canvas, Size size) {
    final bg = Paint()
      ..color = isDark ? const Color(0xFF1F1D1A) : const Color(0xFFFCFAF2);
    canvas.drawRRect(
      RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(8)),
      bg,
    );
    if (style == DraftPaperStyle.blank) return;
    final line = Paint()
      ..color = isDark ? Colors.white.withValues(alpha: 0.14) : const Color(0x47738094)
      ..strokeWidth = 1;
    final step = style == DraftPaperStyle.grid ? 28.0 : 34.0;
    for (var y = step; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), line);
    }
    if (style == DraftPaperStyle.grid) {
      for (var x = step; x < size.width; x += step) {
        canvas.drawLine(Offset(x, 0), Offset(x, size.height), line);
      }
    }
  }

  @override
  bool shouldRepaint(_FallbackDraftPaperPainter oldDelegate) =>
      oldDelegate.style != style || oldDelegate.isDark != isDark;
}

class _AndroidDraftPage extends StatefulWidget {
  const _AndroidDraftPage({
    super.key,
    required this.pageKey,
    required this.style,
    required this.drawingActive,
    required this.onZoomChanged,
    required this.onDrawingActiveChanged,
  });

  final String pageKey;
  final DraftPaperStyle style;
  final bool drawingActive;
  final ValueChanged<bool> onZoomChanged;
  final ValueChanged<bool> onDrawingActiveChanged;

  @override
  State<_AndroidDraftPage> createState() => _AndroidDraftPageState();
}

class _AndroidDraftPageState extends State<_AndroidDraftPage> {
  final _zoom = TransformationController();

  @override
  void initState() {
    super.initState();
    _zoom.addListener(() {
      widget.onZoomChanged(_zoom.value.getMaxScaleOnAxis() > 1.01);
    });
  }

  @override
  void dispose() {
    _zoom.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return InteractiveViewer(
      transformationController: _zoom,
      minScale: 1,
      maxScale: 4,
      panEnabled: !widget.drawingActive,
      scaleEnabled: !widget.drawingActive,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: AspectRatio(
            aspectRatio: 1 / math.sqrt2,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Stack(fit: StackFit.expand, children: [
                CustomPaint(
                  painter: _FallbackDraftPaperPainter(style: widget.style, isDark: isDark),
                ),
                AndroidInkOverlay(
                  pageKey: widget.pageKey,
                  onDrawingActiveChanged: widget.onDrawingActiveChanged,
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
