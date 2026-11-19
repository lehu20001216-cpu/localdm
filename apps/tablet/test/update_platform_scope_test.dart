import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('I018_IosHasNoRegisteredAutomaticUpdateMechanism', () {
    final rfc = File('../../docs/rfcs/windows-android-auto-update.md').readAsStringSync();
    expect(rfc, contains('iOS'));
    expect(rfc, contains('不实施'));
    final main = File('lib/main.dart').readAsStringSync();
    expect(main, isNot(contains('itms-services')));
  });
}
