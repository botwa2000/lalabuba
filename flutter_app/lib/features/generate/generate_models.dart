import 'dart:typed_data';

class GenerationRequest {
  final String subject;      // English subject string
  final String difficulty;
  final int width;
  final int height;
  final int seed;
  final String deviceId;
  final String? subscriptionToken;
  /// Where the subject came from (custom | card | daily | surprise | voice |
  /// scene | explore | again) and the UI language — for the stats dashboard.
  final String? source;
  final String? lang;

  const GenerationRequest({
    required this.subject,
    required this.difficulty,
    required this.width,
    required this.height,
    required this.seed,
    required this.deviceId,
    this.subscriptionToken,
    this.source,
    this.lang,
  });

  Map<String, dynamic> toJson() => {
        'subject': subject,
        'difficulty': difficulty,
        'size': 'medium',
        'width': width,
        'height': height,
        'seed': seed,
        if (source != null) 'source': source,
        if (lang != null) 'lang': lang,
        // This build shows ready-made pictures when the same words were
        // re-drawn too often (server G7 reroll cap).
        'caps': const ['reroll_cap'],
      };
}

/// A reviewed library picture the server offers when drawing is paused
/// (rate_limited) or the same words were re-drawn too often (reroll_cap).
class ReadyPicture {
  final String url;        // absolute https://lalabuba.com/img/g/...
  final String label;      // in the child's language
  final String subject;    // English subject
  final String difficulty;

  const ReadyPicture({required this.url, required this.label, required this.subject, required this.difficulty});

  static List<ReadyPicture> listFrom(Object? raw, String baseUrl) {
    if (raw is! List) return const [];
    final out = <ReadyPicture>[];
    for (final p in raw) {
      if (p is! Map) continue;
      final url = p['url'];
      if (url is! String || !url.startsWith('/img/g/')) continue;
      final subject = p['subject'] is String ? p['subject'] as String : '';
      out.add(ReadyPicture(
        url: '$baseUrl$url',
        label: p['label'] is String ? p['label'] as String : subject,
        subject: subject,
        difficulty: const ['easy', 'medium', 'hard'].contains(p['difficulty']) ? p['difficulty'] as String : 'easy',
      ));
      if (out.length == 3) break;
    }
    return out;
  }
}

class GenerationResult {
  final Uint8List imageBytes;
  final int seed;
  final String? imageUrl; // absolute https://lalabuba.com/img/c/... or null
  final String subject;

  const GenerationResult({
    required this.imageBytes,
    required this.seed,
    required this.subject,
    this.imageUrl,
  });
}
