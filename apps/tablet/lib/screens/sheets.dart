import 'dart:convert';

import 'package:flutter/material.dart';

import '../data/app_state.dart';
import '../data/models.dart';
import '../main.dart';
import '../widgets/markdown_text.dart';
import 'talk.dart';

/// 底部面板统一入口：带拖动把手，可下滑关闭。
Future<T?> _sheet<T>(BuildContext context, Widget Function(BuildContext) body) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      builder: (context) => AnimatedBuilder(
        // 面板里改设置时实时重建，背后的页面也同时变化，看得到效果。
        animation: AppScope.of(context),
        builder: (context, _) => SafeArea(
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(28, 0, 28, 24 + MediaQuery.viewInsetsOf(context).bottom),
            child: body(context),
          ),
        ),
      ),
    );

Widget _title(BuildContext context, String text) => Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Text(text, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w600)),
    );

Widget _row(BuildContext context, String label, Widget control) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(children: [
        SizedBox(width: 96, child: Text(label, style: Theme.of(context).textTheme.titleMedium)),
        Expanded(child: control),
      ]),
    );

Future<void> showReadingSheet(BuildContext context) => _sheet(context, (context) {
      final app = AppScope.of(context);
      return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _title(context, '阅读设置'),
        _row(
          context,
          '原稿夜读',
          SegmentedButton<NightMode>(
            segments: const [
              ButtonSegment(value: NightMode.off, label: Text('原样')),
              ButtonSegment(value: NightMode.dim, label: Text('压暗')),
              ButtonSegment(value: NightMode.invert, label: Text('反白')),
            ],
            selected: {app.night},
            onSelectionChanged: (v) => app.update(() => app.night = v.first),
          ),
        ),
        _row(
          context,
          '文字字号',
          Row(children: [
            const Text('A', style: TextStyle(fontSize: 14)),
            Expanded(
              child: Slider(
                value: app.fontSize,
                min: 16,
                max: 26,
                divisions: 5,
                label: '${app.fontSize.round()}',
                onChanged: (v) => app.updateReading(() => app.fontSize = v),
              ),
            ),
            const Text('A', style: TextStyle(fontSize: 24)),
          ]),
        ),
        _row(
          context,
          '文字行距',
          SegmentedButton<double>(
            segments: const [
              ButtonSegment(value: 1.75, label: Text('紧')),
              ButtonSegment(value: 1.95, label: Text('标准')),
              ButtonSegment(value: 2.2, label: Text('松')),
            ],
            selected: {app.lineSpacing},
            onSelectionChanged: (v) => app.updateReading(() => app.lineSpacing = v.first),
          ),
        ),
        _row(
          context,
          '界面',
          SegmentedButton<ThemeModePref>(
            segments: const [
              ButtonSegment(value: ThemeModePref.dark, label: Text('深色')),
              ButtonSegment(value: ThemeModePref.light, label: Text('浅色')),
              ButtonSegment(value: ThemeModePref.system, label: Text('跟随系统')),
            ],
            selected: {app.themePref},
            onSelectionChanged: (v) => app.update(() => app.themePref = v.first),
          ),
        ),
        if (app.readerCacheAvailable) ...[
          const Divider(),
          Text('离线阅读准备', style: Theme.of(context).textTheme.titleMedium),
          Text('已验证并存储 ${app.readerCache.ready}/${app.readerCache.total} 项；缺少 ${app.readerCache.missing} 项。仅包括最后确认已授权的资源。'),
          if (app.readerCacheBusy && app.readerCache.total > 0)
            LinearProgressIndicator(value: app.readerCache.ready / app.readerCache.total),
          if (app.readerCache.lastError != null) Text(app.readerCache.lastError!),
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilledButton(onPressed: app.readerCacheCanPrepare && !app.readerCacheBusy ? app.prepareReaderCache : null,
              child: Text(app.readerCache.complete ? '检查已存资源' : '准备 / 重试离线资源')),
            if (app.readerCacheBusy) TextButton(onPressed: app.cancelReaderCache, child: const Text('取消下载')),
            TextButton(onPressed: app.readerCacheBusy ? null : app.clearReaderCache, child: const Text('清理本局缓存')),
          ]),
        ],
        const SizedBox(height: 8),
        Text('屏幕在 App 打开期间保持常亮。字号和读到哪页会存到电脑上，换天再开也在原处。',
            style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 14, height: 1.5)),
      ]);
    });

Future<void> showPhaseSheet(BuildContext context) => _sheet(context, (context) {
      final app = AppScope.of(context);
      final ui = app.ui;
      final scheme = Theme.of(context).colorScheme;
      final actionControls = ui.controls.where((c) => app.isAdmin && c.visible && c.kind != 'SubmitVote').toList();
      return _PhaseSheetBody(app: app, ui: ui, scheme: scheme, actionControls: actionControls);
    });

