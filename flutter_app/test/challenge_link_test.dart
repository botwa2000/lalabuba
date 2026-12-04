// Challenge links (1.0.32): same format as the web's share.js. Library pictures
// have no seed → seed=0 + img= + l=, never expiring; generated /img/c pictures
// get exp= (7 days); no seed and no shareable image → no link (button hidden).
import 'package:flutter_test/flutter_test.dart';
import 'package:lalabuba/features/canvas/challenge_link.dart';

void main() {
  final now = DateTime.utc(2026, 12, 5, 10);

  test('library picture without a seed gets a link: seed=0, img=, l=, no exp', () {
    const img = 'https://lalabuba.com/img/g/adventskalender-easy-983674913.png';
    expect(canBuildChallenge(imageUrl: img), isTrue);
    final url = buildChallengeUrl(
      baseUrl: 'https://lalabuba.com/', subject: 'Pinguin mit Weihnachtsmütze', difficulty: 'easy',
      cid: 'abc123', lang: 'de_DE', imageUrl: img, now: now)!;
    final u = Uri.parse(url);
    expect(u.path, '/');
    expect(u.queryParameters['s'], '1');
    expect(u.queryParameters['seed'], '0');
    expect(u.queryParameters['img'], '/img/g/adventskalender-easy-983674913.png');
    expect(u.queryParameters['l'], 'de');
    expect(u.queryParameters['q'], 'Pinguin mit Weihnachtsmütze');
    expect(u.queryParameters['d'], 'easy');
    expect(u.queryParameters['cid'], 'abc123');
    expect(u.queryParameters.containsKey('exp'), isFalse, reason: 'library links never expire');
  });

  test('generated picture keeps its seed and gets a 7-day exp', () {
    final url = buildChallengeUrl(
      baseUrl: 'https://lalabuba.com', subject: 'cat', difficulty: 'medium', cid: 'x',
      lang: 'en', seed: 42, imageUrl: 'https://lalabuba.com/img/c/abc-123.png', now: now)!;
    final u = Uri.parse(url);
    expect(u.queryParameters['seed'], '42');
    expect(u.queryParameters['img'], '/img/c/abc-123.png');
    expect(int.parse(u.queryParameters['exp']!), now.add(const Duration(days: 7)).millisecondsSinceEpoch);
  });

  test('seed only (no stored image) still works, without img=', () {
    final u = Uri.parse(buildChallengeUrl(
        baseUrl: 'https://lalabuba.com', subject: 'cat', difficulty: 'hard', cid: 'x', lang: 'fr', seed: 7)!);
    expect(u.queryParameters['seed'], '7');
    expect(u.queryParameters.containsKey('img'), isFalse);
    expect(u.queryParameters['l'], 'fr');
  });

  test('no seed and no shareable image → no link', () {
    expect(canBuildChallenge(), isFalse);
    expect(canBuildChallenge(imageUrl: 'https://example.com/x.png'), isFalse);
    expect(canBuildChallenge(imageUrl: 'https://lalabuba.com/img/g/../../etc.png'), isFalse);
    expect(buildChallengeUrl(baseUrl: 'https://lalabuba.com', subject: 's', difficulty: 'easy', cid: 'x',
        lang: 'en', imageUrl: 'https://lalabuba.com/other/pic.png'), isNull);
  });
}
