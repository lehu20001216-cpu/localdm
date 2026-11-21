import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../data/android_ink.dart';
import '../data/app_state.dart';
import '../data/models.dart';
import '../data/pencil_kit.dart';
import '../main.dart';
import 'reader.dart';
import 'sheets.dart';
import 'scratchpad.dart';

String cardPath(String cardId, String side) => '/tablet/cards/${Uri.encodeComponent(cardId)}/$side';

void _openCardViewer(BuildContext context, ClueCard card) {
  Navigator.of(context).push(PageRouteBuilder(
    opaque: false,
    transitionDuration: const Duration(milliseconds: 300),
    reverseTransitionDuration: const Duration(milliseconds: 240),
    pageBuilder: (context, a, _) => FadeTransition(opacity: a, child: CardViewer(card: card)),
  ));
}

/// 线索卡：按分组排成卡墙。宽屏（≥840，iPad 横屏）左墙右详情；窄屏点卡全屏打开（Hero 飞过去）。
class CardsScreen extends StatefulWidget {
  const CardsScreen({super.key});

  @override
  State<CardsScreen> createState() => _CardsScreenState();
}

class _CardsScreenState extends State<CardsScreen> {
  static const int _maxPreloadCards = 48;
  String? _selected;
  String? _preloadedKey;

  void _preloadFrontImages(AppState app, List<ClueCard> orderedCards) {
    final available = orderedCards.where((c) => c.isAvailable).take(_maxPreloadCards).toList();
    if (available.isEmpty) return;
    final key = '${app.catalog.storyTitle}|${app.catalog.generation}|${available.map((c) => c.cardId).join(',')}';
    if (_preloadedKey == key) return;
    _preloadedKey = key;

    // 按墙上顺序后台预加载所有卡正面，与详情页/全屏用完全一致的 pageImage provider，保证点小框右侧立刻出图。
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final urls = <String>[];
      final api = app.api;
      for (final card in available) {
        final provider = pageImage(app.image(cardPath(card.cardId, 'front'), 'assets/fake/${card.cardId}_front.jpg'));
        precacheImage(provider, context);
        if (isIOSPencilKitSupported && api != null) {
          urls.add(
            api.base
                .resolve(
                  '${cardPath(card.cardId, 'front')}?v=${Uri.encodeQueryComponent('${app.catalog.storyTitle}|${app.catalog.generation}|${app.myRoleId}')}',
                )
                .toString(),
          );
        }
      }
      if (isIOSPencilKitSupported && urls.isNotEmpty) {
        PencilKitBridge.preloadImages(urls, deviceHeader: api?.device);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final cards = _orderCardsForWall(app.catalog.cards);
    _preloadFrontImages(app, cards);
    return LayoutBuilder(builder: (context, c) {
      final twoPane = c.maxWidth >= 840;
      final selected = cards.where((x) => x.cardId == _selected && x.isAvailable).firstOrNull ??
          (twoPane ? cards.where((x) => x.isAvailable).firstOrNull : null);
      void open(ClueCard card) {
        if (twoPane) {
          setState(() => _selected = card.cardId);
        } else {
          _openCardViewer(context, card);
        }
      }

      final wall = _CardWall(cards: cards, selectedId: twoPane ? selected?.cardId : null, onOpen: open, columns: twoPane ? 2 : 3);
      if (!twoPane) return wall;
      final scheme = Theme.of(context).colorScheme;
      return Row(children: [
        SizedBox(width: math.min(440, c.maxWidth * 0.4), child: wall),
        VerticalDivider(width: 1, color: scheme.outlineVariant),
        Expanded(
          child: selected == null
              ? Center(
                  child: Text('还没有可用的线索卡，等主持人发放',
                      style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 16)),
                )
              : Padding(
                  padding: const EdgeInsets.fromLTRB(32, 24, 32, 24),
                  child: _CardDetail(key: ValueKey(selected.cardId), card: selected),
                ),
        ),
      ]);
    });
  }
}

List<ClueCard> _orderCardsForWall(List<ClueCard> cards) {
  final groups = <String, List<ClueCard>>{};
  for (final c in cards) {
    (groups[c.groupName] ??= []).add(c);
  }
  final ordered = <ClueCard>[];
  for (final list in groups.values) {
    final normal = list.where((c) => !c.displayName.contains('秘密'));
    final secret = list.where((c) => c.displayName.contains('秘密'));
    ordered
      ..addAll(normal)
      ..addAll(secret);
  }
  return ordered;
}

