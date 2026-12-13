import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/l10n/l10n_service.dart';
import '../../shared/services/reminder_service.dart';

/// R5: the grown-up's reminder sheet (opened from Settings after the parental
/// gate). Pops the chosen hour, -1 to turn the reminder off, or null.
class ReminderSheet extends StatefulWidget {
  final L10n l10n;
  final bool isOn;
  final int initialHour;
  final String Function(int hour) label;
  const ReminderSheet({super.key, required this.l10n, required this.isOn, required this.initialHour, required this.label});

  @override
  State<ReminderSheet> createState() => _ReminderSheetState();
}

class _ReminderSheetState extends State<ReminderSheet> {
  late int _hour = ReminderService.hours.contains(widget.initialHour) ? widget.initialHour : ReminderService.defaultHour;

  @override
  Widget build(BuildContext context) {
    final l10n = widget.l10n;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l10n.t('reminderTitle'), style: GoogleFonts.fredoka(fontSize: 20, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Text(l10n.t('reminderSheetBody'), style: GoogleFonts.nunito(fontSize: 14)),
          const SizedBox(height: 16),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final h in ReminderService.hours)
                ChoiceChip(
                  key: Key('reminderHour$h'),
                  label: Text(widget.label(h)),
                  selected: h == _hour,
                  onSelected: (_) => setState(() => _hour = h),
                ),
            ],
          ),
          const SizedBox(height: 20),
          Row(
            children: [
              if (widget.isOn)
                TextButton(
                  key: const Key('reminderOff'),
                  onPressed: () => Navigator.pop(context, -1),
                  child: Text(l10n.t('reminderTurnOff')),
                ),
              const Spacer(),
              FilledButton(
                key: const Key('reminderOn'),
                onPressed: () => Navigator.pop(context, _hour),
                child: Text(l10n.t(widget.isOn ? 'reminderSave' : 'reminderTurnOn')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
