import 'package:flutter/widgets.dart';

import 'card_store.dart';

CardStore createCardStore(String? directory) => _NoCardStore();

class _NoCardStore implements CardStore {
  @override
  bool get supported => false;
  @override
  Future<void> open() async {}
  @override
  bool has(String key) => false;
  @override
  String? fileUrl(String key) => null;
  @override
  ImageProvider? image(String key) => null;
  @override
  Future<void> save(String key, List<int> bytes) async {}
  @override
  Future<void> keepOnly(Set<String> keys) async {}
}
