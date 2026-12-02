// GenerateService retries the fast, harmless failures of a restarting server
// (2026-11-30: prod restarted, the request got a 502 in milliseconds and the child
// saw "The drawing service is busy") — and does NOT retry real answers.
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

// 1x1 PNG
final _png = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');

/// Plays back a script: an int = that HTTP status, 'refused' = connection error.
class _ScriptedAdapter implements HttpClientAdapter {
  final List<Object> script;
  int calls = 0;
  _ScriptedAdapter(this.script);

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    final step = script[calls < script.length ? calls : script.length - 1];
    calls++;
    if (step == 'refused') {
      throw DioException.connectionError(requestOptions: options, reason: 'Connection refused');
    }
    final status = step as int;
    if (status == 200) {
      return ResponseBody.fromBytes(_png, 200, headers: {
        'content-type': ['image/png'],
        'x-image-seed': ['7'],
      });
    }
    return ResponseBody.fromString('{"error":"x"}', status, headers: {
      'content-type': ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

Future<Object> _run(List<Object> script, {required int expectCalls}) async {
  final adapter = _ScriptedAdapter(script);
  final svc = GenerateService(_config, adapter: adapter);
  Object result;
  try {
    result = await svc.generate(subject: 'penguin skateboarding', difficulty: 'medium', colorCount: 12, seed: 7);
  } catch (e) {
    result = e;
  }
  expect(adapter.calls, expectCalls, reason: 'script $script');
  return result;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('502 from a restarting server is retried, then the picture arrives', () async {
    final r = await _run([502, 200], expectCalls: 2);
    expect(r, isNot(isA<GenerateError>()));
  });

  test('refused connection, then Cloudflare 521, then success', () async {
    final r = await _run(['refused', 521, 200], expectCalls: 3);
    expect(r, isNot(isA<GenerateError>()));
  });

  test('gives up after 2 retries with the busy message', () async {
    final r = await _run([502, 502, 502, 200], expectCalls: 3);
    expect(r, isA<GenerateError>());
    expect((r as GenerateError).key, 'generationError');
    expect(r.status, 502);
  });

  test('real answers are never retried', () async {
    for (final (status, key) in [
      (400, 'contentSafetyError'),
      (403, 'generationBlockedError'),
      (429, 'accountRateLimitError'),
      (500, 'generationError'),
      (503, 'generationError'),
      (504, 'generationError'),
      (524, 'generationError'),
    ]) {
      final r = await _run([status, 200], expectCalls: 1);
      expect((r as GenerateError).key, key, reason: 'HTTP $status');
    }
  });

  test('transient classification', () {
    final ro = RequestOptions(path: '/');
    DioException withStatus(int s) => DioException.badResponse(
        statusCode: s, requestOptions: ro, response: Response(requestOptions: ro, statusCode: s));
    expect(GenerateService.isTransientFailure(DioException.connectionError(requestOptions: ro, reason: 'x')), isTrue);
    for (final s in [502, 520, 521, 522, 523]) {
      expect(GenerateService.isTransientFailure(withStatus(s)), isTrue, reason: '$s');
    }
    for (final s in [400, 403, 429, 500, 503, 504, 524]) {
      expect(GenerateService.isTransientFailure(withStatus(s)), isFalse, reason: '$s');
    }
  });
}
