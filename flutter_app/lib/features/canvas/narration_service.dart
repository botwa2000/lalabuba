import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_tts/flutter_tts.dart';
import '../../shared/services/storage_service.dart';

/// Optional spoken feedback for pre-readers ("read aloud"): names the number a
/// child just colored and praises them on completion. OFF by default. A silent
/// no-op while the toggle is off, so callers never have to guard. Parity with
/// the web `narrate.js` (governed there by `lalabuba-narrate-v1`).
///
/// App language code → BCP-47 voice tag (best-effort; the engine picks the
/// closest installed voice, falling back to its default if none matches).
const _langTag = <String, String>{
  'en': 'en-US', 'de': 'de-DE', 'es': 'es-ES', 'fr': 'fr-FR', 'it': 'it-IT',
  'nl': 'nl-NL', 'pl': 'pl-PL', 'pt': 'pt-PT', 'ru': 'ru-RU', 'tr': 'tr-TR',
  'zh': 'zh-CN', 'hi': 'hi-IN',
};

class NarrationController extends AsyncNotifier<bool> {
  final _tts = FlutterTts();
  bool _ttsConfigured = false;

  @override
  Future<bool> build() async {
    return StorageService.readBool(StorageService.kNarrate, false);
  }

  bool get isOn => state.value ?? false;

  Future<void> toggle() async {
    final next = !isOn;
    state = AsyncData(next);
    await StorageService.writeBool(StorageService.kNarrate, next);
    // Give immediate feedback when turning it on, like the web chip does.
    if (next) {
      // Read praise so the child hears the voice working right away. The caller
      // passes a localized string; here we only have the raw API, so the canvas
      // chip handler speaks the localized praise itself after calling toggle().
    }
  }

  /// Locale tag → whether an on-device voice was set for it (cached).
  final _localVoiceFor = <String, bool>{};

  Future<bool> _ensureConfigured(String locale) async {
    final tag = _langTag[locale] ?? 'en-US';
    try {
      await _tts.setLanguage(tag);
      // Privacy: on Android pin an on-device voice — a network voice would send
      // the text to the engine's cloud. No local voice → stay silent. iOS voices
      // (AVSpeechSynthesizer) are always on-device.
      if (defaultTargetPlatform == TargetPlatform.android) {
        final known = _localVoiceFor[tag];
        if (known != null) {
          if (!known) return false;
        } else {
          final voice = pickLocalVoice(await _tts.getVoices, tag);
          final ok = voice != null &&
              await _tts.setVoice({'name': voice['name']!, 'locale': voice['locale']!}) == 1;
          _localVoiceFor[tag] = ok;
          if (!ok) return false;
        }
      }
      if (!_ttsConfigured) {
        await _tts.setSpeechRate(0.45); // flutter_tts scale differs from web; ~slow+clear
        await _tts.setPitch(1.15); // friendly, slightly bright
        _ttsConfigured = true;
      }
    } catch (_) {
      // Engine missing/!supported (rare on iOS/Android) — stay silent.
      return false;
    }
    return true;
  }

  /// Speak [text] in [locale]. No-op when the toggle is off or text is empty.
  /// Cancels any in-flight utterance first so rapid taps don't queue a backlog.
  Future<void> speak(String text, String locale) async {
    if (!isOn || text.isEmpty) return;
    try {
      if (!await _ensureConfigured(locale)) return;
      await _tts.stop();
      await _tts.speak(text);
    } catch (e) {
      if (kDebugMode) debugPrint('TTS speak failed: $e');
    }
  }
}

/// The best on-device voice from flutter_tts' Android voice list for [tag]:
/// exact locale first, then same language; never a network voice or one whose
/// data is not installed. Null when there is none.
Map<String, String>? pickLocalVoice(Object? voices, String tag) {
  if (voices is! List) return null;
  final want = tag.toLowerCase().replaceAll('_', '-');
  final base = want.split('-').first;
  final local = <Map<String, String>>[];
  for (final v in voices) {
    if (v is! Map) continue;
    final m = v.map((k, val) => MapEntry('$k', '$val'));
    if (m['name'] == null || m['locale'] == null) continue;
    if (m['network_required'] != '0') continue;
    if ((m['features'] ?? '').split('\t').contains('notInstalled')) continue;
    local.add(m);
  }
  String loc(Map<String, String> m) => m['locale']!.toLowerCase().replaceAll('_', '-');
  for (final m in local) {
    if (loc(m) == want) return m;
  }
  for (final m in local) {
    if (loc(m).split('-').first == base) return m;
  }
  return null;
}

final narrationProvider =
    AsyncNotifierProvider<NarrationController, bool>(NarrationController.new);
