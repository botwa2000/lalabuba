// 2026-12-06: G4 rating offer on the finish card, December Advent placement
// (home card first, "Open today's door" on the finish card) and the
// suggestion-card pair rule (no handless animal × hand action, report #18).
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/advent/advent_home_card.dart';
import 'package:lalabuba/features/advent/advent_screen.dart';
import 'package:lalabuba/features/canvas/completion_celebration.dart';
import 'package:lalabuba/features/home/home_controller.dart';
import 'package:lalabuba/features/progress/progress_service.dart';
import 'package:lalabuba/shared/models/subject_model.dart';
import 'package:lalabuba/shared/services/review_prompt_service.dart';

class _MemStore implements ReviewStore {
  ReviewState s;
  _MemStore([this.s = const ReviewState()]);
  @override
  Future<ReviewState> load() async => s;
  @override
  Future<void> save(ReviewState v) async => s = v;
}

class _FakeReviewer implements StoreReviewer {
  int requests = 0;
  int listings = 0;
  @override
  Future<bool> isAvailable() async => true;
  @override
  Future<void> requestReview() async => requests++;
  @override
  Future<void> openStoreListing() async => listings++;
}

ReviewState _completed(int n, [String offered = '']) {
  var s = ReviewState(offeredVersion: offered);
  for (var i = 0; i < n; i++) {
    s = s.withCompletion();
  }
  return s;
}

const _strings = {
  'celebTitle': 'Well done! 🎉',
  'celebMsg': 'You colored the whole picture!',
  'celebJournalSaved': '✨ Added to your Journal!',
  'celebMasterpieces': '🎨 {count} masterpieces',
  'celebMasterpiecesOne': '🎨 {count} masterpiece so far!',
  'celebStreakSuffix': ' · 🔥 {streak}-day streak!',
  'celebAgain': '🎲 Again',
  'celebNew': '✨ New',
  'celebShare': '🖼️ Share',
  'celebKeep': 'Keep coloring',
  'adventPill': 'Advent calendar',
  'adventBannerOpen': 'Open door {n}!',
  'adventBannerDone': 'Door {n} is open ✓',
  'adventLocked': 'Door {n} opens on December {n}.',
  'adventFinishBtn': "🎄 Open today's door",
  'rateAppFinish': '⭐ For grown-ups: rate Lalabuba',
};
const _l10n = L10n('en', _strings);

