import 'dart:async';
import 'dart:typed_data';

import 'package:localdm_tablet/data/offline_reader_cache.dart';

/// 真实平台测试共用契约。使用独立的合成身份，不依赖真实服务器、剧本或内存 mock。
class OfflineCachePlatformContract {
  OfflineCachePlatformContract(this.runId);
  final String runId;
  static const server = 'http://cache-test.invalid/';
  static const hidden = '/tablet/role/source/99';
  final paths = <String>{
    for (var i = 1; i <= 8; i++) '/tablet/role/source/$i',
    '/tablet/handbook/source/1',
  };
  ReaderCacheScope scope({String host = server, String? device, String? package,
    String session = 'session', String role = 'role', int generation = 1,
    String revision = 'revision'}) => ReaderCacheScope(
      server: host, device: device ?? 'device-$runId', package: package ?? 'package-$runId',
      session: session, role: role, generation: generation, revision: revision);

  Uint8List expected(String path) => Uint8List.fromList(path.codeUnits);
  void require(bool condition, String message) {
    if (!condition) throw StateError(message);
  }
  bool matches(Uint8List? actual, String path) {
    final bytes = expected(path);
    if (actual == null || actual.length != bytes.length) return false;
    for (var i = 0; i < bytes.length; i++) {
      if (actual[i] != bytes[i]) return false;
    }
    return true;
  }

  Future<void> prepare() async {
    final cache = OfflineReaderCache();
    final identity = scope();
    await cache.activate(identity, paths);
    require(cache.ready == 0, 'new test identity unexpectedly contains resources');
    final requested = <String>{};
    await cache.prepare((path) async {
      requested.add(path);
      return paths.take(5).contains(path) ? expected(path) : null;
    });
    require(requested.length == paths.length && !requested.contains(hidden), 'authorization queue');
    require(cache.ready == 5 && cache.missing == 4 && !cache.complete, 'partial cache must not be complete');
    await cache.prepare((path) async => expected(path));
    require(cache.complete && cache.ready == paths.length, 'all resources must be persisted');
    await cache.saveSnapshot(identity.server, identity.device, {
      'identity': identity.identity,
      'paths': paths.toList(),
    }, () => true);
    require((await cache.readSnapshot(identity.server, identity.device))?['identity'] == identity.identity,
      'authorization manifest was not persisted');
  }

  Future<void> restore() async {
    // 由外部 runner 在新的浏览器页面/新的原生进程中调用。
    // 不能调用 prepare 或从网络补齐；清单缺失即失败。
    final cache = OfflineReaderCache();
    final identity = scope();
    final saved = await cache.readSnapshot(identity.server, identity.device);
    require(saved != null && saved['identity'] == identity.identity, 'persisted manifest missing or mismatched');
    final restored = (saved!['paths'] as List).cast<String>().toSet();
    require(restored.length == paths.length && restored.containsAll(paths), 'manifest incomplete');
    await cache.activate(identity, restored);
    require(cache.complete && cache.missing == 0, 'restart did not restore complete cache');
    for (final path in paths) {
      require(matches(cache.bytes(path), path), 'persisted bytes differ: $path');
    }
    require(!cache.has(hidden), 'ungranted resource readable');
    for (final other in [
      scope(host: 'http://other-cache-test.invalid/'), scope(device: 'other-$runId'),
      scope(package: 'other-$runId'), scope(session: 'other'), scope(role: 'other'),
      scope(generation: 2), scope(revision: 'other'),
    ]) {
      await cache.activate(other, restored);
      require(cache.ready == 0 && !cache.complete, 'cache identity isolation failed');
    }
    await cache.activate(identity, {paths.first});
    require(cache.ready == 1 && !cache.has(paths.last), 'known authorization revocation not enforced');
    await cache.activate(identity, {hidden});
    final pending = Completer<Uint8List?>();
    final oldDownload = cache.prepare((_) => pending.future);
    await cache.activate(scope(role: 'other'), {hidden});
    pending.complete(Uint8List.fromList([1, 2, 3]));
    await oldDownload;
    require(!cache.has(hidden), 'late download crossed identity');
  }
}
