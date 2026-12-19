// Growth plan R5 (app 1.0.33) on a real device: Settings → "Daily reminder"
// section → parental gate → hour sheet → Turn on → the system notification
// permission request. Run twice by codemagic.yaml → ios-reminder-check:
//   1. fresh install: the iOS permission alert must appear (screenshot);
//   2. --dart-define=REMINDER_GRANTED=true after granting notifications to the
//      app: enable() returns true and the daily notification is scheduled
//      (id 5005, at the chosen hour).
// Same harness as daily_flow_test.dart: `FLOW_SHOT <name>` / `FLOW_CHECK` lines.
// ignore_for_file: deprecated_member_use — the app itself uses ShowCaseWidget (5.x).
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:lalabuba/core/router/app_router.dart';
import 'package:lalabuba/main.dart' as app;
import 'package:lalabuba/shared/services/reminder_service.dart';
import 'package:showcaseview/showcaseview.dart';

const _granted = bool.fromEnvironment('REMINDER_GRANTED');
const _hour = 18;

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('R5 reminder: settings section, gate, sheet, permission', (tester) async {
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

    Future<void> waitFor(bool Function() ok, String what, {int seconds = 60}) async {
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

    Future<void> shot(String name, {int seconds = 5}) async {
      await idle(const Duration(milliseconds: 600));
      // ignore: avoid_print
      print('FLOW_SHOT $name');
      await idle(Duration(seconds: seconds));
    }

    void check(String name, Object? value, Object? expected) {
      // ignore: avoid_print
      print('FLOW_CHECK $name=$value');
      if (value != expected) failures.add('$name=$value (expected $expected)');
    }

    app.main();
    await waitFor(() => find.byType(TextField).evaluate().isNotEmpty, 'home', seconds: 90);
    await idle(const Duration(seconds: 2));
    await skipTutorial();

    // ── 1. Settings → the reminder section ──────────────────────────────────
    appRouter.push(Routes.settings);
    final tile = find.byKey(const Key('reminderTile'));
    // Settings is a lazy ListView: on a shorter screen (iPhone simulator) the
    // tile is not built until the list is scrolled towards it.
    final list = find.byKey(const Key('settingsList'));
    await waitFor(() => list.evaluate().isNotEmpty, 'settings list');
    await idle(const Duration(milliseconds: 600));
    for (var i = 0; i < 30 && tile.evaluate().isEmpty; i++) {
      await tester.drag(list, const Offset(0, -300));
      await idle(const Duration(milliseconds: 300));
    }
    await waitFor(() => tile.evaluate().isNotEmpty, 'reminder tile', seconds: 10);
    await tester.ensureVisible(tile);
    await idle(const Duration(seconds: 1));
    check('reminder_tile', tile.evaluate().length, 1);
    await shot(_granted ? '11-settings' : '01-settings');

    // ── 2. Parental gate: solve the multiplication like a grown-up ───────────
    await tester.tap(tile);
    await waitFor(() => find.byType(AlertDialog).evaluate().isNotEmpty, 'parental gate');
    await idle(const Duration(milliseconds: 600));
    final prompt = find.descendant(of: find.byType(AlertDialog), matching: find.byType(Text)).evaluate()
        .map((e) => (e.widget as Text).data ?? '')
        .firstWhere((t) => RegExp(r'\d\D+\d').hasMatch(t), orElse: () => '');
    final nums = RegExp(r'\d+').allMatches(prompt).map((m) => int.parse(m.group(0)!)).toList();
    check('gate_has_question', nums.length >= 2, true);
    if (!_granted) await shot('02-gate');
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)),
        '${nums.length >= 2 ? nums[0] * nums[1] : 0}');
    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.byType(FilledButton)));

    // ── 3. Hour sheet → pick 18:00 → Turn on ────────────────────────────────
    final on = find.byKey(const Key('reminderOn'));
    await waitFor(() => on.evaluate().isNotEmpty, 'reminder sheet');
    await tester.tap(find.byKey(const Key('reminderHour$_hour')));
    await idle(const Duration(milliseconds: 500));
    if (!_granted) await shot('03-sheet');
    await tester.tap(on);

    if (!_granted) {
      // ── 4. iOS asks for notification permission (system alert) ─────────────
      // The alert is outside Flutter; the runner screenshots it. Leaving it
      // unanswered keeps enable() pending — nothing is scheduled in this run.
      await shot('04-permission-alert', seconds: 8);
      check('reminder_on_before_answer', await ReminderService.isOn(), false);
    } else {
      // ── 4b. Permission granted beforehand: on, saved and scheduled ─────────
      // No pause here: the snackbar closes itself after a few seconds.
      // ignore: avoid_print
      print('FLOW_SHOT 11b-after-turn-on');
      await waitFor(() => find.byType(SnackBar).evaluate().isNotEmpty, 'confirmation snackbar', seconds: 20);
      await shot('12-on');
      check('reminder_on', await ReminderService.isOn(), true);
      check('reminder_hour', await ReminderService.hour(), _hour);
      final pending = await FlutterLocalNotificationsPlugin().pendingNotificationRequests();
      final mine = pending.where((p) => p.id == 5005).toList();
      check('scheduled', mine.length, 1);
      if (mine.isNotEmpty) {
        // ignore: avoid_print
        print('FLOW_CHECK notif_title=${mine.first.title} body=${mine.first.body}');
      }
      final sub = find.textContaining(RegExp(r'18|6'));
      check('tile_shows_time', sub.evaluate().isNotEmpty, true);
    }

    FlutterError.onError = testOnError;
    expect(failures, isEmpty);
  });
}
