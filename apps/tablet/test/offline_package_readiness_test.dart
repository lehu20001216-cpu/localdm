import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/offline_reader_cache.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('offline_cache_prepares_all_authorized_pages_and_reports_partial_failure_without_false_completion', () async {
    final dir = Directory.systemTemp.createTempSync('reader-cache-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final cache = OfflineReaderCache.at(dir.path, maxBytes: 8);
    const scope = ReaderCacheScope(server: 'http://pc:5188/', device: 'device', package: 'package',
      session: 'session', role: 'role', generation: 1);
    const p1 = '/tablet/role/source/1';
    const p2 = '/tablet/handbook/source/1';
    const p3 = '/tablet/role/source/3';
    await cache.activate(scope, {p1, p2, p3});
    final requests = <String>[];
    await cache.prepare((p) async {
      requests.add(p);
      return p == p1 ? Uint8List.fromList([1, 2, 3, 4]) : null;
    });
    expect(requests.toSet(), {p1, p2, p3});
    expect(cache.ready, 1);
    expect(cache.missing, 2);
    expect(cache.complete, isFalse);
    await cache.prepare((p) async => Uint8List.fromList([1, 2, 3, 4, 5]));
    expect(cache.ready, 1);
    expect(cache.complete, isFalse);
    expect(cache.lastError, isNotNull);
    await cache.clear();
    expect(cache.ready, 0);
    expect(cache.has(p1), isFalse);
  });
}
