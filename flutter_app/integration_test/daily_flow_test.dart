// Growth plan R2 (app 1.0.31) on a real device against PROD (read-only: the
// daily picture is a library picture, nothing is generated): the home card shows
// today's picture + "Tomorrow: …", one real tap opens it on the canvas, and the
// finish card repeats the teaser and offers a challenge link (img= + l=). Same harness as finish_flow_test.dart:
// `FLOW_SHOT <name>` markers for the screenshot runner, `FLOW_CHECK` lines.
// ignore_for_file: deprecated_member_use — the app itself uses ShowCaseWidget (5.x).
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/advent/season.dart' show seasonProvider;
import 'package:lalabuba/features/canvas/canvas_controller.dart';
import 'package:lalabuba/features/canvas/canvas_models.dart';
import 'package:lalabuba/features/canvas/canvas_screen.dart';
import 'package:lalabuba/features/daily/daily_picture.dart' show localIsoDate;
import 'package:lalabuba/main.dart' as app;
import 'package:showcaseview/showcaseview.dart';


void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('daily picture: home card + teaser, tap → canvas, finish card teaser',
      (tester) async {
    final testOnError = FlutterError.onError;
    final failures = <String>[];
    void restoreAndFail(String why) {
      FlutterError.onError = testOnError;
      fail(why);
    }

    Future<void> idle(Duration d) async {
      final end = DateTime.now().add(d);
      while (DateTime.now().isBefore(end)) {
        await tester.pump(const Duration(milliseconds: 100));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
    }

    Future<void> waitFor(bool Function() ok, String what, {int seconds = 90}) async {
      final end = DateTime.now().add(Duration(seconds: seconds));
      while (!ok()) {
        if (DateTime.now().isAfter(end)) restoreAndFail('timed out waiting for $what; failed checks: $failures');
        await tester.pump(const Duration(milliseconds: 200));
        await Future<void>.delayed(const Duration(milliseconds: 200));
      }
    }

    bool tutorialRunning() => find.byType(Showcase).evaluate().any((e) {
          try {
            return ShowCaseWidget.of(e).isShowcaseRunning;
          } catch (_) {
            return false;
          }
        });

    Future<void> skipTutorial() async {
      for (var i = 0; i < 12 && tutorialRunning(); i++) {
        final running = find.byType(Showcase).evaluate().firstWhere((e) {
          try {
            return ShowCaseWidget.of(e).isShowcaseRunning;
          } catch (_) {
            return false;
          }
        });
        ShowCaseWidget.of(running).next();
        await idle(const Duration(milliseconds: 700));
      }
    }

    Future<void> shot(String name, {bool settle = true}) async {
      if (settle) await idle(const Duration(milliseconds: 600));
      // ignore: avoid_print
      print('FLOW_SHOT $name');
      await idle(Duration(seconds: settle ? 5 : 2));
    }

    void check(String name, Object? value, Object? expected) {
      // ignore: avoid_print
      print('FLOW_CHECK $name=$value');
      if (value != expected) failures.add('$name=$value (expected $expected)');
    }

    ProviderContainer container() =>
        ProviderScope.containerOf(tester.element(find.byType(CanvasScreen)));
    CanvasState canvas() => container().read(canvasProvider);
    double ratio() {
      final c = canvas();
      return c.regionColorMap.isEmpty ? 0 : c.colouredTargetCount / c.regionColorMap.length;
    }

    /// Colour missing areas in their own colour (as a child would) until [upTo].
    Future<void> colourUpTo(double upTo) async {
      final ctrl = container().read(canvasProvider.notifier);
      for (final id in [...canvas().missingTargets]) {
        if (ratio() >= upTo) break;
        ctrl.setActiveColor(canvas().regionColorMap[id]!);
        await ctrl.fillRegion(id);
        await tester.pump(const Duration(milliseconds: 60));
      }
      await idle(const Duration(milliseconds: 400));
    }

    app.main();
    await waitFor(() => find.byType(TextField).evaluate().isNotEmpty, 'home');
    await idle(const Duration(seconds: 2));
    await skipTutorial();

    // ── 1. Home: today's picture card + tomorrow's teaser ────────────────────
    final card = find.byKey(const ValueKey('daily-pic-card'));
    await waitFor(() => card.evaluate().isNotEmpty, 'daily picture card', seconds: 45);
    await tester.ensureVisible(card);
    await idle(const Duration(seconds: 1));
    final teaser = find.byKey(const ValueKey('daily-pic-tomorrow'));
    check('home_card', card.evaluate().length, 1);
    check('home_teaser', teaser.evaluate().length, 1);
    if (teaser.evaluate().isNotEmpty) {
      // ignore: avoid_print
      print('FLOW_CHECK home_teaser_text=${tester.widget<Text>(teaser).data}');
    }
    await shot('01-home-card');

    // ── 2. One real tap → the picture on the canvas, no generation ──────────
    await tester.tap(card);
    await waitFor(() {
      if (find.byType(CanvasScreen).evaluate().isEmpty) return false;
      final c = canvas();
      return c.isReady && c.regionColorMap.isNotEmpty;
    }, 'picture', seconds: 90);
    await idle(const Duration(seconds: 2));
    await skipTutorial();
    // ignore: avoid_print
    print('FLOW_CHECK areas=${canvas().regionColorMap.length}');
    await shot('02-canvas');

    // ── 3. Finish it → finish card with the teaser ───────────────────────────
    await colourUpTo(0.78);
    final btn = find.byKey(const ValueKey('autofill-btn'));
    await waitFor(() => btn.evaluate().isNotEmpty, 'Fill the rest', seconds: 20);
    await tester.tap(btn);
    await waitFor(() => canvas().isComplete, 'picture complete', seconds: 30);
    await waitFor(() => find.byKey(const ValueKey('celebration-challenge')).evaluate().isNotEmpty ||
        find.byKey(const ValueKey('celebration-tomorrow')).evaluate().isNotEmpty, 'celebration', seconds: 20);
    final celebTeaser = find.byKey(const ValueKey('celebration-tomorrow'));
    check('finish_teaser', celebTeaser.evaluate().length, 1);
    if (celebTeaser.evaluate().isNotEmpty) {
      // ignore: avoid_print
      print('FLOW_CHECK finish_teaser_text=${tester.widget<Text>(celebTeaser).data}');
    }
    await shot('03-finish-card');

    // ── 3b. "Keep coloring" must be reachable (by a finger drag if the card is
    //       taller than the screen) and must work. The Advent button, which made
    //       the card taller, shows only while the server's theme is Advent ───────
    final l10n = ProviderScope.containerOf(tester.element(find.byType(CanvasScreen))).read(l10nProvider);
    final keep = find.widgetWithText(TextButton, l10n.t('celebKeep'));
    final cardScroll = find.ancestor(of: keep, matching: find.byType(SingleChildScrollView)).first;
    // Fully inside the card's visible part, above the home indicator, and tappable.
    bool keepReachable() {
      final k = tester.getRect(keep), box = tester.getRect(cardScroll);
      final view = tester.view.physicalSize.height / tester.view.devicePixelRatio;
      final safe = view - tester.view.padding.bottom / tester.view.devicePixelRatio;
      return keep.hitTestable().evaluate().isNotEmpty &&
          k.top >= box.top - 0.5 && k.bottom <= box.bottom + 0.5 && k.bottom <= safe + 0.5;
    }
    final season = await ProviderScope.containerOf(tester.element(find.byType(CanvasScreen)))
        .read(seasonProvider((l10n.locale, localIsoDate(DateTime.now()))).future);
    check('advent_button_shown', find.byKey(const ValueKey('celebration-advent')).evaluate().length, season.advent ? 1 : 0);
    // ignore: avoid_print
    print('FLOW_CHECK screen=${tester.view.physicalSize / tester.view.devicePixelRatio}');
    // ignore: avoid_print
    print('FLOW_CHECK keep_visible_before_scroll=${keepReachable()}');
    // A finger drag through the gesture system, as often as a person might need.
    for (var i = 0; i < 4 && !keepReachable(); i++) {
      await tester.timedDragFrom(tester.getCenter(cardScroll), const Offset(0, -260), const Duration(milliseconds: 500));
      await idle(const Duration(seconds: 1));
      // ignore: avoid_print
      print('FLOW_CHECK drags=${i + 1}');
    }
    check('card_still_open', keep.evaluate().length, 1);
    check('keep_reachable', keepReachable(), true);
    await shot('03b-keep-coloring');

    // The card opens once per picture, so a run leaves it one way only:
    // --dart-define=FINISH_EXIT=keep taps "Keep coloring" instead of Challenge.
    if (const String.fromEnvironment('FINISH_EXIT') == 'keep') {
      await tester.tap(keep);
      await idle(const Duration(seconds: 1));
      check('keep_tap_closes_card', keep.evaluate().length, 0);
      check('still_on_canvas', find.byType(CanvasScreen).evaluate().length, 1);
      await shot('04-after-keep');
      FlutterError.onError = testOnError;
      expect(failures, isEmpty);
      return;
    }

    // ── 4. Challenge from the finish card: a library picture has no seed, the
    //       link carries img= + l= + seed=0 (1.0.32, same as the web) ─────────
    final challenge = find.byKey(const ValueKey('celebration-challenge'));
    check('finish_challenge_btn', challenge.evaluate().length, 1);
    if (challenge.evaluate().isNotEmpty) {
      await tester.tap(challenge);
      await idle(const Duration(seconds: 2));
      final qrBox = find.byWidgetPredicate((w) =>
          w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('challenge-qr|'));
      final link = qrBox.evaluate().isEmpty
          ? ''
          : (tester.widget(qrBox).key as ValueKey<String>).value.substring('challenge-qr|'.length);
      // ignore: avoid_print
      print('FLOW_CHECK challenge_link=$link');
      final u = Uri.tryParse(link);
      check('link_img_library', (u?.queryParameters['img'] ?? '').startsWith('/img/g/'), true);
      check('link_seed_zero', u?.queryParameters['seed'], '0');
      check('link_has_lang', (u?.queryParameters['l'] ?? '').isNotEmpty, true);
      check('link_no_exp', u?.queryParameters.containsKey('exp'), false);
      await shot('04-challenge');
    }

    FlutterError.onError = testOnError;
    expect(failures, isEmpty);
  });
}
