import 'dart:typed_data';
import 'reader_cache_storage.dart';

ReaderCacheStorage createReaderCacheStorage(String? directory) => _Unavailable();

class _Unavailable implements ReaderCacheStorage {
  @override
  Future<ReaderCacheRecord?> read(String key) async => null;
  @override
  Future<void> write(String key, Uint8List bytes, String digest) async =>
      throw UnsupportedError('Persistent reader storage unavailable');
  @override
  Future<void> remove(String key) async {}
  @override
  String? fileUrl(String key) => null;
}
