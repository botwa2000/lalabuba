import 'package:flutter_test/flutter_test.dart';
import 'package:lalabuba/features/canvas/narration_service.dart';

// Privacy (2026-12-19): narration may only use an on-device Android voice.
void main() {
  Map<String, String> v(String name, String locale, {String net = '0', String features = ''}) =>
      {'name': name, 'locale': locale, 'network_required': net, 'features': features};

  final voices = [
    v('de-de-x-net', 'de-DE', net: '1'),
    v('de-de-x-local', 'de-DE'),
    v('en-gb-x-local', 'en-GB'),
    v('en-us-x-net', 'en-US', net: '1'),
    v('tr-tr-x-local', 'tr-TR', features: 'embeddedTts\tnotInstalled'),
  ];

  test('exact locale, local voice only', () {
    expect(pickLocalVoice(voices, 'de-DE')?['name'], 'de-de-x-local');
  });
  test('falls back to same-language local voice, never a network one', () {
    expect(pickLocalVoice(voices, 'en-US')?['name'], 'en-gb-x-local');
  });
  test('voice whose data is not installed is skipped', () {
    expect(pickLocalVoice(voices, 'tr-TR'), isNull);
  });
  test('no voices / bad input → null', () {
    expect(pickLocalVoice(null, 'de-DE'), isNull);
    expect(pickLocalVoice([], 'de-DE'), isNull);
    expect(pickLocalVoice([{'name': 'x', 'locale': 'de-DE'}], 'de-DE'), isNull); // no network flag → not trusted
  });
}
