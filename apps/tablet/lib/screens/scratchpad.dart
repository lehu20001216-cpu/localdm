import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../data/android_ink.dart';
import '../data/app_state.dart';
import '../data/pencil_kit.dart';
import '../main.dart';
import 'sheets.dart';

/// 底部「草稿」页签：全屏写草稿。和右侧草稿面板是同一份（页数、底纹、当前页、笔迹都共用）。
class ScratchpadScreen extends StatelessWidget {
  const ScratchpadScreen({super.key});

  @override
  Widget build(BuildContext context) => const ScratchpadPane();
}

/// 顶栏的「草稿」按钮：在角色本、手册、线索右侧调出或收起草稿面板。
class ScratchPanelButton extends StatelessWidget {
  const ScratchPanelButton({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final open = app.scratchPanelOpen;
    return IconButton(
      key: const ValueKey('scratch-panel-toggle'),
      tooltip: open ? '收起草稿' : '草稿',
      isSelected: open,
      icon: const Icon(Icons.draw_outlined),
      selectedIcon: const Icon(Icons.draw),
      onPressed: app.toggleScratchPanel,
    );
  }
}

/// 把草稿面板放在页面右侧。横屏左右并排，中间分隔线可拖；竖屏从右侧盖上来，左边缘可拖。
class ScratchPanelSplit extends StatefulWidget {
  const ScratchPanelSplit({super.key, required this.child});

  final Widget child;

  @override
  State<ScratchPanelSplit> createState() => _ScratchPanelSplitState();
}

class _ScratchPanelSplitState extends State<ScratchPanelSplit> {
  // 开关面板时页面换了父组件，靠它保住阅读位置和缩放。
  final _childKey = GlobalKey();

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final child = KeyedSubtree(key: _childKey, child: widget.child);
    if (!app.scratchPanelOpen) return child;
    return LayoutBuilder(builder: (context, c) {
      final width = c.maxWidth;
      final panelWidth = width * app.scratchPanelFraction;
      final landscape = c.maxWidth > c.maxHeight;
      final handle = _ScratchDivider(
        hitWidth: landscape ? _ScratchDivider.landscapeWidth : _ScratchDivider.portraitWidth,
        onDrag: (dx) => app.setScratchPanelFraction(app.scratchPanelFraction - dx / width),
        onDragEnd: app.saveScratchPanelFraction,
      );
      const pane = ScratchpadPane(compact: true);
      if (landscape) {
        return Row(children: [
          Expanded(child: child),
          handle,
          SizedBox(width: panelWidth, child: pane),
        ]);
      }
      return Stack(children: [
        Positioned.fill(child: child),
        Positioned(
          top: 0,
          bottom: 0,
          right: 0,
          width: panelWidth + _ScratchDivider.portraitWidth,
          child: Material(
            elevation: 12,
            child: Row(children: [handle, const Expanded(child: pane)]),
          ),
        ),
      ]);
    });
  }
}

class _ScratchDivider extends StatelessWidget {
  const _ScratchDivider({required this.hitWidth, required this.onDrag, required this.onDragEnd});

  static const landscapeWidth = 16.0;
  static const portraitWidth = 32.0;
  final double hitWidth;
  final ValueChanged<double> onDrag;
  final VoidCallback onDragEnd;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return MouseRegion(
      cursor: SystemMouseCursors.resizeColumn,
      child: GestureDetector(
        key: const ValueKey('scratch-panel-divider'),
        behavior: HitTestBehavior.opaque,
        onHorizontalDragUpdate: (d) => onDrag(d.delta.dx),
        onHorizontalDragEnd: (_) => onDragEnd(),
        onHorizontalDragCancel: onDragEnd,
        child: Container(
          width: hitWidth,
          color: scheme.surfaceContainerHigh,
          alignment: Alignment.center,
          child: Container(
            width: 4,
            height: 44,
            decoration: BoxDecoration(color: scheme.outline, borderRadius: BorderRadius.circular(2)),
          ),
        ),
      ),
    );
  }
}