double _groupTileAspectRatio(List<ClueCard> list) {
  final ratios = [
    for (final c in list)
      if (c.frontAspectRatio != null) c.frontAspectRatio!,
  ]..sort();
  if (ratios.isEmpty) return 996 / 648 * 0.86;
  final median = ratios[ratios.length ~/ 2];
  return (median * 0.86).clamp(0.55, 1.85);
}

int _groupColumns(List<ClueCard> list, int defaultColumns) {
  final ratios = [
    for (final c in list)
      if (c.frontAspectRatio != null) c.frontAspectRatio!,
  ]..sort();
  if (ratios.isEmpty) return defaultColumns;
  final median = ratios[ratios.length ~/ 2];
  // 竖版大卡减少列数，保证卡面文字清晰不局促。
  if (median < 0.85 && defaultColumns > 2) return defaultColumns - 1;
  return defaultColumns;
}

class _CardWall extends StatelessWidget {
  const _CardWall({required this.cards, required this.selectedId, required this.onOpen, required this.columns});
  final List<ClueCard> cards;
  final String? selectedId;
  final ValueChanged<ClueCard> onOpen;
  final int columns;

  @override
  Widget build(BuildContext context) {
    final groups = <String, List<ClueCard>>{};
    for (final c in cards) {
      (groups[c.groupName] ??= []).add(c);
    }
    final scheme = Theme.of(context).colorScheme;
    return CustomScrollView(slivers: [
      SliverPadding(
        padding: const EdgeInsets.fromLTRB(24, 24, 24, 8),
        sliver: SliverToBoxAdapter(
          child: Row(children: [
            Expanded(child: Text('线索卡 · ${cards.length} 张', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w600))),
            const ScratchPanelButton(),
            const QuickSayButton(),
          ]),
        ),
      ),
      for (final MapEntry(key: group, value: list) in groups.entries) ...[
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 10),
          sliver: SliverToBoxAdapter(
            child: Row(children: [
              Text(group, style: TextStyle(color: scheme.primary, fontWeight: FontWeight.w600, fontSize: 15)),
              const SizedBox(width: 8),
              Text('${list.length}', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 14)),
              if (list.any((c) => !c.isAvailable)) ...[
                const SizedBox(width: 10),
                Icon(Icons.pause_circle_outline_rounded, size: 16, color: scheme.onSurfaceVariant),
                const SizedBox(width: 4),
                Text('这组暂停分发', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 14)),
              ],
            ]),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          sliver: SliverGrid.count(
            crossAxisCount: _groupColumns(list, columns),
            mainAxisSpacing: 14,
            crossAxisSpacing: 14,
            childAspectRatio: _groupTileAspectRatio(list),
            children: [for (final c in list) _CardTile(card: c, selected: c.cardId == selectedId, onTap: () => onOpen(c))],
          ),
        ),
      ],
      const SliverToBoxAdapter(child: SizedBox(height: 32)),
    ]);
  }
}

class _CardTile extends StatelessWidget {
  const _CardTile({required this.card, required this.selected, required this.onTap});
  final ClueCard card;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      enabled: card.isAvailable,
      label: '${card.displayName}${card.isAvailable ? '' : '，暂停分发'}',
      child: GestureDetector(
        onTap: card.isAvailable ? onTap : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: selected ? scheme.primary : Colors.transparent, width: 3),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(9),
                child: card.isAvailable
                    ? Container(
                        color: scheme.surfaceContainerHigh,
                        child: Stack(fit: StackFit.expand, children: [
                          Hero(
                            tag: card.cardId,
                            child: nightFilter(
                              app.night,
                              Image(
                                image: ResizeImage(
                                  app.image(cardPath(card.cardId, 'front'), 'assets/fake/${card.cardId}_front.jpg'),
                                  width: 480,
                                ),
                                fit: BoxFit.contain,
                              ),
                            ),
                          ),
                          if (app.cardView(card.cardId).seen)
                            Positioned(
                              top: 6,
                              right: 6,
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                decoration: BoxDecoration(
                                  color: Colors.black.withValues(alpha: 0.68),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: const Text('已看过', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Colors.white)),
                              ),
                            ),
                        ]),
                      )
                    : Container(
                        color: scheme.surfaceContainerHigh,
                        alignment: Alignment.center,
                        child: Icon(Icons.pause_rounded, color: scheme.onSurfaceVariant, size: 32),
                      ),
              ),
            ),
          ),
          const SizedBox(height: 6),
          // 编号贴在卡名前，和卡名读成一组
          Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
            Text('${card.sourceOrder}', style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant)),
            const SizedBox(width: 6),
            Expanded(
              child: Text(card.displayName,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 15, color: card.isAvailable ? scheme.onSurface : scheme.onSurfaceVariant, fontWeight: selected ? FontWeight.w700 : FontWeight.w400)),
            ),
          ]),
        ]),
      ),
    );
  }
}

