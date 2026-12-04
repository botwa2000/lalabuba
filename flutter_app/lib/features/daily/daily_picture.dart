// Today's picture + tomorrow's teaser (growth plan R2) — parity with the web
// (public/js/daily-pic.js). GET /api/daily-picture?lang=&date= with the device's
// local date. 1–24 Dec today's picture is that day's Advent door. Gentle by
// design: no countdown, no streak.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/di/providers.dart';
import '../../core/l10n/l10n_service.dart';
import '../../shared/services/analytics_service.dart';
import '../advent/advent_screen.dart';
import '../canvas/canvas_screen.dart';

class DailyPic {
  final String url, subject, label;
  final int? advent;
  const DailyPic(this.url, this.subject, this.label, this.advent);
}

class DailyPictures {
  final DailyPic? today, tomorrow;
  const DailyPictures(this.today, this.tomorrow);
}

String localIsoDate(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Keyed by (lang, local date) so a new day or language refetches.
final dailyPictureProvider = FutureProvider.family<DailyPictures, (String, String)>((ref, args) async {
  final (lang, date) = args;
  final config = await ref.read(appConfigProvider.future);
  final base = config.apiBaseUrl.replaceFirst(RegExp(r'/$'), '');
  final dio = Dio(BaseOptions(
      baseUrl: base, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 10)));
  final resp = await dio.get('/api/daily-picture', queryParameters: {'lang': lang, 'date': date});
  final data = resp.data is String ? jsonDecode(resp.data as String) : resp.data;
  DailyPic? parse(dynamic j) {
    if (j is! Map) return null;
    final url = j['url'] as String? ?? '';
    if (!url.startsWith('/img/g/')) return null;
    return DailyPic('$base$url', j['subject'] as String? ?? '', j['label'] as String? ?? '', (j['advent'] as num?)?.toInt());
  }
  return DailyPictures(parse(data['today']), parse(data['tomorrow']));
});

/// "Tomorrow: …" in the app language, or '' when unknown.
String tomorrowTeaser(L10n l10n, DailyPictures? d) {
  final tm = d?.tomorrow;
  if (tm == null || tm.label.isEmpty) return '';
  return tm.advent != null
      ? l10n.t('tomorrowTeaserAdvent', {'n': '${tm.advent}', 'label': tm.label})
      : l10n.t('tomorrowTeaser', {'label': tm.label});
}

/// Home card: today's picture (tap = colour it, no generation) + tomorrow's teaser.
class DailyPictureCard extends ConsumerWidget {
  const DailyPictureCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = ref.watch(l10nProvider);
    final cs = Theme.of(context).colorScheme;
    final async = ref.watch(dailyPictureProvider((l10n.locale, localIsoDate(DateTime.now()))));
    final d = async.value;
    final today = d?.today;
    if (today == null) return const SizedBox.shrink();
    final teaser = tomorrowTeaser(l10n, d);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Material(
          color: cs.surface,
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            key: const ValueKey('daily-pic-card'),
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              HapticFeedback.lightImpact();
              AnalyticsService.track('daily_picture_opened', today.advent != null ? {'day': today.advent!} : null);
              // In Advent today's picture is today's door: the calendar shows it opened.
              if (today.advent != null) {
                final store = await AdventStore.load(DateTime.now());
                await store.record(today.advent!, DateTime.now());
              }
              if (!context.mounted) return;
              context.pushNamed('canvas',
                  extra: CanvasScreenArgs(
                    subject: today.subject,
                    displayLabel: today.label,
                    source: 'daily',
                    preloadedUrl: today.url,
                    preloadedDifficulty: 'easy',
                  ));
            },
            child: Ink(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: cs.primary.withValues(alpha: 0.18), width: 2),
              ),
              child: Row(children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                  child: Image.network(today.url, fit: BoxFit.contain,
                      errorBuilder: (_, __, ___) => const Center(child: Text('🎨'))),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(l10n.t('dailyPicLabel'),
                        style: GoogleFonts.nunito(fontSize: 12, fontWeight: FontWeight.w600, color: cs.onSurfaceVariant)),
                    Text(today.label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.nunito(fontSize: 15, fontWeight: FontWeight.w800, color: cs.onSurface)),
                  ]),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(color: cs.primary, borderRadius: BorderRadius.circular(50)),
                  child: Text(l10n.t('dailyPicGo'),
                      style: GoogleFonts.nunito(fontSize: 13, fontWeight: FontWeight.w800, color: cs.onPrimary)),
                ),
              ]),
            ),
          ),
        ),
        if (teaser.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(teaser,
                key: const ValueKey('daily-pic-tomorrow'),
                textAlign: TextAlign.center,
                style: GoogleFonts.nunito(fontSize: 13, fontWeight: FontWeight.w600, color: cs.onSurfaceVariant)),
          ),
      ],
    );
  }
}
