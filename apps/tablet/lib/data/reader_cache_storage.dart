import 'dart:typed_data';

typedef ReaderCacheRecord = ({Uint8List bytes, String digest});

abstract interface class ReaderCacheStorage {
  Future<ReaderCacheRecord?> read(String key);
  Future<void> write(String key, Uint8List bytes, String digest);
  Future<void> remove(String key);
  String? fileUrl(String key);
}
