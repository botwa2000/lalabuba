// G7 (2026-12-03): a paused (429 rate_limited) or re-drawn-too-often (409
// reroll_cap) answer becomes a GenerateError with minutes + ready-made pictures,
// and the request tells the server this build can show them (caps).
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:lalabuba/core/config/app_config.dart';
import 'package:lalabuba/features/generate/generate_service.dart';

const _config = AppConfig(
  dailyChallenge: false,
  galleryEnabled: true,
  challengeMode: false,
  maxPalette: false,
  pencilMode: true,
  analyticsEnabled: false,
  iapEnabled: false,
  blobSharing: false,
  apiBaseUrl: 'https://lalabuba.test/',
  generatePath: '/api/generate-image',
  timeoutSeconds: 30,
  subjectMaxLength: 80,
  undoStackDepth: 20,
  dailyFreeGenerations: 3,
);

class _Adapter implements HttpClientAdapter {
  final int status;
  final Map<String, dynamic> body;
  Map<String, dynamic>? sent;
  _Adapter(this.status, this.body);

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    sent = options.data is Map<String, dynamic> ? options.data as Map<String, dynamic> : null;
    return ResponseBody.fromString(jsonEncode(body), status, headers: {
      'content-type': ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

Future<(GenerateError, _Adapter)> _run(int status, Map<String, dynamic> body) async {
  final adapter = _Adapter(status, body);
  final svc = GenerateService(_config, adapter: adapter);
  try {
    await svc.generate(subject: 'Huella de gato', difficulty: 'easy', colorCount: 12, seed: 7);
  } on GenerateError catch (e) {
    return (e, adapter);
  }
  fail('expected a GenerateError');
}

const _pics = [
  {'url': '/img/g/cat-easy-1.png', 'subject': 'cat curled up sleeping', 'label': 'Gato durmiendo', 'difficulty': 'easy'},
  {'url': '/img/g/cat-easy-2.png', 'subject': 'kitten playing with yarn', 'label': 'Gatito con lana', 'difficulty': 'medium'},
  {'url': 'https://evil.test/x.png', 'subject': 'x', 'label': 'x', 'difficulty': 'easy'},
  {'url': '/img/g/cat-easy-3.png', 'subject': 'cat chasing a butterfly', 'label': 'Gato y mariposa', 'difficulty': 'hard'},
];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('429 rate_limited → minutes + 3 absolute library pictures', () async {
    final (e, adapter) = await _run(429, {'error': 'x', 'code': 'rate_limited', 'retryAfterSec': 1381, 'pictures': _pics});
    expect(e.key, 'rateLimitedMsg');
    expect(e.retryAfterMin, 24);
    expect(e.pictures.length, 3);
    expect(e.pictures.first.url, 'https://lalabuba.test/img/g/cat-easy-1.png');
    expect(e.pictures.first.label, 'Gato durmiendo');
    expect(e.pictures.every((p) => p.url.startsWith('https://lalabuba.test/img/g/')), isTrue,
        reason: 'foreign URLs are dropped');
    expect(adapter.sent?['caps'], contains('reroll_cap'));
  });

  test('409 reroll_cap → rerollCapMsg with pictures', () async {
    final (e, _) = await _run(409, {'error': 'x', 'code': 'reroll_cap', 'pictures': _pics});
    expect(e.key, 'rerollCapMsg');
    expect(e.pictures, isNotEmpty);
  });

  test('503 paused (safety check / picture service down) → pausedMsg with pictures', () async {
    final (e, _) = await _run(503, {'error': 'x', 'code': 'paused', 'pictures': _pics});
    expect(e.key, 'pausedMsg');
    expect(e.pictures.length, 3);
  });

  test('500 paused → pausedMsg; 500 without a code → generationError', () async {
    expect((await _run(500, {'error': 'x', 'code': 'paused', 'pictures': _pics})).$1.key, 'pausedMsg');
    final (e, _) = await _run(500, {'error': 'x'});
    expect(e.key, 'generationError');
    expect(e.pictures, isEmpty);
  });

  test('older 429 without a code keeps the old message', () async {
    final (e, _) = await _run(429, {'error': 'Too many requests'});
    expect(e.key, 'accountRateLimitError');
    expect(e.pictures, isEmpty);
  });
}
