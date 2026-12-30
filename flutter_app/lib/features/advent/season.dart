// Seasonal theme of the home screen and the finish card, decided by the server
// (lib/season.js, GET /api/season?lang=) — web parity: public/js/season.js.
// "advent" shows the Advent calendar's entries, "winter" a card to the winter
// pictures. No answer (offline, older server) = neither, so a theme can start or
// end without an app release.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/di/providers.dart';
import '../../core/l10n/l10n_service.dart';
import '../daily/daily_picture.dart' show localIsoDate;
import 'advent_home_card.dart';

class WinterPromo {
  final String topic, emoji, name, title, line;
  const WinterPromo({required this.topic, required this.emoji, required this.name, required this.title, required this.line});
}

class SeasonInfo {
  final bool advent;
  final WinterPromo? winter;
  const SeasonInfo({this.advent = false, this.winter});

  factory SeasonInfo.fromJson(dynamic j) {
    if (j is! Map) return const SeasonInfo();
    final w = j['winter'];
    String s(String k) => w is Map && w[k] is String ? w[k] as String : '';
    return SeasonInfo(
      advent: j['theme'] == 'advent',
      winter: j['theme'] == 'winter' && s('topic').isNotEmpty && s('title').isNotEmpty
          ? WinterPromo(topic: s('topic'), emoji: s('emoji'), name: s('name'), title: s('title'), line: s('line'))
          : null,
    );
  }
}

/// Keyed by (lang, local date) so a new day or language asks again.
final seasonProvider = FutureProvider.family<SeasonInfo, (String, String)>((ref, args) async {
  final config = await ref.read(appConfigProvider.future);
  final base = config.apiBaseUrl.replaceFirst(RegExp(r'/$'), '');
  final dio = Dio(BaseOptions(
      baseUrl: base, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 10)));
  final resp = await dio.get('/api/season', queryParameters: {'lang': args.$1});
  return SeasonInfo.fromJson(resp.data is String ? jsonDecode(resp.data as String) : resp.data);
});

/// First card on home: Advent calendar or winter pictures, with [gap] below;
/// takes no space without a theme.
class SeasonHomeCard extends ConsumerWidget {
  final L10n l10n;
  final double gap;
  const SeasonHomeCard({super.key, required this.l10n, required this.gap});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(seasonProvider((l10n.locale, localIsoDate(DateTime.now())))).value;
    final Widget? card = s == null
        ? null
        : s.advent
            ? AdventHomeCard(l10n: l10n)
            : s.winter != null
                ? WinterHomeCard(s.winter!)
                : null;
    if (card == null) return const SizedBox.shrink();
    return Padding(padding: EdgeInsets.only(bottom: gap), child: card);
  }
}

class WinterHomeCard extends StatelessWidget {
  final WinterPromo promo;
  const WinterHomeCard(this.promo, {super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '${promo.title} · ${promo.line}',
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const ValueKey('winter-home-card'),
          borderRadius: BorderRadius.circular(18),
          onTap: () {
            HapticFeedback.lightImpact();
            context.pushNamed('exploreTopic', pathParameters: {'topic': promo.topic}, extra: (promo.emoji, promo.name));
          },
          child: Ink(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [Color(0xFFE3F2FD), Color(0xFFF3F9FF)]),
              border: Border.all(color: const Color(0xFF1565C0), width: 2),
              borderRadius: BorderRadius.circular(18),
              boxShadow: const [BoxShadow(color: Color(0x2E1565C0), blurRadius: 14, offset: Offset(0, 4))],
            ),
            child: Row(
              children: [
                Text(promo.emoji, style: const TextStyle(fontSize: 30)),
                const SizedBox(width: 12),
                Expanded(
                  child: ExcludeSemantics(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(promo.title,
                            style: GoogleFonts.nunito(
                                fontSize: 12, fontWeight: FontWeight.w700, color: const Color(0xFF1565C0))),
                        Text(promo.line,
                            style: GoogleFonts.fredoka(
                                fontSize: 17, fontWeight: FontWeight.w700, color: const Color(0xFF0D2F57))),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                const Icon(Icons.arrow_forward_rounded, color: Color(0xFF1565C0)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
