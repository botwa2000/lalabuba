// R1 Advent calendar (2026-12-04): which door is today, locked doors explain
// themselves, an open door goes to the canvas with the library picture (no
// generation), door 24 opens in place with a bonus picture.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lalabuba/features/advent/advent_screen.dart';
import 'package:lalabuba/features/canvas/canvas_screen.dart';

AdventData _data() => AdventData([
      for (var d = 1; d <= 24; d++)
        AdventDoor(d, 'https://lalabuba.test/img/g/door-$d.png', 'subject $d', 'Label $d'),
    ], const AdventDoor(24, 'https://lalabuba.test/img/g/bonus.png', 'bonus', 'Bonus', bonus: true));

Future<List<CanvasScreenArgs>> _pump(WidgetTester tester, DateTime now) async {
  final opened = <CanvasScreenArgs>[];
  await tester.pumpWidget(ProviderScope(
    overrides: [adventDoorsProvider.overrideWith((ref, lang) async => _data())],
    child: MaterialApp.router(
      routerConfig: GoRouter(routes: [
        GoRoute(path: '/', builder: (_, __) => AdventScreen(now: now)),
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
  for (var i = 0; i < 10; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 50));
  }
  return opened;
}

Future<void> _tapDoor(WidgetTester tester, String key) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  await tester.tap(find.byKey(ValueKey(key)));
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

  test('today\'s door from the local date', () {
    expect(adventDay(DateTime(2026, 11, 30)), 0);
    expect(adventDay(DateTime(2026, 12, 1)), 1);
    expect(adventDay(DateTime(2026, 12, 4)), 4);
    expect(adventDay(DateTime(2026, 12, 28)), 24);
    expect(adventDay(DateTime(2027, 1, 6)), 24);
    expect(adventDay(DateTime(2027, 1, 7)), 0);
  });

  testWidgets('locked door explains itself; today\'s door opens the library picture', (tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final opened = await _pump(tester, DateTime(2026, 12, 4, 9));
    expect(find.byKey(const ValueKey('advent-door-24')), findsOneWidget);
    expect(find.byKey(const ValueKey('advent-bonus')), findsNothing);

    await _tapDoor(tester, 'advent-door-7');
    expect(opened, isEmpty);
    expect(find.textContaining('7'), findsWidgets);
    final note = tester.widget<Text>(find.byKey(const ValueKey('advent-note')));
    expect(note.data, isNotEmpty, reason: 'locked note shown');

    await _tapDoor(tester, 'advent-door-4');
    expect(opened, hasLength(1));
    expect(opened.single.preloadedUrl, 'https://lalabuba.test/img/g/door-4.png');
    expect(opened.single.source, 'advent');
    expect(store['advent_v1'], contains('"opened":[4]'));
  });

  testWidgets('door 24 opens in place with a bonus picture', (tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final opened = await _pump(tester, DateTime(2026, 12, 24, 9));
    await _tapDoor(tester, 'advent-door-24');
    expect(opened, isEmpty, reason: 'the surprise first, no canvas yet');
    expect(find.byKey(const ValueKey('advent-bonus')), findsOneWidget);
    await _tapDoor(tester, 'advent-bonus');
    expect(opened.single.preloadedUrl, 'https://lalabuba.test/img/g/bonus.png');
  });
}