void main() {
  group('G4 finish-card offer — policy', () {
    test('not before the 3rd finished picture', () {
      expect(ReviewPolicy.shouldOfferOnFinish(_completed(2), '1.0.32', sessionHadError: false), isFalse);
      expect(ReviewPolicy.shouldOfferOnFinish(_completed(3), '1.0.32', sessionHadError: false), isTrue);
    });
    test('once per version, again on the next version', () {
      expect(ReviewPolicy.shouldOfferOnFinish(_completed(7, '1.0.32'), '1.0.32', sessionHadError: false), isFalse);
      expect(ReviewPolicy.shouldOfferOnFinish(_completed(7, '1.0.32'), '1.0.33', sessionHadError: false), isTrue);
    });
    test('never in a session with an error or a refused subject', () {
      expect(ReviewPolicy.shouldOfferOnFinish(_completed(5), '1.0.32', sessionHadError: true), isFalse);
    });
  });

  group('G4 finish-card offer — service', () {
    test('3rd picture offers once, records the version; rating opens the store page, not the OS sheet', () async {
      final store = _MemStore();
      final reviewer = _FakeReviewer();
      final svc = ReviewPromptService(store: store, reviewer: reviewer, version: () async => '1.0.32');
      for (var i = 0; i < 2; i++) {
        await svc.recordCompletion();
        expect(await svc.offerOnFinish(), isFalse, reason: 'picture ${i + 1}');
      }
      await svc.recordCompletion();
      expect(await svc.offerOnFinish(), isTrue);
      expect(store.s.offeredVersion, '1.0.32');
      await svc.recordCompletion();
      expect(await svc.offerOnFinish(), isFalse, reason: 'same version');
      await svc.rateFromFinish();
      expect(reviewer.listings, 1);
      expect(reviewer.requests, 0);
    });
    test('an error this session suppresses the offer', () async {
      final svc = ReviewPromptService(store: _MemStore(_completed(4)), reviewer: _FakeReviewer(), version: () async => '1.0.32');
      svc.recordError();
      expect(await svc.offerOnFinish(), isFalse);
    });
    test('the offer does not change the gate-moment ask (separate counters)', () {
      final s = _completed(3).withOffer('1.0.32');
      expect(s.asks, 0);
      expect(ReviewPolicy.shouldAsk(s, 0, sessionHadError: false), isTrue);
    });
  });

  group('suggestion cards', () {
    test('handless animals never get a hand action (report #18 "owl baking cookies")', () {
      final j = jsonDecode(File('assets/data/subjects.json').readAsStringSync()) as Map<String, dynamic>;
      final subjects = (j['subjects'] as List).cast<Map<String, dynamic>>();
      final actions = (j['actions'] as List).cast<Map<String, dynamic>>();
      final pairs = [
        for (final s in subjects)
          for (final a in actions)
            if (cardPairOk(s, a)) '${s['en']} ${a['en']}'
      ];
      expect(pairs, isNot(contains('owl baking cookies')));
      expect(pairs, isNot(contains('shark playing guitar')));
      expect(pairs, contains('owl dancing'));
      expect(pairs, contains('bear baking cookies'));
      expect(pairs.length, 330); // 400 − 5 handless × 14 hand actions; same as the web
      // The "hands" flags must not break the real parsers (they once cast every
      // value to String, which emptied the whole card grid).
      for (final s in subjects) {
        expect(Subject.fromJson(s).translations.containsKey('hands'), isFalse);
      }
      for (final a in actions) {
        expect(SubjectAction.fromJson(a).translations.containsKey('hands'), isFalse);
      }
    });
  });

  group('Advent home card', () {
    late Map<String, String> storage;
    setUp(() {
      storage = <String, String>{};
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
          const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'), (call) async {
        final args = (call.arguments as Map?) ?? const {};
        switch (call.method) {
          case 'write': storage[args['key'] as String] = args['value'] as String; return null;
          case 'read': return storage[args['key'] as String];
          case 'readAll': return storage;
          case 'delete': storage.remove(args['key']); return null;
          case 'containsKey': return storage.containsKey(args['key']);
        }
        return null;
      });
    });

    Future<List<Uri>> pump(WidgetTester tester, DateTime now) async {
      final pushed = <Uri>[];
      await tester.pumpWidget(MaterialApp.router(
        routerConfig: GoRouter(routes: [
          GoRoute(path: '/', builder: (_, __) => Scaffold(body: AdventHomeCard(l10n: _l10n, now: now))),
          GoRoute(path: '/advent', name: 'advent', builder: (_, s) {
            pushed.add(s.uri);
            return const Scaffold(body: Text('calendar'));
          }),
        ]),
      ));
      for (var i = 0; i < 6; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 50));
      }
      return pushed;
    }

    testWidgets('6 Dec: "Open door 6!", tap opens the calendar from home', (tester) async {
      final pushed = await pump(tester, DateTime(2026, 12, 6, 9));
      expect(find.text('Open door 6!'), findsOneWidget);
      expect(find.text('Advent calendar'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('advent-home-card')));
      await tester.pumpAndSettle();
      expect(pushed.single.queryParameters['from'], 'home');
    });

    testWidgets('after today\'s door is recorded it says "Door 6 is open ✓"', (tester) async {
      final now = DateTime(2026, 12, 6, 9);
      await pump(tester, now);
      await tester.runAsync(() async => (await AdventStore.load(now)).record(6, now));
      for (var i = 0; i < 6; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(find.text('Door 6 is open ✓'), findsOneWidget);
    });

    testWidgets('first Advent Sunday (28 Nov): says when door 1 opens', (tester) async {
      await pump(tester, DateTime(2027, 11, 28, 9));
      expect(find.text('Door 1 opens on December 1.'), findsOneWidget);
      expect(find.text('1'), findsOneWidget);
    });
  });

  group('finish card', () {
    Future<void> show(WidgetTester tester, {String? advent, VoidCallback? onAdvent, VoidCallback? onRateApp}) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(MaterialApp(
        home: Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showCompletionCelebration(ctx,
                    l10n: _l10n,
                    progress: const Progress(),
                    newBadges: const [],
                    onAgain: () {},
                    onNew: () {},
                    onShare: () {},
                    adventLabel: advent,
                    onAdvent: onAdvent,
                    onRateApp: onRateApp),
                child: const Text('go'),
              ),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
    }

    testWidgets('"Open today\'s door" and the grown-ups\' rating link call back and close the card', (tester) async {
      var advent = 0, rate = 0;
      await show(tester, advent: "🎄 Open today's door", onAdvent: () => advent++, onRateApp: () => rate++);
      expect(find.text("🎄 Open today's door"), findsOneWidget);
      expect(find.text('⭐ For grown-ups: rate Lalabuba'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.ensureVisible(find.byKey(const ValueKey('celebration-advent')));
      await tester.tap(find.byKey(const ValueKey('celebration-advent')));
      await tester.pumpAndSettle();
      expect(advent, 1);
      expect(find.text('Well done! 🎉'), findsNothing);

      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('celebration-rate-app')));
      await tester.tap(find.byKey(const ValueKey('celebration-rate-app')));
      await tester.pumpAndSettle();
      expect(rate, 1);
    });

    testWidgets('both hidden when not offered', (tester) async {
      await show(tester);
      expect(find.byKey(const ValueKey('celebration-advent')), findsNothing);
      expect(find.byKey(const ValueKey('celebration-rate-app')), findsNothing);
    });
  });
}
