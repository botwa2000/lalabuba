// Challenge link — the same format as the web's share.js buildShareUrl():
//   <base>/?s=1&q=<subject>&d=<difficulty>&seed=<seed|0>&cid=<cid>[&img=<path>[&exp=<ms>]]&l=<lang>
// A link needs either the picture's seed (generated picture) or its stored
// image path (library /img/g/… or generated /img/c/…). Library pictures have no
// seed, so they are shared by img= alone with seed=0, exactly like the web.
// Generated pictures (/img/c) are deleted after 7 days, so only those links get
// exp=; library links don't expire.

final _imgPathRe = RegExp(r'^/img/(g|c)/[A-Za-z0-9_-]+\.(png|jpe?g)$');

/// The shareable image path (`/img/g/…` or `/img/c/…`) of [imageUrl], or null.
String? challengeImagePath(String? imageUrl) {
  if (imageUrl == null) return null;
  final path = Uri.tryParse(imageUrl)?.path;
  return path != null && _imgPathRe.hasMatch(path) ? path : null;
}

/// Whether a challenge link can be made for this picture.
bool canBuildChallenge({int? seed, String? imageUrl}) =>
    seed != null || challengeImagePath(imageUrl) != null;

/// The challenge URL, or null when neither a seed nor a shareable image exists.
String? buildChallengeUrl({
  required String baseUrl,
  required String subject,
  required String difficulty,
  required String cid,
  required String lang,
  int? seed,
  String? imageUrl,
  DateTime? now,
}) {
  final img = challengeImagePath(imageUrl);
  if (seed == null && img == null) return null;
  final base = baseUrl.replaceFirst(RegExp(r'/+$'), '');
  final b = StringBuffer('$base/?s=1')
    ..write('&q=${Uri.encodeQueryComponent(subject)}')
    ..write('&d=${Uri.encodeQueryComponent(difficulty)}')
    ..write('&seed=${seed ?? 0}')
    ..write('&cid=$cid');
  if (img != null) {
    b.write('&img=${Uri.encodeQueryComponent(img)}');
    if (!img.startsWith('/img/g/')) {
      final exp = (now ?? DateTime.now()).add(const Duration(days: 7)).millisecondsSinceEpoch;
      b.write('&exp=$exp');
    }
  }
  b.write('&l=${lang.split(RegExp('[-_]')).first}');
  return b.toString();
}
