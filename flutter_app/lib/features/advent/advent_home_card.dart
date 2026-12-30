// Advent calendar first on the home screen (December placement, 2026-12-06).
// Web parity: #advent-banner in public/index.html. Shown above
// the subject field: "Advent calendar · Open door 6!" with the day number, or
// "Door 6 is open ✓" once today's door was opened (here or via today's picture).
// Whether it shows at all is the server's choice (season.dart); before 1 December
// it says when door 1 opens.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/l10n/l10n_service.dart';
import 'advent_screen.dart';

class AdventHomeCard extends StatefulWidget {
  final L10n l10n;

  /// For tests: the "today" to use.
  final DateTime? now;
  const AdventHomeCard({super.key, required this.l10n, this.now});

  @override
  State<AdventHomeCard> createState() => _AdventHomeCardState();
}

class _AdventHomeCardState extends State<AdventHomeCard> {
  bool _opened = false;

  DateTime get _now => widget.now ?? DateTime.now();

  @override
  void initState() {
    super.initState();
    AdventStore.changes.addListener(_reload);
    _reload();
  }

  @override
  void dispose() {
    AdventStore.changes.removeListener(_reload);
    super.dispose();
  }

  Future<void> _reload() async {
    final day = adventDay(_now);
    if (day == 0) return;
    final store = await AdventStore.load(_now);
    if (mounted) setState(() => _opened = store.opened.contains(day));
  }

  @override
  Widget build(BuildContext context) {
    final day = adventDay(_now);
    final l10n = widget.l10n;
    final line = day == 0
        ? l10n.t('adventLocked', {'n': '1'})
        : l10n.t(_opened ? 'adventBannerDone' : 'adventBannerOpen', {'n': '$day'});
    return Semantics(
      button: true,
      label: '${l10n.t('adventPill')} · $line',
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const ValueKey('advent-home-card'),
          borderRadius: BorderRadius.circular(18),
          onTap: () {
            HapticFeedback.lightImpact();
            context.pushNamed('advent', queryParameters: {'from': 'home'});
          },
          child: Ink(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [Color(0xFFE8F5E9), Color(0xFFFFF8E1)]),
              border: Border.all(color: const Color(0xFF2E7D32), width: 2),
              borderRadius: BorderRadius.circular(18),
              boxShadow: const [BoxShadow(color: Color(0x2E2E7D32), blurRadius: 14, offset: Offset(0, 4))],
            ),
            child: Row(
              children: [
                const Text('🎄', style: TextStyle(fontSize: 30)),
                const SizedBox(width: 12),
                Expanded(
                  child: ExcludeSemantics(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          l10n.t('adventPill'),
                          style: GoogleFonts.nunito(
                              fontSize: 12, fontWeight: FontWeight.w700, color: const Color(0xFF2E7D32)),
                        ),
                        Text(
                          line,
                          style: GoogleFonts.fredoka(
                              fontSize: 17, fontWeight: FontWeight.w700, color: const Color(0xFF1B3D1F)),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Container(
                  constraints: const BoxConstraints(minWidth: 40),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: _opened ? const Color(0xFF2E7D32) : const Color(0xFFFF4757),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text('${day == 0 ? 1 : day}',
                      textAlign: TextAlign.center,
                      style: GoogleFonts.fredoka(
                          fontSize: 18, fontWeight: FontWeight.w700, color: Colors.white)),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
