import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/hold_to_talk.dart';
import 'package:localdm_tablet/screens/talk.dart';
import 'package:record/record.dart';
import 'package:shared_preferences/shared_preferences.dart';

class FakeRecorder extends RecordPlatform {
  bool stopped = false;
  bool disposed = false;
  final audio = StreamController<Uint8List>(sync: true);
  @override
  Future<void> create(String id) async {}
  @override
  Future<bool> hasPermission(String id, {bool request = true}) async => true;
  @override
  Stream<RecordState> onStateChanged(String id) => const Stream.empty();
  @override
  Stream<RecordStop> onStopped(String id) => const Stream.empty();
  @override
  Future<Stream<Uint8List>> startStream(String id, RecordConfig config) async {
    expect(config.sampleRate, 16000);
    expect(config.numChannels, 1);
    return audio.stream;
  }
  @override
  Future<String?> stop(String id) async { stopped = true; return null; }
  @override
  Future<bool> isRecording(String id) async => false;
  @override
  Future<void> dispose(String id) async { disposed = true; }
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<void> _waitFor(WidgetTester tester, bool Function() condition) async {
  for (var i = 0; i < 30 && !condition(); i++) {
    await tester.pump(const Duration(milliseconds: 20));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
  }
  await tester.pump();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('59 秒后自动停录并提交识别', (tester) async {
    final old = RecordPlatform.instance;
    final recorder = FakeRecorder();
    RecordPlatform.instance = recorder;
    addTearDown(() => RecordPlatform.instance = old);
    var postedBytes = 0;
    String? recognized;
    final api = TabletApi(Uri.parse('http://localhost/'), 'device1234567890', MockClient((request) async {
      postedBytes = request.bodyBytes.length;
      return http.Response.bytes(utf8.encode('{"text":"到时停录"}'), 200);
    }));
    addTearDown(api.close);

    await tester.pumpWidget(MaterialApp(home: Scaffold(body: HoldToTalk(api: api, onText: (text) => recognized = text))));
    final gesture = await tester.startGesture(tester.getCenter(find.text('按住说话')));
    await tester.pump(const Duration(milliseconds: 700));
    expect(recorder.audio.hasListener, isTrue);
    recorder.audio.add(Uint8List.fromList([1, 2]));
    await tester.pump();
    await tester.pump(const Duration(seconds: 59));
    await _waitFor(tester, () => postedBytes > 0);

    expect(recorder.stopped, isTrue);
    expect(postedBytes, 2);
    expect(postedBytes, lessThan(60 * 16000 * 2));
    expect(recognized, '到时停录');
    expect(find.text('录音已达 59 秒上限，已自动停录并开始识别'), findsOneWidget);
    await gesture.cancel();
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('录音块超限时只提交低于服务端上限的 PCM', (tester) async {
    final old = RecordPlatform.instance;
    final recorder = FakeRecorder();
    RecordPlatform.instance = recorder;
    addTearDown(() => RecordPlatform.instance = old);
    var postedBytes = 0;
    final api = TabletApi(Uri.parse('http://localhost/'), 'device1234567890', MockClient((request) async {
      postedBytes = request.bodyBytes.length;
      return http.Response.bytes(utf8.encode('{"text":"已识别"}'), 200);
    }));
    addTearDown(api.close);

    await tester.pumpWidget(MaterialApp(home: Scaffold(body: HoldToTalk(api: api, onText: (_) {}))));
    final gesture = await tester.startGesture(tester.getCenter(find.text('按住说话')));
    await tester.pump(const Duration(milliseconds: 700));
    recorder.audio.add(Uint8List(59 * 16000 * 2 + 2));
    await tester.pump();
    await _waitFor(tester, () => postedBytes > 0);

    expect(recorder.stopped, isTrue);
    expect(postedBytes, 59 * 16000 * 2);
    expect(postedBytes, lessThan(60 * 16000 * 2));
    expect(find.text('录音已达 59 秒上限，已自动停录并开始识别'), findsOneWidget);
    await gesture.cancel();
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('长按手势取消时停止并丢弃录音', (tester) async {
    final old = RecordPlatform.instance;
    final recorder = FakeRecorder();
    RecordPlatform.instance = recorder;
    addTearDown(() => RecordPlatform.instance = old);
    var postedAudio = false;
    final api = TabletApi(Uri.parse('http://localhost/'), 'device1234567890', MockClient((request) async {
      postedAudio = true;
      return http.Response('{"text":"不应提交"}', 200);
    }));
    addTearDown(api.close);

    await tester.pumpWidget(MaterialApp(home: Scaffold(body: HoldToTalk(api: api, onText: (_) {}))));
    final gesture = await tester.startGesture(tester.getCenter(find.text('按住说话')));
    await tester.pump(const Duration(milliseconds: 700));
    recorder.audio.add(Uint8List.fromList([1, 2]));
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await gesture.cancel();
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pump();
    await _waitFor(tester, () => find.text('按住说话').evaluate().isNotEmpty);

    expect(recorder.stopped, isTrue);
    expect(postedAudio, isFalse);
    expect(find.text('录音已取消'), findsOneWidget);
    expect(find.text('按住说话'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('录音组件卸载时停止并丢弃录音', (tester) async {
    final old = RecordPlatform.instance;
    final recorder = FakeRecorder();
    RecordPlatform.instance = recorder;
    addTearDown(() => RecordPlatform.instance = old);
    var postedAudio = false;
    final api = TabletApi(Uri.parse('http://localhost/'), 'device1234567890', MockClient((request) async {
      postedAudio = true;
      return http.Response('{"text":"不应提交"}', 200);
    }));
    addTearDown(api.close);

    await tester.pumpWidget(MaterialApp(home: Scaffold(body: HoldToTalk(api: api, onText: (_) {}))));
    final gesture = await tester.startGesture(tester.getCenter(find.text('按住说话')));
    await tester.pump(const Duration(milliseconds: 700));
    recorder.audio.add(Uint8List.fromList([1, 2]));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    await _waitFor(tester, () => recorder.stopped && recorder.disposed);

    expect(recorder.stopped, isTrue);
    expect(recorder.disposed, isTrue);
    expect(postedAudio, isFalse);
    await gesture.cancel();
  });

  testWidgets('按住录音，松开后识别并回显，允许撤回并保留打字输入', (tester) async {
    final old = RecordPlatform.instance;
    final recorder = FakeRecorder();
    RecordPlatform.instance = recorder;
    addTearDown(() => RecordPlatform.instance = old);
    final state = AppState();
    await tester.runAsync(state.load);
    state.applyLink({'stage': 'inGame', 'section': 'talk'});
    var postedAudio = false;
    String? audioSecret;
    String? sentSayBody;
    state.api = TabletApi(Uri.parse('http://localhost/'), 'device1234567890', MockClient((request) async {
      if (request.url.path == '/tablet/say/audio') {
        postedAudio = true;
        audioSecret = request.headers['X-LocalDm-Secret'];
        expect(request.bodyBytes, [1, 2]);
        return http.Response.bytes(utf8.encode('{"text":"大家好"}'), 200);
      }
      if (request.url.path == '/tablet/say') {
        sentSayBody = utf8.decode(request.bodyBytes);
        return http.Response.bytes(utf8.encode('{"ok":true,"code":"ACCEPTED","message":"已发送"}'), 202);
      }
      return http.Response('', 404);
    }), 'secret0123456789abcdef0123456789ab');
    addTearDown(() => state.api?.close());

    await tester.pumpWidget(MaterialApp(home: AppScope(state: state, child: const Scaffold(body: SayBar()))));
    // 先保留已有打字草稿
    await tester.enterText(find.byType(TextField), '原草稿');
    expect(find.text('原草稿'), findsOneWidget);

    final gesture = await tester.startGesture(tester.getCenter(find.text('按住说话')));
    await tester.pump(const Duration(milliseconds: 700));
    await tester.pump();
    expect(find.text('松开发送识别'), findsOneWidget);
    recorder.audio.add(Uint8List.fromList([1, 2]));
    await tester.pump();
    await tester.pump();
    await gesture.up();
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await _waitFor(tester, () => find.text('撤回').evaluate().isNotEmpty);
    final chip = tester.widget<Chip>(find.byType(Chip).last);
    expect((chip.label as Text).data, '按住说话');
    expect(find.byType(SnackBar), findsNothing);
    expect(recorder.stopped, isTrue);
    expect(postedAudio, isTrue);
    expect(audioSecret, 'secret0123456789abcdef0123456789ab');
    expect(find.text('大家好'), findsOneWidget);
    expect(sentSayBody, isNull);

    // 撤回后恢复原草稿，且仍可正常打字发送
    await tester.tap(find.text('撤回'));
    await tester.pump();
    expect(find.text('原草稿'), findsOneWidget);
    expect(find.text('撤回'), findsNothing);

    await tester.tap(find.byTooltip('发送'));
    await tester.pumpAndSettle();
    expect(sentSayBody, contains('原草稿'));
    await tester.pumpWidget(const SizedBox());
  });
}
