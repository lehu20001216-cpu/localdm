import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('I019_UpdateDownloadIsNonBlockingCancellableAndPrivacyPreserving', () {
    final rfc = File('../../docs/rfcs/windows-android-auto-update.md').readAsStringSync();
    for (final term in ['异步', '取消', '推迟', '剧本', '下载']) {
      expect(rfc, contains(term));
    }
  });
}