class _PhaseSheetBody extends StatefulWidget {
  const _PhaseSheetBody({required this.app, required this.ui, required this.scheme, required this.actionControls});
  final AppState app;
  final TableUi ui;
  final ColorScheme scheme;
  final List<UiControl> actionControls;

  @override
  State<_PhaseSheetBody> createState() => _PhaseSheetBodyState();
}

class _PhaseSheetBodyState extends State<_PhaseSheetBody> {
  String? _selectedVoteTarget;
  bool _submitting = false;

  Future<void> _administration(String action) async {
    final api = widget.app.api;
    if (api == null || _submitting) return;
    final ui = widget.ui;
    String? packageId;
    if (action == 'open') {
      try {
        final response = await api.json('/tablet/packages');
        if (!mounted) return;
        final packages = (response?['packages'] as List?) ?? [];
        packageId = await showDialog<String>(context: context, builder: (ctx) => SimpleDialog(
          title: const Text('选择剧本'),
          children: [
            for (final package in packages)
              SimpleDialogOption(onPressed: () => Navigator.pop(ctx, package['id'] as String),
                  child: Text('${package['title']}（${package['playerCount']} 人）')),
            if (packages.isEmpty) const Padding(padding: EdgeInsets.all(16), child: Text('没有可开局的剧本。')),
          ],
        ));
      } catch (_) {
        if (mounted) ScaffoldMessenger.maybeOf(context)?.showSnackBar(const SnackBar(content: Text('无法读取剧本列表。')));
        return;
      }
      if (packageId == null || !mounted) return;
    }
    final confirmed = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: Text(action == 'restart' ? '重新开始' : '切换剧本'),
      content: const Text('操作后所有平板需要重新认领角色，管理员权限会保留在当前平板。确认继续？'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('确认')),
      ],
    ));
    if (confirmed != true || !mounted) return;
    setState(() => _submitting = true);
    try {
      final response = await api.post('/tablet/administration', {
        'action': action, 'packageId': ?packageId,
        'sessionId': ui.sessionId, 'contentGeneration': ui.contentGeneration,
        'phaseId': ui.phaseId, 'expectedRevision': ui.revision,
        'operationId': 'admin-${DateTime.now().microsecondsSinceEpoch}',
      });
      final data = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      if (mounted) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(data['message'] as String? ?? '操作失败')));
        if (data['ok'] == true) Navigator.pop(context);
      }
    } catch (_) {
      if (mounted) ScaffoldMessenger.maybeOf(context)?.showSnackBar(const SnackBar(content: Text('未收到结果，请刷新后检查当前状态。')));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _confirmAndRunFlow(UiControl ctl) async {
    // 弹窗前锁定当前权威上下文，防止等待确认期间轮询刷新悄悄替换意图
    final capturedSessionId = widget.ui.sessionId;
    final capturedGen = widget.ui.contentGeneration;
    final capturedPhaseId = widget.ui.phaseId;
    final capturedRev = widget.ui.revision;
    final confirmText = switch (ctl.kind) {
      'Reveal' => '确认公开全部真相？全桌将立即看到结局与复盘页。',
      'RevertPhase' => '确认退回到上一环节「${widget.ui.previousPhaseTitle ?? '上一环'}」？',
      'Complete' => '确认结束推进并进入复盘？',
      'PauseResume' => '确认切换本局暂停/继续状态？',
      _ => '确认执行「${ctl.label}」？',
    };
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(ctl.label),
        content: Text(confirmText),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('确认')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _submitting = true);
    final res = await widget.app.executeFlow(
      ctl.kind,
      sessionId: capturedSessionId,
      contentGeneration: capturedGen,
      phaseId: capturedPhaseId,
      expectedRevision: capturedRev,
    );
    if (!mounted) return;
    setState(() => _submitting = false);
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(res.message)));
    if (res.ok) Navigator.pop(context);
  }

  Future<void> _submitVote() async {
    final target = _selectedVoteTarget;
    if (target == null || _submitting) return;
    setState(() => _submitting = true);
    final res = await widget.app.submitVote(target);
    if (!mounted) return;
    setState(() => _submitting = false);
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(res.message)));
  }

  @override
  Widget build(BuildContext context) {
    final ui = widget.ui;
    final scheme = widget.scheme;
    final vote = ui.voteProgress;
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _title(context, '本局进行到：${ui.phaseTitle}'),
      for (final (i, p) in ui.phases.indexed)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(
            radius: 16,
            backgroundColor: switch (p.status) {
              'Current' => scheme.primary,
              'Done' => scheme.surfaceContainerHighest,
              _ => Colors.transparent,
            },
            foregroundColor: p.status == 'Current' ? scheme.onPrimary : scheme.onSurfaceVariant,
            child: p.status == 'Done' ? const Icon(Icons.check_rounded, size: 18) : Text('${i + 1}'),
          ),
          title: Text(p.title,
              style: TextStyle(
                fontSize: 17,
                fontWeight: p.status == 'Current' ? FontWeight.w700 : FontWeight.w400,
                color: p.status == 'Upcoming' ? scheme.onSurfaceVariant : scheme.onSurface,
              )),
          trailing: p.status == 'Current' ? Text('进行中', style: TextStyle(color: scheme.primary)) : null,
        ),
      if (ui.hint != null) ...[
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: scheme.surfaceContainerHigh, borderRadius: BorderRadius.circular(16)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.lightbulb_outline_rounded, color: scheme.primary),
            const SizedBox(width: 12),
            Expanded(child: Text(ui.hint!, style: const TextStyle(fontSize: 16, height: 1.5))),
          ]),
        ),
      ],
      if (vote != null && vote.canVote) ...[
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: scheme.surfaceContainerHigh, borderRadius: BorderRadius.circular(16)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('匿名投票（已投 ${vote.submittedCount} / ${vote.requiredCount}）',
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final roleId in vote.roles)
                ChoiceChip(
                  label: Text(roleId),
                  selected: _selectedVoteTarget == roleId,
                  onSelected: _submitting ? null : (_) => setState(() => _selectedVoteTarget = roleId),
                ),
            ]),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: (_selectedVoteTarget == null || _submitting || widget.app.hasVotedThisPhase) ? null : _submitVote,
              child: Text(widget.app.hasVotedThisPhase ? '已完成匿名投票（等待其他玩家）' : '提交匿名投票'),
            ),
          ]),
        ),
      ],
      if (widget.actionControls.isNotEmpty) ...[
        const SizedBox(height: 16),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final ctl in widget.actionControls)
            (ctl.kind == 'Reveal' || ctl.kind == 'RevertPhase')
                ? OutlinedButton(
                    onPressed: (!ctl.enabled || _submitting) ? null : () => _confirmAndRunFlow(ctl),
                    child: Text(ctl.label),
                  )
                : FilledButton.tonal(
                    onPressed: (!ctl.enabled || _submitting) ? null : () => _confirmAndRunFlow(ctl),
                    child: Text(ctl.label),
                  ),
        ]),
      ],
      if (widget.app.isAdmin) ...[
        const SizedBox(height: 16),
        Wrap(spacing: 8, children: [
          OutlinedButton(onPressed: _submitting ? null : () => _administration('open'), child: const Text('选择剧本')),
          OutlinedButton(onPressed: _submitting ? null : () => _administration('restart'), child: const Text('重新开始')),
        ]),
      ],
      const SizedBox(height: 16),
      Text('已发 ${ui.releasedMaterialCount} 份材料，还有 ${ui.pendingMaterialCount} 份待发。${ui.controlsNote}。',
          style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 14)),
    ]);
  }
}

