import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:localdm_tablet/data/offline_reader_cache.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('offline_cache_isolates_server_package_session_role_version_and_never_downloads_ungranted_pages', () async {
    final dir = Directory.systemTemp.createTempSync('reader-cache-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final cache = OfflineReaderCache.at(dir.path);
    const path = '/tablet/role/source/1';
    const hidden = '/tablet/role/source/2';
    ReaderCacheScope scope({String server = 'http://pc:5188/', String device = 'device',
      String package = 'package', String session = 'session', String role = 'role', int generation = 1}) =>
      ReaderCacheScope(server: server, device: device, package: package, session: session, role: role, generation: generation);
    await cache.activate(scope(), {path});
    final downloaded = <String>[];
    await cache.prepare((p) async {
      downloaded.add(p);
      return Uint8List.fromList([1, 2, 3]);
    });
    expect(downloaded, [path]);
    expect(cache.has(hidden), isFalse);
    for (final other in [
      scope(server: 'http://other:5188/'), scope(device: 'other'), scope(package: 'other'),
      scope(session: 'other'), scope(role: 'other'), scope(generation: 2), scope().withRevision('new-local-version'),
    ]) {
      await cache.activate(other, {path});
      expect(cache.has(path), isFalse);
    }
    await cache.activate(scope(), {path});
    expect(cache.has(path), isTrue);
    await cache.activate(scope(), {});
    expect(cache.has(path), isFalse);
    // 切换期间的迟到下载不得成为新身份的数据。
    await cache.activate(scope(), {hidden});
    final pending = Completer<Uint8List?>();
    final prepare = cache.prepare((_) => pending.future);
    await cache.activate(scope(role: 'other'), {hidden});
    pending.complete(Uint8List.fromList([4, 5, 6]));
    await prepare;
    expect(cache.has(hidden), isFalse);
  });
  test('offline_cache_adapters_enforce_full_identity_authorization_revision_and_async_isolation', () async {
    final dir = Directory.systemTemp.createTempSync('cache-origin-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final cache = OfflineReaderCache.at(dir.path);
    const a = ReaderCacheScope(server: 'http://PC:80', device: 'd', package: 'p',
      session: 's', role: 'r', generation: 1, revision: 'v');
    const b = ReaderCacheScope(server: 'http://pc/', device: 'd', package: 'p',
      session: 's', role: 'r', generation: 1, revision: 'v');
    const path = '/tablet/role/source/1';
    await cache.activate(a, {path});
    await cache.prepare((_) async => Uint8List.fromList([1, 2]));
    await cache.saveSnapshot(a.server, a.device, {'identity': a.identity}, () => true);
    final reopened = OfflineReaderCache.at(dir.path);
    await reopened.activate(b, {path});
    expect(reopened.has(path), isTrue);
    expect(await reopened.readSnapshot(b.server, b.device), {'identity': b.identity});
    await reopened.activate(b, {});
    expect(reopened.has(path), isFalse);
    await reopened.forgetSnapshot(b.server, b.device);
    expect(await cache.readSnapshot(a.server, a.device), isNull);
  });
}