/// 宽屏右侧的卡片详情：大图 + 放大查看 + 翻面按钮，点图可放大、长按可翻。
class _CardDetail extends StatelessWidget {
  const _CardDetail({super.key, required this.card});
  final ClueCard card;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    void openZoom() {
      _openCardViewer(context, card);
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
        padding: const EdgeInsets.only(right: 48),
        child: Text(card.displayName, style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w600)),
      ),
      Text('${card.groupName} · 第 ${card.sourceOrder} 张', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 15)),
      const SizedBox(height: 20),
      Expanded(child: Center(child: FlipCard(card: card, onOpenViewer: openZoom))),
    ]);
  }
}

/// 一张能翻面的卡：长按或点按钮翻，带 3D 转动与震动；没有卡背时按钮不可用并说明。
class FlipCard extends StatefulWidget {
  const FlipCard({
    super.key,
    required this.card,
    this.zoomable = false,
    this.onOpenViewer,
    this.onZoomChanged,
    this.onDismissDragUpdate,
    this.onDismissDragEnd,
  });
  final ClueCard card;
  final bool zoomable;
  final VoidCallback? onOpenViewer;
  final ValueChanged<bool>? onZoomChanged;
  final ValueChanged<double>? onDismissDragUpdate;
  final ValueChanged<double>? onDismissDragEnd;

  @override
  State<FlipCard> createState() => _FlipCardState();
}

class _FlipCardState extends State<FlipCard> with SingleTickerProviderStateMixin {
  late final _flip = AnimationController(vsync: this, duration: const Duration(milliseconds: 360));
  TransformationController? _zoom;
  bool _initializedSide = false;
  bool _targetBack = false;
  bool _wasZoomed = false;
  bool _drawingActive = false;
  double? _lastGlobalY;

  bool get _hasBack => widget.card.hasBack;

  ImageProvider _face(String side) =>
      pageImage(AppScope.of(context).image(cardPath(widget.card.cardId, side), 'assets/fake/${widget.card.cardId}_$side.jpg'));

  @override
  void initState() {
    super.initState();
    if (widget.zoomable) {
      _zoom = TransformationController()..addListener(_handleZoomChanged);
    }
  }

  void _handleZoomChanged() {
    final zoomed = (_zoom?.value.getMaxScaleOnAxis() ?? 1.0) > 1.01;
    if (zoomed != _wasZoomed) {
      setState(() => _wasZoomed = zoomed);
      widget.onZoomChanged?.call(zoomed);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // 打开卡就先解码背面，翻到一半时背面已就绪，不闪空白。
    if (_hasBack) precacheImage(_face('back'), context);
    _syncSideFromApp();
  }

  @override
  void didUpdateWidget(FlipCard old) {
    super.didUpdateWidget(old);
    if (old.card.cardId != widget.card.cardId) {
      _initializedSide = false;
      _zoom?.value = Matrix4.identity();
      _syncSideFromApp();
    }
  }

  void _syncSideFromApp() {
    final sharedBack = _hasBack && AppScope.of(context).cardView(widget.card.cardId).showBack;
    if (!_initializedSide) {
      _initializedSide = true;
      _targetBack = sharedBack;
      _flip.value = sharedBack ? 1.0 : 0.0;
    } else if (sharedBack != _targetBack) {
      _targetBack = sharedBack;
      if (sharedBack) {
        _flip.forward();
      } else {
        _flip.reverse();
      }
    }
  }

  @override
  void dispose() {
    _zoom?.removeListener(_handleZoomChanged);
    _zoom?.dispose();
    _flip.dispose();
    super.dispose();
  }

  void _toggle() {
    final app = AppScope.of(context);
    if (!_hasBack) {
      HapticFeedback.lightImpact();
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('这张卡没有背面')));
      return;
    }
    HapticFeedback.mediumImpact();
    _targetBack = !_targetBack;
    if (_targetBack) {
      precacheImage(_face('back'), context);
      final api = app.api;
      if (isIOSPencilKitSupported && api != null) {
        PencilKitBridge.preloadImages(
          [
            api.base
                .resolve(
                  '${cardPath(widget.card.cardId, 'back')}?v=${Uri.encodeQueryComponent('${app.catalog.storyTitle}|${app.catalog.generation}|${app.myRoleId}')}',
                )
                .toString(),
          ],
          deviceHeader: api.device,
        );
      }
      _flip.forward();
    } else {
      _flip.reverse();
    }
    app.recordCardView(widget.card.cardId, showBack: _targetBack);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    Widget face(String side) => ClipRRect(
          borderRadius: BorderRadius.circular(16),
          child: Stack(fit: StackFit.passthrough, children: [
            nightFilter(app.night, Image(image: _face(side), fit: BoxFit.contain)),
            if (isAndroidInkSupported)
              Positioned.fill(
                child: AndroidInkOverlay(
                  pageKey: 'card_${widget.card.cardId}_$side',
                  onDrawingActiveChanged: (d) {
                    if (d != _drawingActive) setState(() => _drawingActive = d);
                  },
                ),
              ),
          ]),
        );