Future<void> showRoleSheet(BuildContext context) => _sheet(context, (context) {
      final app = AppScope.of(context);
      final scheme = Theme.of(context).colorScheme;
      return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _title(context, '你是「${app.myRole?.displayName ?? ''}」'),
        Text('《${app.catalog.storyTitle}》 · 连在 ${app.serverAddress}', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 15)),
        const SizedBox(height: 24),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52), foregroundColor: scheme.error),
          icon: const Icon(Icons.logout_rounded),
          label: const Text('退出这个角色，重新选'),
          onPressed: () async {
            final yes = await showDialog<bool>(
              context: context,
              builder: (context) => AlertDialog(
                title: const Text('退出这个角色？'),
                content: const Text('别人就能选它了。读到哪页会清掉。'),
                actions: [
                  TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('取消')),
                  FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('退出')),
                ],
              ),
            );
            if (yes == true && context.mounted) {
              Navigator.pop(context);
              app.release();
            }
          },
        ),
      ]);
    });

/// 看角色本/线索卡时的一键发言浮层：展示最近 1–2 条主持回复与发言条，适配软键盘高度。
Future<void> showSaySheet(BuildContext context) => _sheet(context, (context) {
      final app = AppScope.of(context);
      final scheme = Theme.of(context).colorScheme;
      final hostReplies = app.messages.where((m) => m.author == 'Host').toList();
      final recent = hostReplies.length <= 2 ? hostReplies : hostReplies.sublist(hostReplies.length - 2);
      return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Row(children: [
            Text('对主持人说', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(width: 12),
            HostStatus(speaking: app.hostSpeaking, busy: app.hostBusy),
          ]),
        ),
        if (recent.isNotEmpty) ...[
          for (final m in recent)
            Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerHigh,
                borderRadius: BorderRadius.circular(14),
              ),
              child: markdownText(m.text, maxLines: 4, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15, height: 1.5, color: scheme.onSurface)),
            ),
          const SizedBox(height: 6),
        ],
        const SayBar(),
      ]);
    });

class QuickSayButton extends StatelessWidget {
  const QuickSayButton({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return IconButton(
      tooltip: '对主持人说',
      icon: Badge(
        isLabelVisible: app.unreadTalk > 0,
        label: Text('${app.unreadTalk}'),
        child: const Icon(Icons.chat_bubble_outline_rounded),
      ),
      onPressed: () => showSaySheet(context),
    );
  }
}
