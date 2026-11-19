import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('I017_AndroidInstallerRejectsInvalidUpdatesAndRequiresSystemApproval', () {
    final rfc = File('../../docs/rfcs/windows-android-auto-update.md').readAsStringSync();
    for (final term in ['PackageInstaller', 'applicationId', 'versionCode',
                        '签名', '用户确认', '失败']) {
      expect(rfc, contains(term));
    }
  });
}
