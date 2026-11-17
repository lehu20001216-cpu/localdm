import 'package:flutter/material.dart';

import '../data/app_state.dart';
import '../data/reader_notes.dart';

/// 横屏侧栏、窄屏底部抽屉共享同一个笔记列表与摘录入口。
class NotebookPanel extends StatefulWidget {
  const NotebookPanel({super.key, required this.app, required this.onPage});
  final AppState app;
  final ValueChanged<int> onPage;

  @override
  State<NotebookPanel> createState() => _NotebookPanelState();
}

class _NotebookPanelState extends State<NotebookPanel> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final notes = widget.app.readerNotes;
    final scheme = Theme.of(context).colorScheme;
    return AnimatedBuilder(
      animation: notes,
      builder: (context, _) => Material(
        color: scheme.surfaceContainer,
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(children: [
              Row(children: [
                const Icon(Icons.note_alt_outlined),
                const SizedBox(width: 8),
                const Expanded(child: Text('我的笔记', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700))),
                IconButton(
                  tooltip: '关闭笔记',
                  onPressed: () {
                    notes.setNotebookVisible(false);
                    final route = ModalRoute.of(context);
                    if (route is PopupRoute) Navigator.of(context).pop();
                  },
                  icon: const Icon(Icons.close),
                ),
              ]),
              TextField(
                key: const ValueKey('notebook-input'),
                controller: _controller,
                minLines: 2,
                maxLines: 5,
                decoration: const InputDecoration(
                  border: OutlineInputBorder(),
                  hintText: '记录自己的想法…',
                ),
              ),
              Align(
                alignment: Alignment.centerRight,
                child: FilledButton.icon(
                  onPressed: notes.isBound
                      ? () {
                          notes.addText(_controller.text, page: widget.app.page);
                          _controller.clear();
                        }
                      : null,
                  icon: const Icon(Icons.add),
                  label: const Text('保存笔记'),
                ),
              ),
              const Divider(),
              Expanded(
                child: notes.entries.isEmpty
                    ? const Center(child: Text('暂无笔记，文字模式长按段落可摘录。'))
                    : ListView.builder(
                        itemCount: notes.entries.length,
                        itemBuilder: (context, index) {
                          final entry = notes.entries[index];
                          return Card(
                            key: ValueKey('note-' + entry.id),
                            child: Padding(
                              padding: const EdgeInsets.all(8),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                                Row(children: [
                                  Text('第 ' + entry.page.toString() + ' 页', style: TextStyle(color: scheme.primary)),
                                  if (entry.blockId != null)
                                    const Padding(
                                      padding: EdgeInsets.only(left: 8),
                                      child: Text('摘录', style: TextStyle(fontSize: 12)),
                                    ),
                                  const Spacer(),
                                  IconButton(
                                    tooltip: '定位段落',
                                    onPressed: () {
                                      if (entry.blockId != null) notes.selectBlock(entry.blockId);
                                      widget.onPage(entry.page);
                                    },
                                    icon: const Icon(Icons.my_location_outlined),
                                  ),
                                  IconButton(
                                    tooltip: '删除笔记',
                                    onPressed: () => notes.removeEntry(entry.id),
                                    icon: const Icon(Icons.delete_outline),
                                  ),
                                ]),
                                if (entry.quote != null)
                                  SelectableText(
                                    entry.quote!,
                                    style: TextStyle(color: scheme.onSurfaceVariant, fontStyle: FontStyle.italic),
                                  ),
                                if (entry.text.isNotEmpty) SelectableText(entry.text),
                              ]),
                            ),
                          );
                        },
                      ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// 窄屏使用底部抽屉；宽屏通过 ReaderNotes.notebookVisible 渲染停靠侧栏。
Future<void> openNotebook(BuildContext context, AppState app) async {
  if (MediaQuery.sizeOf(context).width >= 840) {
    app.readerNotes.setNotebookVisible(!app.readerNotes.notebookVisible);
    return;
  }
  app.readerNotes.setNotebookVisible(true);
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (sheetContext) => FractionallySizedBox(
      heightFactor: 0.82,
      child: NotebookPanel(
        app: app,
        onPage: (page) {
          app.updateReading(() {
            app.page = page;
            app.textMode = true;
          });
          Navigator.of(sheetContext).pop();
        },
      ),
    ),
  );
  app.readerNotes.setNotebookVisible(false);
}

class ReaderInkToolbar extends StatelessWidget {
  const ReaderInkToolbar({super.key, required this.app});
  final AppState app;

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: app.readerNotes,
        builder: (context, _) {
          final notes = app.readerNotes;
          return Row(mainAxisSize: MainAxisSize.min, children: [
            for (final (tool, icon, label) in [
              (InkTool.pen, Icons.edit, '画笔'),
              (InkTool.highlighter, Icons.border_color_outlined, '荧光笔'),
              (InkTool.eraser, Icons.auto_fix_normal, '橡皮'),
            ])
              IconButton(
                tooltip: label,
                isSelected: notes.tool == tool,
                color: notes.tool == tool ? Theme.of(context).colorScheme.primary : null,
                icon: Icon(icon),
                onPressed: notes.isBound ? () => notes.selectTool(tool) : null,
              ),
          ]);
        },
      );
}