    Widget flipping() {
      final t = Curves.easeInOutCubic.transform(_flip.value);
      final back = t > 0.5;
      return Transform(
        alignment: Alignment.center,
        transform: Matrix4.identity()
          ..setEntry(3, 2, 0.0012)
          ..rotateY(math.pi * t),
        child: back ? Transform(alignment: Alignment.center, transform: Matrix4.rotationY(math.pi), child: face('back')) : widget.zoomable
                ? Hero(tag: widget.card.cardId, child: face('front')) // 只有全屏看卡才和卡墙配对飞过去，宽屏详情同屏有同 tag 会冲突
                : face('front'),
      );
    }

    final side = _targetBack && _hasBack ? 'back' : 'front';
    // iPad：翻面复用同一个原生画布（key 不含 side），动画期间保持原生画布存活并在上方用 Flutter 翻面图过渡，避免重建与跳动。
    final Widget card = isIOSPencilKitSupported
        ? AnimatedBuilder(
            animation: _flip,
            builder: (context, _) {
              final native = NativePencilPage(
                key: ValueKey('ios-card-${widget.card.cardId}-${app.pencilSessionKey}-${app.pencilRoleKey}'),
                pageKey: 'card_${widget.card.cardId}_$side',
                apiPath: cardPath(widget.card.cardId, side),
                fakeAsset: 'assets/fake/${widget.card.cardId}_$side.jpg',
                placeholder: _face(side),
                zoomEnabled: widget.zoomable,
                onZoomChanged: widget.onZoomChanged,
                onTap: !widget.zoomable ? widget.onOpenViewer : null,
                onLongPress: _toggle,
                onDismissDragUpdate: widget.zoomable ? widget.onDismissDragUpdate : null,
                onDismissDragEnd: widget.zoomable ? widget.onDismissDragEnd : null,
              );
              return Stack(fit: StackFit.expand, children: [
                Offstage(offstage: _flip.isAnimating, child: native),
                if (_flip.isAnimating) Center(child: flipping()),
              ]);
            },
          )
        : GestureDetector(
            behavior: widget.zoomable ? HitTestBehavior.opaque : HitTestBehavior.deferToChild,
            onTap: !widget.zoomable ? widget.onOpenViewer : null,
            onLongPress: _toggle,
            child: AnimatedBuilder(animation: _flip, builder: (context, _) => flipping()),
          );

    final Widget stageChild = isIOSPencilKitSupported
        ? Expanded(child: card)
        : widget.zoomable
        ? Expanded(
            child: InteractiveViewer(
              transformationController: _zoom,
              minScale: 1,
              maxScale: 4,
              panEnabled: !_drawingActive,
              scaleEnabled: !_drawingActive,
              onInteractionStart: (details) {
                _lastGlobalY = !_wasZoomed && details.pointerCount == 1 ? details.focalPoint.dy : null;
              },
              onInteractionUpdate: (details) {
                if (_wasZoomed || details.pointerCount != 1) {
                  _lastGlobalY = null;
                  return;
                }
                final prevY = _lastGlobalY;
                _lastGlobalY = details.focalPoint.dy;
                if (prevY != null) {
                  widget.onDismissDragUpdate?.call(details.focalPoint.dy - prevY);
                }
              },
              onInteractionEnd: (details) {
                _lastGlobalY = null;
                if (!_wasZoomed && details.pointerCount == 0) {
                  widget.onDismissDragEnd?.call(details.velocity.pixelsPerSecond.dy);
                }
              },
              child: SizedBox.expand(child: card),
            ),
          )
        : Flexible(child: Center(child: card));

