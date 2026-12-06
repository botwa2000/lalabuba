// Interactive Advent calendar (growth plan R1, 2026-12-04) — parity with the web
// (public/js/advent.js). 24 doors, each a reviewed library picture from
// GET /api/advent?lang=. Doors up to today (device's local date) open the picture
// on the canvas without generating; later doors stay shut. Opened doors are kept
// on the device (that is the calendar itself). Shown 1 Dec – 6 Jan.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/di/providers.dart';
import '../../shared/services/analytics_service.dart';
import '../../shared/services/storage_service.dart';
import '../canvas/canvas_screen.dart';

/// Which Advent door is today's: 0 outside the season, 1–24 in December,
/// 24 from Christmas until 6 January.
int adventDay(DateTime d) {
  if (d.month == 12) return d.day > 24 ? 24 : d.day;
  if (d.month == 1 && d.day <= 6) return 24;
  return 0;
}

int _seasonYear(DateTime d) => d.month == 1 ? d.year - 1 : d.year;
String _iso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

class AdventDoor {
  final int day;
  final String url, subject, label;
  final bool bonus;
  const AdventDoor(this.day, this.url, this.subject, this.label, {this.bonus = false});
}

class AdventData {
  final List<AdventDoor> doors;
  final AdventDoor? bonus;
  const AdventData(this.doors, this.bonus);
}

/// Doors in the given language, absolute URLs.
final adventDoorsProvider = FutureProvider.family<AdventData, String>((ref, lang) async {
  final config = await ref.read(appConfigProvider.future);
  final base = config.apiBaseUrl.replaceFirst(RegExp(r'/$'), '');
  final dio = Dio(BaseOptions(
      baseUrl: base, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 10)));
  final resp = await dio.get('/api/advent', queryParameters: {'lang': lang});
  final data = resp.data is String ? jsonDecode(resp.data as String) : resp.data;
  AdventDoor? parse(dynamic j, {bool bonus = false}) {
    if (j is! Map) return null;
    final url = j['url'] as String? ?? '';
    if (!url.startsWith('/img/g/')) return null;
    return AdventDoor((j['day'] as num?)?.toInt() ?? 24, '$base$url', j['subject'] as String? ?? '',
        j['label'] as String? ?? '', bonus: bonus);
  }
  final doors = [for (final j in (data['doors'] as List? ?? const [])) parse(j)].whereType<AdventDoor>().toList();
  return AdventData(doors, parse(data['bonus'], bonus: true));
});

/// Opened doors on this device.
class AdventStore {
  static const key = 'advent_v1';

  /// Bumped after every recorded door, so the home card (AdventHomeCard)
  /// re-reads whether today's door is open — also when it was opened through
  /// today's-picture card.
  static final ValueNotifier<int> changes = ValueNotifier<int>(0);
  final Set<int> opened;
  final String? last;
  final int? year;
  const AdventStore(this.opened, this.last, this.year);

  static Future<AdventStore> load(DateTime now) async {
    try {
      final raw = await StorageService.read(key);
      if (raw != null) {
        final j = jsonDecode(raw) as Map<String, dynamic>;
        final year = (j['year'] as num?)?.toInt();
        if (year == _seasonYear(now)) {
          return AdventStore({for (final n in (j['opened'] as List? ?? const [])) (n as num).toInt()},
              j['last'] as String?, year);
        }
      }
    } catch (_) {}
    return AdventStore(<int>{}, null, _seasonYear(now));
  }

  /// Remember [day]; returns whether a door was opened on an earlier day.
  Future<bool> record(int day, DateTime now) async {
    final today = _iso(now);
    final again = last != null && last!.compareTo(today) < 0;
    final next = {...opened, day};
    await StorageService.write(key, jsonEncode({'opened': next.toList()..sort(), 'last': today, 'year': _seasonYear(now)}));
    changes.value++;
    return again;
  }
}

class AdventScreen extends ConsumerStatefulWidget {
  /// For tests: the "today" to use.
  final DateTime? now;

  /// Where the calendar was opened from (home | finish), sent as advent_door's
  /// `source` so each placement's door opens can be compared (same as the web).
  final String? from;
  const AdventScreen({super.key, this.now, this.from});

  @override
  ConsumerState<AdventScreen> createState() => _AdventScreenState();
}

class _AdventScreenState extends ConsumerState<AdventScreen> {
  AdventStore? _store;
  String _note = '';

  DateTime get _now => widget.now ?? DateTime.now();

  @override
  void initState() {
    super.initState();
    AdventStore.load(_now).then((s) {
      if (mounted) setState(() => _store = s);
    });
  }

