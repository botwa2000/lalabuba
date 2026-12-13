// G7 (2026-12-03): drawing paused (429 rate_limited) is not a dead end — the
// canvas shows the minutes to wait and three ready-made pictures; a tap opens
// one WITHOUT another generation, and there is no retry button.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lalabuba/core/config/app_config.dart';
import 'package:lalabuba/core/di/providers.dart';
import 'package:lalabuba/features/canvas/canvas_screen.dart';
import 'package:lalabuba/features/generate/generate_models.dart';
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
  apiBaseUrl: 'https://lalabuba.com/',
  generatePath: '/api/generate-image',
  timeoutSeconds: 30,
  subjectMaxLength: 80,
  undoStackDepth: 20,
  dailyFreeGenerations: 3,
);

/// Paused: every request answers rate_limited with three pictures.
class _PausedService extends GenerateService {
  final calls = <({String subject, String? source})>[];
  final String key;
  final int status;
  _PausedService({this.key = 'rateLimitedMsg', this.status = 429}) : super(_config);

  @override
  Future<GenerationResult> generate({
    required String subject,
    required String difficulty,
    required int colorCount,
    int? seed,
    String? source,
  }) async {
    calls.add((subject: subject, source: source));
    throw GenerateError.withPictures(key, status, retryAfterMin: key == 'rateLimitedMsg' ? 23 : null, pictures: const [
      ReadyPicture(url: 'https://lalabuba.com/img/g/cat-easy-1.png', label: 'Sleeping cat', subject: 'cat curled up sleeping', difficulty: 'easy'),
      ReadyPicture(url: 'https://lalabuba.com/img/g/cat-easy-2.png', label: 'Kitten with yarn', subject: 'kitten playing with yarn', difficulty: 'easy'),
      ReadyPicture(url: 'https://lalabuba.com/img/g/cat-easy-3.png', label: 'Cat and butterfly', subject: 'cat chasing a butterfly', difficulty: 'medium'),
    ]);
  }
}

void main() {
  setUp(() {
    final store = <String, String>{};
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'), (call) async {
      final args = (call.arguments as Map?) ?? const {};
      switch (call.method) {
        case 'write': store[args['key'] as String] = args['value'] as String; return null;
        case 'read': return store[args['key'] as String];
        case 'readAll': return store;
        case 'containsKey': return store.containsKey(args['key']);
        default: return null;
      }
    });
  });

  testWidgets('paused: minutes + 3 ready-made pictures, tap opens one without generating', (tester) async {
    final svc = _PausedService();
    await tester.pumpWidget(ProviderScope(
      overrides: [
        appConfigProvider.overrideWith((_) async => _config),
        generateServiceProvider.overrideWith((_) => svc),
      ],
      child: MaterialApp.router(
        routerConfig: GoRouter(routes: [
          GoRoute(
            path: '/',
            builder: (_, __) => const CanvasScreen(
              args: CanvasScreenArgs(subject: 'Huella de gato', displayLabel: 'Huella de gato', source: 'custom'),
            ),
          ),
        ]),
      ),
    ));
    final pics = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('ready-pic-'));
    for (var i = 0; i < 20 && pics.evaluate().isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(svc.calls, hasLength(1));
    expect(pics, findsNWidgets(3));
    expect(find.textContaining('23'), findsOneWidget, reason: 'minutes to wait in the message');
    expect(find.text('Sleeping cat'), findsOneWidget);
    expect(find.byType(ElevatedButton), findsNothing, reason: 'no retry while paused');

    await tester.tap(pics.first);
    await tester.pump(const Duration(milliseconds: 200));
    expect(svc.calls, hasLength(1), reason: 'a ready-made picture never triggers a generation');
    expect(pics, findsNothing, reason: 'the paused screen is gone');
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('drawing paused (safety check / picture service down): message + 3 ready-made pictures', (tester) async {
    final svc = _PausedService(key: 'pausedMsg', status: 503);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        appConfigProvider.overrideWith((_) async => _config),
        generateServiceProvider.overrideWith((_) => svc),
      ],
      child: MaterialApp.router(
        routerConfig: GoRouter(routes: [
          GoRoute(
            path: '/',
            builder: (_, __) => const CanvasScreen(
              args: CanvasScreenArgs(subject: 'Huella de gato', displayLabel: 'Huella de gato', source: 'custom'),
            ),
          ),
        ]),
      ),
    ));
    final pics = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('ready-pic-'));
    for (var i = 0; i < 20 && pics.evaluate().isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(svc.calls, hasLength(1));
    expect(pics, findsNWidgets(3));
    expect(find.textContaining('paused'), findsOneWidget, reason: 'the pausedMsg text, not the generic error');
    expect(find.byType(ElevatedButton), findsNothing);
    await tester.tap(pics.first);
    await tester.pump(const Duration(milliseconds: 200));
    expect(svc.calls, hasLength(1), reason: 'a ready-made picture never triggers a generation');
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pump(const Duration(seconds: 1));
  });
}
