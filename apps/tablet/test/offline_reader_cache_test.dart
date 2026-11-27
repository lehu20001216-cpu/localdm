import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/offline_reader_cache.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('reader-cache-'));
  tearDown(() => dir.deleteSync(recursive: true));

  const scope = ReaderCacheScope(
    server: 'http://pc:5188/', device: 'synthetic-device',
    package: 'synthetic-package', session: 'session-a', role: 'role-a', generation: 7,
  );
  const first = '/tablet/role/source/1';
  const far = '/tablet/role/source/20';

  test('offline_cache_uses_verified_persistent_entries_instead_of_page_distance_or_online_status', () async {
    final cache = OfflineReaderCache.at(dir.path);
    await cache.activate(scope, {first, far});
    final bytes = Uint8List.fromList([1, 2, 3, 4]);
    await cache.prepare((path) async => path == far ? bytes : null);
    expect(cache.has(first), isFalse);
    expect(cache.has(far), isTrue);
    expect(cache.image(far), isNotNull);
    final reopened = OfflineReaderCache.at(dir.path);
    await reopened.activate(scope, {first, far});
    expect(reopened.has(far), isTrue);
    expect(reopened.bytes(far), bytes);
    // 损坏真实文件后重新打开，清单不能把坏文件计为已准备。
    final imageFile = dir.listSync().whereType<File>().singleWhere((f) => f.path.endsWith('.bin'));
    await imageFile.writeAsBytes([0]);
    final corrupted = OfflineReaderCache.at(dir.path);
    await corrupted.activate(scope, {first, far});
    expect(corrupted.has(far), isFalse);
    expect(corrupted.ready, 0);
  });
  test('verified_cache_returns_independent_bytes_and_keeps_verified_content_after_consumer_mutation', () async {
    final cache = OfflineReaderCache.at(dir.path);
    await cache.activate(scope, {first});
    await cache.prepare((_) async => Uint8List.fromList([1, 2, 3, 4]));
    final returned = cache.bytes(first)!;
    returned[0] = 99;
    expect(cache.bytes(first), [1, 2, 3, 4]);
    expect(cache.complete, isTrue);
    final reopened = OfflineReaderCache.at(dir.path);
    await reopened.activate(scope, {first});
    expect(reopened.bytes(first), [1, 2, 3, 4]);
  });
}
