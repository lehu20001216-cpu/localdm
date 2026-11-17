import 'dart:ui' as ui;
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/reader_notes.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/notebook.dart';
import 'package:localdm_tablet/screens/reader.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _SampleImageProvider extends ImageProvider<_SampleImageProvider> {
  const _SampleImageProvider(this.width, this.height);
  final int width;
  final int height;

  @override
  Future<_SampleImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<_SampleImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(_SampleImageProvider key, ImageDecoderCallback decode) {
    final recorder = ui.PictureRecorder();
    Canvas(recorder).drawRect(
      Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
      Paint()..color = Colors.white,
    );
    final future = recorder
        .endRecording()
        .toImage(width, height)
        .then((img) => ImageInfo(image: img));
    return OneFrameImageStreamCompleter(future);
  }
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('原稿使用实际解码图片比例且可画笔批注', (tester) async {
    tester.view.physicalSize = const Size(600, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    final app = AppState();
    await tester.runAsync(() => app.load());
    await app.readerNotes.bind('session', 'role');
    const image = _SampleImageProvider(200, 100);
    await tester.pumpWidget(
      AppScope(
        state: app,
        child: MaterialApp(
          home: Scaffold(
            body: PageReader(
              title: '合成角色本',
              pageCount: 1,
              page: 1,
              onPage: (_) {},
              asset: (_) => image,
              allowText: true,
              openedPages: 1,
              onOpen: (_) => true,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final page = find.byWidgetPredicate((w) => w.runtimeType.toString() == '_Page');
    expect(page, findsOneWidget);
    final ratio = tester.widget<AspectRatio>(
      find.descendant(of: page, matching: find.byType(AspectRatio)).first,
    );
    expect(ratio.aspectRatio, closeTo(2.0, 0.01));

    await tester.tap(find.byTooltip('画笔'));
    await tester.pump();
    expect(app.readerNotes.tool, InkTool.pen);

    // 批注不因夜读模式变化而改变已保存颜色。
    app.readerNotes.beginStroke(1, const Offset(20, 30), const Size(200, 100));
    app.readerNotes.endStroke();
    final storedColor = app.readerNotes.strokesFor(1).single.color;
    app.updateReading(() => app.night = NightMode.invert);
    await tester.pump();
    expect(app.readerNotes.strokesFor(1).single.color, storedColor);
  });

  testWidgets('笔记面板可添加并移除本地条目', (tester) async {
    final app = AppState();
    await tester.runAsync(() => app.load());
    await app.readerNotes.bind('session', 'role');
    await tester.pumpWidget(
      MaterialApp(home: Scaffold(body: NotebookPanel(app: app, onPage: (_) {}))),
    );
    await tester.enterText(find.byKey(const ValueKey('notebook-input')), '合成备注');
    await tester.tap(find.text('保存笔记'));
    await tester.pump();
    expect(find.text('合成备注'), findsOneWidget);
    expect(app.readerNotes.entries, hasLength(1));
    await tester.tap(find.byTooltip('删除笔记'));
    await tester.pump();
    expect(app.readerNotes.entries, isEmpty);
  });
}
