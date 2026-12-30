// 2026-12-30: the server decides which seasonal card home shows (GET /api/season):
// Advent calendar, winter pictures or none; no answer = none.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/advent/season.dart';

const _l10n = L10n('tr', {'adventPill': 'Advent Takvimi', 'adventBannerOpen': '{n}. kapı', 'adventBannerDone': '{n} açık', 'adventLocked': '{n} Aralık'});
const _winter = {
  'theme': 'winter',
  'winter': {'topic': 'winter', 'emoji': '❄️', 'name': 'Kış', 'title': 'Kış Boyama Sayfaları', 'line': 'Kızak, buz pateni ve kar taneleri: bir resim seç!', 'url': '/x/'},
};

Future<List<(String, Object?)>> _pump(WidgetTester tester, Object? json, {double width = 375, double scale = 1}) async {
  tester.view.physicalSize = Size(width, 667);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final opened = <(String, Object?)>[];
  await tester.pumpWidget(ProviderScope(
    overrides: [
      seasonProvider.overrideWith((ref, args) async => json == null ? throw Exception('offline') : SeasonInfo.fromJson(json)),
    ],
    child: MaterialApp.router(
      builder: (ctx, child) => MediaQuery(data: MediaQuery.of(ctx).copyWith(textScaler: TextScaler.linear(scale)), child: child!),
      routerConfig: GoRouter(routes: [
        GoRoute(path: '/', builder: (_, __) => const Scaffold(body: SingleChildScrollView(child: Column(children: [SeasonHomeCard(l10n: _l10n, gap: 12)])))),
        GoRoute(path: '/explore/:topic', name: 'exploreTopic', builder: (_, s) {
          opened.add((s.pathParameters['topic']!, s.extra));
          return const Scaffold(body: Text('topic'));
        }),
      ]),
    ),
  ));
  await tester.pump(const Duration(milliseconds: 50));
  await tester.pump(const Duration(milliseconds: 50));
  return opened;
}

final _adventCard = find.byKey(const ValueKey('advent-home-card'));
final _winterCard = find.byKey(const ValueKey('winter-home-card'));

void main() {
  testWidgets('winter: card with the server\'s texts opens the winter pictures', (tester) async {
    final opened = await _pump(tester, _winter);
    expect(_adventCard, findsNothing);
    expect(find.text('Kış Boyama Sayfaları'), findsOneWidget);
    await tester.tap(_winterCard);
    await tester.pumpAndSettle();
    expect(opened.single, ('winter', ('❄️', 'Kış')));
  });
  testWidgets('winter card fits a 320 px phone with double text size', (tester) async {
    await _pump(tester, _winter, width: 320, scale: 2);
    expect(_winterCard, findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('advent: calendar card, whatever the device date', (tester) async {
    await _pump(tester, {'theme': 'advent', 'winter': null});
    expect(_adventCard, findsOneWidget);
    expect(_winterCard, findsNothing);
  });
  testWidgets('no theme, no answer or a broken answer: no card and no gap', (tester) async {
    for (final json in [{'theme': null, 'winter': null}, null, 'junk', {'theme': 'winter', 'winter': {}}]) {
      await _pump(tester, json);
      expect(_adventCard, findsNothing);
      expect(_winterCard, findsNothing);
      expect(tester.getSize(find.byType(SeasonHomeCard)).height, 0);
      await tester.pumpWidget(const SizedBox());
    }
  });
}
