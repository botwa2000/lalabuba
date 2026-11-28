// Every app text exists in all 12 languages and none was left in English.
// (Until 1.0.29 the account/OTP screens were English in all 11 other languages.)
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

const _langs = ['de', 'ru', 'fr', 'es', 'pt', 'it', 'nl', 'pl', 'tr', 'zh', 'hi'];

/// Texts that really are the same as English in that language (placeholders,
/// loanwords, "OK"). Anything else identical to English is an untranslated text.
const _sameAsEnglish = <String, Set<String>>{
  'daysColoredPill': {'*'},
  'stickerCount': {'*'},
  'missionProgress': {'*'},
  'badgeFiveTitle': {'de', 'nl'},
  'paletteLabel': {'de', 'fr'},
  'settingsThemeSystem': {'de'},
  'settingsVersion': {'de', 'fr'},
  'profileName': {'de'},
  'ok': {'de', 'fr', 'es', 'pt', 'it', 'nl', 'pl'},
  'packNeonName': {'de', 'it', 'nl', 'pl', 'tr'},
  'colorsMax': {'de', 'fr', 'it', 'nl'},
  'galleryTabCommunity': {'de', 'it', 'nl'},
  'navJournal': {'fr'},
  'paletteNature': {'fr'},
  'numbersOn': {'fr'},
  'numbersOff': {'fr'},
  'badgeChampionTitle': {'fr'},
  'badgeChallengerTitle': {'fr'},
  'packPastelName': {'fr', 'es', 'pt', 'nl', 'tr'},
  'packNatureName': {'fr'},
  'sceneIcebergName': {'fr', 'es', 'pt', 'it'},
  'mascotExpressions': {'fr'},
  'topic_dragon': {'fr'},
  'accountTitle': {'it', 'nl'},
  'accountPasswordLabel': {'it'},
  'accountEmailRowLabel': {'it', 'nl'},
  'journalStickers': {'nl'},
  'pickerSpectrum': {'nl'},
  'sceneTrayHead': {'nl'},
  'sceneOceanName': {'pl'},
};

Map<String, dynamic> _load(String lang) =>
    jsonDecode(File('assets/i18n/$lang.json').readAsStringSync()) as Map<String, dynamic>;

Set<String> _placeholders(String s) =>
    RegExp(r'\{(\w+)\}').allMatches(s).map((m) => m.group(1)!).toSet();

void main() {
  final en = _load('en');

  for (final lang in _langs) {
    test('$lang has every key, translated, with the same placeholders', () {
      final tr = _load(lang);
      final missing = en.keys.where((k) => !tr.containsKey(k)).toList();
      expect(missing, isEmpty, reason: '$lang is missing keys');

      final english = <String>[];
      final badPlaceholders = <String>[];
      en.forEach((k, v) {
        final t = tr[k];
        if (v is! String || t is! String) return;
        if (t.trim().isEmpty) english.add('$k (empty)');
        final ok = _sameAsEnglish[k];
        if (t == v && v.length > 1 && !(ok != null && (ok.contains('*') || ok.contains(lang)))) {
          english.add(k);
        }
        if (!_placeholders(v).containsAll(_placeholders(t)) ||
            !_placeholders(t).containsAll(_placeholders(v))) {
          badPlaceholders.add(k);
        }
      });
      expect(english, isEmpty, reason: '$lang texts still in English');
      expect(badPlaceholders, isEmpty, reason: '$lang placeholders differ from English');
    });
  }
}
