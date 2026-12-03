import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/offline_reader_cache.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('offline_reader_preserves_platform_storage_navigation_notes_covered_pages_and_reconnection', () async {
    final dir = Directory.systemTemp.createTempSync('reader-integration-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final app = AppState()..readerCache = OfflineReaderCache.at(dir.path);
    addTearDown(app.dispose);
    await app.load();
    app.stage = Stage.waitingStory;
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
    final requests = <String>[];
    final progressWrites = <Map<String, dynamic>>[];
    final progressWritten = Completer<void>();
    var mine = 'role-a';
    Completer<http.Response>? pendingBook;
    final bookRequested = Completer<void>();
    http.Response json(Object value) => http.Response(jsonEncode(value), 200, headers: {'content-type': 'application/json'});
    app.api = TabletApi(Uri.parse('http://pc:5188/'), 'device', MockClient((r) async {
      switch (r.url.path) {
        case '/tablet/catalog':
          return json({'storyTitle': '合成项目', 'storyState': 'Ready', 'generation': 3,
            'sessionId': 'session', 'roles': [{'roleId': 'role-a', 'displayName': '合成角色'}],
            'claimedRoles': [if (mine.isNotEmpty) mine], 'mine': mine, 'cards': []});
        case '/tablet/role/book':
          final delayed = pendingBook;
          if (delayed != null) {
            if (!bookRequested.isCompleted) bookRequested.complete();
            return delayed.future;
          }
          return mine.isEmpty ? http.Response('', 404) : json({'storyTitle': '合成项目', 'roleId': 'role-a',
            'chapters': [], 'sourcePageCount': 12, 'openedPages': 9, 'publicHandbookPageCount': 1,
            'truthUnlocked': false, 'truthPageCount': 0});
        case '/tablet/role/progress':
          if (r.method == 'POST') {
            progressWrites.add(jsonDecode(r.body) as Map<String, dynamic>);
            if (!progressWritten.isCompleted) progressWritten.complete();
            return json({'saved': true});
          }
          return json({
            'identity': {
              'sessionId': 'session', 'generation': 3, 'roleId': 'role-a',
              'claimEpoch': 4, 'transitionEpoch': 0, 'instanceId': 'server-instance',
            },
            'characterOffset': 0,
            'settings': {'sourcePageNumber': 1, 'preferText': false, 'fontSize': 19, 'lineSpacing': '1.95'},
          });
        case '/tablet/public':
          return json({'sessionId': 'session', 'messages': [], 'nextSequence': 0, 'host': {'busy': false, 'speaking': false}});
        case '/tablet/ui':
          return json({'sessionId': 'session', 'phaseTitle': '合成阶段', 'phaseIndex': 1, 'phaseCount': 1,
            'phases': [], 'controlsNote': '', 'pendingMaterialCount': 0, 'releasedMaterialCount': 0});
        default:
          if (r.url.path.contains('/source/')) {
            requests.add(r.url.path);
            return http.Response.bytes(base64Decode(png), 200, headers: {'content-type': 'image/png'});
          }
          return http.Response('', 404);
      }
    }));
    await app.poll();
    expect(app.stage, Stage.inGame);
    app.setPage(2);
    await progressWritten.future;
    expect(progressWrites.single['identity'], {
      'sessionId': 'session', 'generation': 3, 'roleId': 'role-a',
      'claimEpoch': 4, 'transitionEpoch': 0, 'instanceId': 'server-instance',
    });
    await app.prepareReaderCache();
    expect(requests, contains('/tablet/role/source/9'));
    expect(requests, contains('/tablet/handbook/source/1'));
    expect(requests, isNot(contains('/tablet/role/source/10')));
    expect(app.pageCached(9), isTrue);
    expect(app.pageCached(10), isFalse);
    app.setOnline(false);
    app.setPage(9);
    expect(app.pageAvailable(9), isTrue);
    expect(app.pageAvailable(10), isFalse);
    expect(app.openPage(10), isFalse);
    expect(app.readerCache.bytes('/tablet/role/source/9'), isA<Uint8List>());
    expect(app.image('/tablet/role/source/9', 'unused'), isA<MemoryImage>());
    for (final provider in [
      app.image('/tablet/role/source/10', 'unused'),
      app.cardImage('synthetic-unavailable', 'front'),
    ]) {
      expect(provider, isNot(isA<NetworkImage>()));
      expect(provider, isNot(isA<AssetImage>()));
      await expectLater(provider.obtainKey(ImageConfiguration.empty), throwsStateError);
    }
    // Catalog 已重新可达但授权书尚未确认时，旧缓存不得继续读取。
    final delayed = Completer<http.Response>();
    pendingBook = delayed;
    final reconnect = app.poll();
    await bookRequested.future;
    expect(app.readerAuthorizationPending, isTrue);
    expect(app.pageCached(9), isFalse);
    expect(app.pageAvailable(9), isFalse);
    delayed.complete(http.Response('', 503));
    await reconnect;
    pendingBook = null;
    mine = '';
    await app.poll();
    expect(app.stage, Stage.pickRole);
    expect(app.readerAuthorizationPending, isFalse);
    expect(app.pageCached(9), isFalse);
  });
}
