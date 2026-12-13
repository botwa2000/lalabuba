// R5 daily reminder: when it fires, and the grown-up's sheet.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/settings/reminder_sheet.dart';
import 'package:lalabuba/shared/services/reminder_service.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

const _l10n = L10n('en', {
  'reminderTitle': 'Daily picture reminder',
  'reminderSheetBody': 'A gentle notification at the time you choose.',
  'reminderTurnOn': 'Turn on',
  'reminderTurnOff': 'Turn off',
  'reminderSave': 'Save',
});

void main() {
  // Before any group body runs: groups look up zones while being declared.
  tzdata.initializeTimeZones();
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('nextAt', () {
    final berlin = tz.getLocation('Europe/Berlin');
    test('later today when the hour is still ahead', () {
      final at = ReminderService.nextAt(tz.TZDateTime(berlin, 2026, 12, 13, 9, 30), 17);
      expect(at, tz.TZDateTime(berlin, 2026, 12, 13, 17));
    });
    test('tomorrow when the hour has passed, or is now', () {
      expect(ReminderService.nextAt(tz.TZDateTime(berlin, 2026, 12, 13, 18), 17), tz.TZDateTime(berlin, 2026, 12, 14, 17));
      expect(ReminderService.nextAt(tz.TZDateTime(berlin, 2026, 12, 13, 17), 17), tz.TZDateTime(berlin, 2026, 12, 14, 17));
    });
    test('keeps the local hour across a DST change', () {
      // 2027-03-28: clocks go forward in Berlin.
      final at = ReminderService.nextAt(tz.TZDateTime(berlin, 2027, 3, 27, 20), 17);
      expect(at.hour, 17);
      expect(at.day, 28);
    });
    test('hours on offer are daytime only and include the default', () {
      expect(ReminderService.hours.every((h) => h >= 7 && h <= 20), isTrue);
      expect(ReminderService.hours, contains(ReminderService.defaultHour));
    });
  });

  testWidgets('off: offers every hour, picks one, no "turn off"', (tester) async {
    int? result;
    await tester.pumpWidget(MaterialApp(
      home: Builder(builder: (ctx) => Scaffold(
        body: ElevatedButton(
          onPressed: () async {
            result = await showModalBottomSheet<int>(
              context: ctx,
              builder: (_) => ReminderSheet(l10n: _l10n, isOn: false, initialHour: 17, label: (h) => '$h:00'),
            );
          },
          child: const Text('open'),
        ),
      )),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    for (final h in ReminderService.hours) {
      expect(find.byKey(Key('reminderHour$h')), findsOneWidget);
    }
    expect(find.byKey(const Key('reminderOff')), findsNothing);
    expect(find.text('Turn on'), findsOneWidget);
    await tester.tap(find.byKey(const Key('reminderHour8')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('reminderOn')));
    await tester.pumpAndSettle();
    expect(result, 8);
  });

  testWidgets('on: "Save" and "Turn off" (pops -1)', (tester) async {
    int? result;
    await tester.pumpWidget(MaterialApp(
      home: Builder(builder: (ctx) => Scaffold(
        body: ElevatedButton(
          onPressed: () async {
            result = await showModalBottomSheet<int>(
              context: ctx,
              builder: (_) => ReminderSheet(l10n: _l10n, isOn: true, initialHour: 18, label: (h) => '$h:00'),
            );
          },
          child: const Text('open'),
        ),
      )),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('Save'), findsOneWidget);
    final chip = tester.widget<ChoiceChip>(find.byKey(const Key('reminderHour18')));
    expect(chip.selected, isTrue);
    await tester.tap(find.byKey(const Key('reminderOff')));
    await tester.pumpAndSettle();
    expect(result, -1);
  });
}