/// 草稿本本体。[compact] 时是右侧面板：没有标题、发言和设置，多一个收起按钮。
class ScratchpadPane extends StatefulWidget {
  const ScratchpadPane({super.key, this.compact = false});

  final bool compact;

  @override
  State<ScratchpadPane> createState() => _ScratchpadPaneState();
}

class _ScratchpadPaneState extends State<ScratchpadPane> {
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
    final compact = widget.compact;
    final pageCount = app.scratchpadPageCount;
    final currentPage = app.scratchpadPage.clamp(1, pageCount);
    final currentStyle = app.scratchpadStyleFor(currentPage);
    final pageKey = 'scratch_$currentPage';

    _pages ??= PageController(initialPage: currentPage - 1);
    _followSharedPage(currentPage);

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
          left: !compact,
          child: Padding(
            padding: compact ? const EdgeInsets.fromLTRB(4, 4, 4, 4) : const EdgeInsets.fromLTRB(20, 6, 16, 6),
            // 两行、各自可横向滑动：面板拖到最窄也不溢出
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(children: [
                  if (!compact) ...[
                    Text(
                      '草稿本',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(width: 12),
                  ],
                  IconButton(
                    tooltip: '上一页',
                    icon: const Icon(Icons.chevron_left_rounded),
                    onPressed: currentPage > 1 ? () => goToPage(currentPage - 1) : null,
                  ),
                  Text('$currentPage / $pageCount', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 14)),
                  IconButton(
                    tooltip: '下一页',
                    icon: const Icon(Icons.chevron_right_rounded),
                    onPressed: currentPage < pageCount ? () => goToPage(currentPage + 1) : null,
                  ),
                  IconButton(
                    tooltip: '加一页',
                    icon: const Icon(Icons.add_rounded),
                    onPressed: () {
                      final added = app.addScratchpadPage();
                      WidgetsBinding.instance.addPostFrameCallback((_) {
                        if (mounted) goToPage(added);
                      });
                    },
                  ),
                  PopupMenuButton<DraftPaperStyle>(
                    tooltip: '底纹',
                    initialValue: currentStyle,
                    onSelected: (s) => app.setScratchpadStyle(currentPage, s),
                    itemBuilder: (_) => [
                      for (final s in DraftPaperStyle.values) PopupMenuItem(value: s, child: Text(s.label)),
                    ],
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
                      child: Text(currentStyle.label, style: TextStyle(color: scheme.primary, fontSize: 14)),
                    ),
                  ),
                  if (compact)
                    IconButton(tooltip: '收起草稿', icon: const Icon(Icons.close_rounded), onPressed: app.toggleScratchPanel)
                  else ...[
                    const QuickSayButton(),
                    IconButton(
                      tooltip: '阅读设置',
                      icon: const Icon(Icons.text_fields_rounded),
                      onPressed: () => showReadingSheet(context),
                    ),
                  ],
                ]),
              ),
              if (isIOSPencilKitSupported || isAndroidInkSupported)
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: isIOSPencilKitSupported
                      ? PencilKitToolbar(pageKey: pageKey)
                      : AndroidInkToolbar(pageKey: pageKey),
                ),
            ]),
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
            itemBuilder: (context, index) => _page(context, app, index + 1),
          ),
        ),
      ),
    ]);
  }

  /// 另一处（全屏页签或侧边面板）翻了页，这里跟上。
  void _followSharedPage(int currentPage) {
    final pages = _pages;
    if (pages == null || !pages.hasClients) return;
    final shown = (pages.page ?? pages.initialPage.toDouble()).round() + 1;
    if (shown == currentPage) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && pages.hasClients) pages.jumpToPage(currentPage - 1);
    });
  }

  Widget _page(BuildContext context, AppState app, int pageNum) {
    final scheme = Theme.of(context).colorScheme;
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
            final current = app.scratchpadPage.clamp(1, app.scratchpadPageCount);
            if (pageNum == current && z != _zoomed) setState(() => _zoomed = z);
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
