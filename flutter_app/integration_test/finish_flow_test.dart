// Growth plan L12b (app 1.0.29) on a real device: the progress pill has a bar,
// a nudge appears at 25 / 50 %, "✨ Fill the rest" appears from 75 %, one real
// tap on it colours the rest (one undo step) and the celebration opens.
// Same harness as first_fill_flow_test.dart: `FLOW_SHOT <name>` markers for the
// screenshot runner (adb / simctl), `FLOW_CHECK <name>=<value>` lines.
// ignore_for_file: deprecated_member_use — the app itself uses ShowCaseWidget (5.x).
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/canvas/canvas_controller.dart';
import 'package:lalabuba/features/canvas/canvas_models.dart';
import 'package:lalabuba/features/canvas/canvas_screen.dart';
import 'package:lalabuba/main.dart' as app;
import 'package:showcaseview/showcaseview.dart';

const _subject = 'a happy cat';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('finishing: bar, nudges, Fill the rest at 75 %, one tap → complete + celebration',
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

    await tester.enterText(find.byType(TextField).first, _subject);
    await idle(const Duration(milliseconds: 500));
    FocusManager.instance.primaryFocus?.unfocus();
    await idle(const Duration(milliseconds: 500));
    final l10n = ProviderScope.containerOf(tester.element(find.byType(TextField).first)).read(l10nProvider);
    final drawWord = l10n.t('drawBtn').replaceAll('✨', '').trim();
    await tester.tap(find.textContaining(drawWord).last);
    await waitFor(() {
      if (find.byType(CanvasScreen).evaluate().isEmpty) return false;
      final c = canvas();
      return c.isReady && c.regionColorMap.isNotEmpty;
    }, 'picture', seconds: 150);
    await idle(const Duration(seconds: 2));
    await skipTutorial();
    // ignore: avoid_print
    print('FLOW_CHECK areas=${canvas().regionColorMap.length}');

    // ── 1. A quarter coloured: bar + first nudge ───────────────────────────
    await colourUpTo(0.30);
    check('bar_shown', find.byKey(const ValueKey('color-progress-bar')).evaluate().length, 1);
    check('nudge_shown_25', find.byKey(const ValueKey('color-nudge')).evaluate().length, 1);
    check('no_autofill_below_75', find.byKey(const ValueKey('autofill-btn')).evaluate().length, 0);
    await shot('01-nudge25', settle: false);

    // ── 2. Half: "Halfway!" nudge ───────────────────────────────────────────
    await idle(const Duration(seconds: 4)); // first nudge times out
    await colourUpTo(0.55);
    final nudge = find.byKey(const ValueKey('color-nudge'));
    check('nudge_shown_50', nudge.evaluate().length, 1);
    if (nudge.evaluate().isNotEmpty) {
      final text = tester.widgetList<Text>(find.descendant(of: nudge, matching: find.byType(Text))).map((t) => t.data).join();
      check('nudge_50_text', text, l10n.t('nudge50'));
    }
    await shot('02-nudge50', settle: false);

    // ── 3. 75 %: Fill the rest appears ──────────────────────────────────────
    await idle(const Duration(seconds: 4));
    await colourUpTo(0.78);
    final btn = find.byKey(const ValueKey('autofill-btn'));
    check('autofill_shown_75', btn.evaluate().length, 1);
    check('not_complete_yet', canvas().isComplete, false);
    await shot('03-fill-the-rest');
    if (btn.evaluate().isEmpty) restoreAndFail('no Fill the rest button; failed checks: $failures');

    // ── 4. One real tap: everything coloured, one undo step, celebration ────
    final undoBefore = canvas().undoStack.length;
    await tester.tap(btn);
    await tester.pump(const Duration(milliseconds: 300));
    await shot('04-filling', settle: false);
    await waitFor(() => canvas().isComplete, 'picture complete', seconds: 30);
    check('complete_after_autofill', canvas().isComplete, true);
    check('missing_after_autofill', canvas().missingTargets.length, 0);
    check('one_undo_step', canvas().undoStack.length, undoBefore + 1);
    check('undo_is_batch', canvas().undoStack.last.op, CanvasOp.fillBatch);
    await waitFor(() => find.byKey(const ValueKey('celebration-challenge')).evaluate().isNotEmpty,
        'celebration', seconds: 20);
    check('celebration_shown', true, true);
    check('autofill_gone', btn.evaluate().length, 0);
    await shot('05-celebration');

    // ── 5. Challenge from the celebration: Send + WhatsApp, direct preview link ──
    await tester.tap(find.byKey(const ValueKey('celebration-challenge')));
    await idle(const Duration(seconds: 2));
    check('challenge_send_btn', find.byKey(const ValueKey('challenge-send-btn')).evaluate().length, 1);
    check('challenge_whatsapp_btn', find.byKey(const ValueKey('challenge-whatsapp-btn')).evaluate().length, 1);
    final qrBox = find.byWidgetPredicate((w) =>
        w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('challenge-qr|'));
    final link = qrBox.evaluate().isEmpty
        ? ''
        : (tester.widget(qrBox).key as ValueKey<String>).value.substring('challenge-qr|'.length);
    // ignore: avoid_print
    print('FLOW_CHECK challenge_link=$link');
    final u = Uri.tryParse(link);
    check('link_is_direct', u != null && u.path == '/' && u.queryParameters['s'] == '1', true);
    check('link_has_picture', RegExp(r'^/img/(g|c)/').hasMatch(u?.queryParameters['img'] ?? ''), true);
    check('link_has_lang', (u?.queryParameters['l'] ?? '').isNotEmpty, true);
    await shot('06-challenge');

    FlutterError.onError = testOnError;
    expect(failures, isEmpty);
  });
}
