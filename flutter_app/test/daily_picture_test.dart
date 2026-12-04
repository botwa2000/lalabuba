// R2 today's picture (2026-12-04): the home card shows today's picture + the
// "tomorrow" teaser; a tap opens the library picture on the canvas (no
// generation) and, in Advent, marks today's door opened.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lalabuba/features/canvas/canvas_screen.dart';
import 'package:lalabuba/features/daily/daily_picture.dart';

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  late Map<String, String> store;
  setUp(() {
    store = <String, String>{};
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

  test('local date key is the device day', () {
    expect(localIsoDate(DateTime(2026, 12, 4, 23, 59)), '2026-12-04');
    expect(localIsoDate(DateTime(2027, 1, 9)), '2027-01-09');
  });

  testWidgets('card shows today + teaser; tap opens the picture, marks the door', (tester) async {
    final opened = <CanvasScreenArgs>[];
    const data = DailyPictures(
      DailyPic('https://lalabuba.test/img/g/penguin.png', 'cute penguin', 'Penguin with a hat', 4),
      DailyPic('https://lalabuba.test/img/g/boot.png', 'boot', 'Nicholas boot', 5),
    );
    await tester.pumpWidget(ProviderScope(
      overrides: [dailyPictureProvider.overrideWith((ref, args) async => data)],
      child: MaterialApp.router(
        routerConfig: GoRouter(routes: [
          GoRoute(path: '/', builder: (_, __) => const Scaffold(body: Center(child: DailyPictureCard()))),
          GoRoute(
              path: '/canvas',
              name: 'canvas',
              builder: (_, s) {
                opened.add(s.extra as CanvasScreenArgs);
                return const Scaffold(body: Text('canvas'));
              }),
        ]),
      ),
    ));
    await _settle(tester);
    expect(find.text('Penguin with a hat'), findsOneWidget);
    final teaser = tester.widget<Text>(find.byKey(const ValueKey('daily-pic-tomorrow')));
    expect(teaser.data, contains('Nicholas boot'));
    expect(teaser.data, contains('5'));

    await tester.tap(find.byKey(const ValueKey('daily-pic-card')));
    await _settle(tester);
    expect(opened, hasLength(1));
    expect(opened.single.preloadedUrl, 'https://lalabuba.test/img/g/penguin.png');
    expect(opened.single.source, 'daily');
    expect(store['advent_v1'], contains('"opened":[4]'));
  });

  testWidgets('no picture (offline) → nothing on the home screen', (tester) async {
    await tester.pumpWidget(ProviderScope(
      overrides: [dailyPictureProvider.overrideWith((ref, args) async => throw Exception('offline'))],
      child: const MaterialApp(home: Scaffold(body: DailyPictureCard())),
    ));
    await _settle(tester);
    expect(find.byKey(const ValueKey('daily-pic-card')), findsNothing);
  });
}