    return Column(mainAxisSize: widget.zoomable ? MainAxisSize.max : MainAxisSize.min, children: [
      stageChild,
      const SizedBox(height: 20),
      AnimatedBuilder(
        animation: _flip,
        builder: (context, _) => Wrap(
          spacing: 12,
          runSpacing: 8,
          alignment: WrapAlignment.center,
          children: [
            FilledButton.tonalIcon(
              style: FilledButton.styleFrom(minimumSize: const Size(200, 52)),
              onPressed: _toggle,
              icon: const Icon(Icons.flip_rounded),
              label: Text(!_hasBack ? '没有背面' : (_flip.value > 0.5 ? '看正面' : '翻到背面')),
            ),
            Builder(builder: (context) {
              final seen = app.cardView(widget.card.cardId).seen;
              return seen
                  ? FilledButton.tonalIcon(
                      style: FilledButton.styleFrom(minimumSize: const Size(156, 52)),
                      onPressed: () => app.toggleCardSeen(widget.card.cardId),
                      icon: const Icon(Icons.visibility_rounded),
                      label: const Text('取消已看过'),
                    )
                  : OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(156, 52),
                        foregroundColor: widget.zoomable ? Colors.white : null,
                        side: widget.zoomable ? const BorderSide(color: Colors.white54) : null,
                      ),
                      onPressed: () => app.toggleCardSeen(widget.card.cardId),
                      icon: const Icon(Icons.visibility_outlined),
                      label: const Text('标记已看过'),
                    );
            }),
            if (widget.onOpenViewer != null && !widget.zoomable)
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(140, 52)),
                onPressed: widget.onOpenViewer,
                icon: const Icon(Icons.zoom_in_rounded),
                label: const Text('放大查看'),
              ),
            if (isIOSPencilKitSupported)
              PencilKitToolbar(pageKey: 'card_${widget.card.cardId}_$side', compact: widget.zoomable)
            else if (isAndroidInkSupported)
              AndroidInkToolbar(
                pageKey: 'card_${widget.card.cardId}_${_flip.value > 0.5 && _hasBack ? 'back' : 'front'}',
                compact: widget.zoomable,
              ),
          ],
        ),
      ),
      const SizedBox(height: 8),
      Text(
        widget.zoomable ? '双指捏合缩放，长按卡片也能翻面' : '点卡片放大查看，长按也能翻面',
        style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 14),
      ),
    ]);
  }
}

/// 全屏看卡：黑底，可缩放；未放大时往下拖关闭，放大后由 InteractiveViewer 接管全向拖动。
class CardViewer extends StatefulWidget {
  const CardViewer({super.key, required this.card});
  final ClueCard card;

  @override
  State<CardViewer> createState() => _CardViewerState();
}

class _CardViewerState extends State<CardViewer> {
  double _drag = 0;
  bool _zoomed = false;

  void _onZoomChanged(bool zoomed) {
    if (zoomed == _zoomed) return;
    setState(() {
      _zoomed = zoomed;
      if (zoomed) _drag = 0;
    });
  }

  void _onDismissDragUpdate(double dy) {
    if (_zoomed) return;
    setState(() => _drag += dy);
  }

  void _onDismissDragEnd(double velocityY) {
    if (_zoomed) {
      if (_drag != 0) setState(() => _drag = 0);
      return;
    }
    if (_drag.abs() > 120 || velocityY.abs() > 900) {
      Navigator.pop(context);
    } else {
      setState(() => _drag = 0);
    }
  }

  @override
  Widget build(BuildContext context) {
    final fade = (1 - _drag.abs() / 400).clamp(0.3, 1.0);
    final body = Material(
      color: Colors.black.withValues(alpha: 0.92 * fade),
      child: SafeArea(
        child: Stack(children: [
          Transform.translate(
            offset: Offset(0, _drag),
            child: Padding(
              padding: const EdgeInsets.all(32),
              child: FlipCard(
                card: widget.card,
                zoomable: true,
                onZoomChanged: _onZoomChanged,
                onDismissDragUpdate: _onDismissDragUpdate,
                onDismissDragEnd: _onDismissDragEnd,
              ),
            ),
          ),
          Positioned(
            top: 8,
            left: 8,
            child: IconButton(
              tooltip: '关闭',
              color: Colors.white,
              icon: const Icon(Icons.close_rounded, size: 28),
              onPressed: () => Navigator.pop(context),
            ),
          ),
        ]),
      ),
    );
    // iPad 原生画布时去掉外层下滑手势，避免抢走双指缩放；未放大时的单指下拉关闭由原生 UIScrollView 回调。
    if (isIOSPencilKitSupported) return body;
    return GestureDetector(
      onVerticalDragUpdate: _zoomed ? null : (d) => _onDismissDragUpdate(d.delta.dy),
      onVerticalDragEnd: _zoomed ? null : (d) => _onDismissDragEnd(d.velocity.pixelsPerSecond.dy),
      child: body,
    );
  }
}