  Future<void> _tap(AdventDoor door, int today, AdventData data) async {
    final l10n = ref.read(l10nProvider);
    if (door.day > today) {
      HapticFeedback.selectionClick();
      setState(() => _note = l10n.t('adventLocked', {'n': '${door.day}'}));
      return;
    }
    HapticFeedback.lightImpact();
    if (!door.bonus) {
      final store = _store ?? await AdventStore.load(_now);
      final wasOpened = store.opened.contains(door.day);
      final again = await store.record(door.day, _now);
      AnalyticsService.track('advent_door_opened', {
        'day': door.day,
        'again': again,
        if (widget.from != null) 'source': widget.from!,
      });
      final reloaded = await AdventStore.load(_now);
      if (!mounted) return;
      setState(() => _store = reloaded);
      // Door 24's surprise: it opens here first, with a bonus picture beside it.
      if (door.day == 24 && !wasOpened) {
        setState(() => _note = l10n.t('adventDoor24'));
        return;
      }
    }
    if (!mounted) return;
    context.pushNamed('canvas',
        extra: CanvasScreenArgs(
          subject: door.subject,
          displayLabel: door.label,
          source: 'advent',
          preloadedUrl: door.url,
          preloadedDifficulty: 'easy',
        ));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = ref.watch(l10nProvider);
    final lang = l10n.locale;
    final cs = Theme.of(context).colorScheme;
    final today = adventDay(_now);
    final async = ref.watch(adventDoorsProvider(lang));
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.t('adventTitle'), style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
      ),
      body: SafeArea(
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(l10n.t('exploreLoadError'), textAlign: TextAlign.center),
                const SizedBox(height: 12),
                ElevatedButton(
                    onPressed: () => ref.invalidate(adventDoorsProvider(lang)), child: Text(l10n.t('tryAgain'))),
              ]),
            ),
          ),
          data: (data) {
            final opened = _store?.opened ?? const <int>{};
            final doors = [
              ...data.doors,
              if (today >= 24 && opened.contains(24) && data.bonus != null) data.bonus!,
            ];
            return LayoutBuilder(builder: (context, c) {
              final cols = c.maxWidth >= 900 ? 8 : c.maxWidth >= 560 ? 6 : 4;
              return ListView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                children: [
                  Text(l10n.t('adventSub'),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.nunito(fontSize: 15, fontWeight: FontWeight.w600, color: cs.onSurfaceVariant)),
                  const SizedBox(height: 14),
                  GridView.count(
                    crossAxisCount: cols,
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    children: [for (final d in doors) _door(d, today, opened, data, cs)],
                  ),
                  const SizedBox(height: 12),
                  Text(_note,
                      key: const ValueKey('advent-note'),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.nunito(fontSize: 15, fontWeight: FontWeight.w700, color: cs.onSurface)),
                ],
              );
            });
          },
        ),
      ),
    );
  }

  Widget _door(AdventDoor d, int today, Set<int> opened, AdventData data, ColorScheme cs) {
    final open = d.day <= today;
    final shown = open && (d.bonus || opened.contains(d.day));
    final isToday = !d.bonus && d.day == today && !opened.contains(d.day);
    final colors = d.day == 24
        ? const [Color(0xFFF9A825), Color(0xFFC17900)]
        : d.day.isEven
            ? const [Color(0xFF2E7D32), Color(0xFF1B5E20)]
            : const [Color(0xFFD32F2F), Color(0xFF8E1B1B)];
    return Semantics(
      button: true,
      label: open ? '${d.day} · ${d.label}' : '${d.day} 🔒',
      child: Opacity(
        opacity: open ? 1 : 0.5,
        child: Material(
          key: ValueKey(d.bonus ? 'advent-bonus' : 'advent-door-${d.day}'),
          color: Colors.transparent,
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () => _tap(d, today, data),
            child: Ink(
              decoration: BoxDecoration(
                color: shown ? Colors.white : null,
                gradient: shown ? null : LinearGradient(colors: colors, begin: Alignment.topLeft, end: Alignment.bottomRight),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                    color: isToday ? const Color(0xFFFFD54F) : shown ? const Color(0xFF26C281) : Colors.white24,
                    width: isToday ? 3 : 2),
              ),
              child: shown
                  ? Stack(fit: StackFit.expand, children: [
                      Padding(
                        padding: const EdgeInsets.all(4),
                        child: Image.network(d.url, fit: BoxFit.contain,
                            errorBuilder: (_, __, ___) => const Center(child: Text('🎨'))),
                      ),
                      Positioned(
                        top: 3,
                        left: 3,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          decoration: BoxDecoration(color: const Color(0xFFFF4757), borderRadius: BorderRadius.circular(8)),
                          child: Text(d.bonus ? '🎁' : '${d.day}',
                              style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w800)),
                        ),
                      ),
                    ])
                  : Center(
                      child: Text(d.day == 24 ? '24 ⭐' : '${d.day}',
                          style: GoogleFonts.fredoka(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w700)),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
