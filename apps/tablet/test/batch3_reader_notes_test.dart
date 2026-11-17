import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/reader_notes.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> settlePersistence() async {
  await Future<void>.delayed(const Duration(milliseconds: 30));
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  test('笔迹使用归一化图像坐标且恢复后不依赖屏幕像素', () async {
    final notes = ReaderNotes();
    await notes.bind('synthetic-session', 'role-a');
    notes.selectTool(InkTool.pen);
    notes.beginStroke(1, const Offset(40, 60), const Size(400, 600));
    notes.extendStroke(const Offset(200, 300), const Size(400, 600));
    notes.endStroke();

    final stroke = notes.strokesFor(1).single;
    expect(stroke.points.first.x, 0.1);
    expect(stroke.points.first.y, 0.1);
    expect(stroke.points.last.x, 0.5);
    expect(stroke.points.last.y, 0.5);

    await settlePersistence();
    final reopened = ReaderNotes();
    await reopened.bind('synthetic-session', 'role-a');
    final restored = reopened.strokesFor(1).single;
    expect(restored.points.last.x * 800, 400);
    expect(restored.points.last.y * 1200, 600);
  });

  test('同一本角色不同页、不同局或不同角色的笔迹完全隔离', () async {
    final notes = ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.selectTool(InkTool.highlighter);
    notes.beginStroke(2, const Offset(50, 100), const Size(100, 200));
    notes.endStroke();
    expect(notes.strokesFor(1), isEmpty);
    expect(notes.strokesFor(2).single.tool, InkTool.highlighter);

    await settlePersistence();
    await notes.bind('session-one', 'role-b');
    expect(notes.strokesFor(2), isEmpty);
    await notes.bind('session-two', 'role-a');
    expect(notes.strokesFor(2), isEmpty);
    await notes.bind('session-one', 'role-a');
    expect(notes.strokesFor(2), hasLength(1));
  });

  test('橡皮只移除命中范围的当前页笔迹', () async {
    final notes = ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.selectTool(InkTool.pen);
    notes.beginStroke(1, const Offset(10, 20), const Size(100, 200));
    notes.endStroke();
    notes.beginStroke(1, const Offset(90, 180), const Size(100, 200));
    notes.endStroke();
    notes.selectTool(InkTool.eraser);
    notes.beginStroke(1, const Offset(10, 20), const Size(100, 200));
    expect(notes.strokesFor(1), hasLength(1));
    expect(notes.strokesFor(1).single.points.first.x, 0.9);
  });

  test('笔记与摘录绑定 source blockId、页码并在重启后恢复', () async {
    final notes = ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.addText('自己的判断', page: 1);
    notes.quoteBlock('block-a-2', '合成段落示例', page: 2);
    expect(notes.highlightedBlockId, 'block-a-2');
    expect(notes.entries.first.blockId, 'block-a-2');
    expect(notes.entries.first.quote, '合成段落示例');

    await settlePersistence();
    final reopened = ReaderNotes();
    await reopened.bind('session-one', 'role-a');
    expect(reopened.entries, hasLength(2));
    expect(reopened.entries.first.page, 2);
    expect(reopened.entries.last.text, '自己的判断');
    await reopened.bind('session-one', 'role-b');
    expect(reopened.entries, isEmpty);
  });

  test('一页上的坐标超界也被严格限制在 0 到 1', () async {
    final notes = ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.selectTool(InkTool.pen);
    notes.beginStroke(1, const Offset(-10, 300), const Size(100, 200));
    notes.endStroke();
    final point = notes.strokesFor(1).single.points.single;
    expect(point.x, 0);
    expect(point.y, 1);
  });
}
