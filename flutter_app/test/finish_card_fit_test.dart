// "Keep coloring" on the finish card at iPhone sizes (2026-12-30). While Advent is
// the server's theme an extra button makes the card taller; either way the link must
// be reachable inside the scrolling card.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:lalabuba/core/l10n/l10n_service.dart';
import 'package:lalabuba/features/canvas/completion_celebration.dart';
import 'package:lalabuba/features/progress/progress_service.dart';

const _l10n = L10n('en', {
  'celebTitle': 'Well done! 🎉',
  'celebMsg': 'You colored the whole picture!',
  'celebJournalSaved': '✨ Added to your Journal!',
  'celebMasterpiecesOne': '🎨 {count} masterpiece so far!',
  'celebMasterpieces': '🎨 {count} masterpieces',
  'celebStreakSuffix': '',
  'celebAgain': '🎲 Again',
  'celebNew': '✨ New',
  'celebShare': '🖼️ Share',
  'celebKeep': 'Keep coloring',
});

void main() {
  for (final sticker in [false, true]) {
    for (final (name, size) in [('iPhone SE', const Size(375, 667)), ('iPhone 17', const Size(402, 874))]) {
      for (final advent in [false, true]) {
        testWidgets(
            '$name, sticker ${sticker ? 'on' : 'off'}, Advent button ${advent ? 'on' : 'off'}: "Keep coloring" reachable',
            (tester) async {
          tester.view.physicalSize = size;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(MaterialApp(
              home: Builder(
                  builder: (ctx) => Scaffold(
                          body: TextButton(
                        onPressed: () => showCompletionCelebration(ctx,
                            l10n: _l10n,
                            progress: const Progress(),
                            newBadges: sticker ? [kBadges.first] : const [],
                            onAgain: () {},
                            onNew: () {},
                            onShare: () {},
                            onRate: (_) {},
                            onChallenge: () {},
                            challengeLabel: '🏆 Challenge!',
                            tomorrowText: 'Tomorrow: Snowman with carrot nose and a broom 🌙 See you then!',
                            adventLabel: advent ? "🎄 Open today's door" : null,
                            onAdvent: advent ? () {} : null),
                        child: const Text('go'),
                      )))));
          // The app's own fonts, not the test font: heights must be the real ones.
          await tester.runAsync(() async {
            GoogleFonts.config.allowRuntimeFetching = false;
            GoogleFonts.fredoka(fontWeight: FontWeight.w700);
            GoogleFonts.nunito();
            GoogleFonts.nunito(fontWeight: FontWeight.w700);
            await GoogleFonts.pendingFonts();
          });
          await tester.tap(find.text('go'));
          await tester.pumpAndSettle();
          expect(find.byKey(const ValueKey('celebration-advent')), advent ? findsOneWidget : findsNothing);
          final keep = find.text('Keep coloring');
          final scroll = find.ancestor(of: keep, matching: find.byType(SingleChildScrollView)).first;
          final below = tester.getRect(keep).bottom - tester.getRect(scroll).bottom;
          debugPrint('FIT $name sticker=$sticker advent=$advent: ${below.round()} px below the visible card');
          if (!advent && !sticker) expect(below, lessThan(0), reason: 'visible without scrolling');
          await tester.drag(scroll, const Offset(0, -600));
          await tester.pumpAndSettle();
          await tester.tap(keep);
          await tester.pumpAndSettle();
          expect(keep, findsNothing);
        });
      }
    }
  }
}
