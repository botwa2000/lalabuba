import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:in_app_review/in_app_review.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'analytics_service.dart';
import 'storage_service.dart';

/// Store-review prompting — rare, parent-facing, zero added friction.
///
/// WHY IT LOOKS LIKE THIS
/// - Neither store tells us whether a review was left, so we never "remind";
///   we offer the OS two well-timed chances and the OS decides whether to show
///   (iOS: ≤3/365 days; Play: opaque quota). After a rating the OS stops showing.
/// - No pre-prompt ("Enjoying Lalabuba?"): Google forbids any question before
///   the card, Apple requires the system prompt.
/// - Kids app: the child is usually holding the device. Completed pictures are
///   COUNTED, but the ask only happens right after a grown-up has just passed
///   the parental gate and the gated action succeeded — never at the
///   celebration, never at launch, never mid-task.
/// - "Rate Lalabuba" in Settings (behind the gate) opens the store page
///   directly — always works, never consumes the OS quota.
/// - G4 (growth plan, 2026-12-06): from the 3rd finished picture the finish
///   card shows "⭐ For grown-ups: rate Lalabuba" — once per app version, never
///   in a session with an error or a refused subject. The child sees only a
///   button; tapping it opens the parental gate, and only a passed gate opens
///   the store page. It opens the listing, not the OS review sheet: Google's
///   in-app review rules forbid triggering that API from a button (the quota
///   can silently show nothing), and a parent who asked must see something.
class ReviewPolicy {
  static const finishOfferMinCompletions = 3;

  /// Pure decision for the finish-card offer (G4).
  static bool shouldOfferOnFinish(ReviewState s, String version, {required bool sessionHadError}) =>
      !sessionHadError && version.isNotEmpty && s.completions >= finishOfferMinCompletions &&
      s.offeredVersion != version;

  // Gate moments are scarce (share consent and family setup each happen about
  // once), so the first ask only needs proof the app was actually used —
  // a stricter bar (days of use) meant most parents passed their only gate
  // before qualifying and were never asked at all.
  static const firstAskMinCompletions = 2;
  static const secondAskMoreCompletions = 10;
  static const secondAskMinGap = Duration(days: 30);
  static const maxAsks = 2;

  /// Pure decision. [now] in epoch ms.
  static bool shouldAsk(ReviewState s, int nowMs, {required bool sessionHadError}) {
    if (sessionHadError || s.asks >= maxAsks) return false;
    if (s.asks == 0) return s.completions >= firstAskMinCompletions;
    return s.completions - s.completionsAtLastAsk >= secondAskMoreCompletions &&
        nowMs - s.lastAskMs >= secondAskMinGap.inMilliseconds;
  }
}

@immutable
class ReviewState {
  final int completions;
  final int asks;
  final int lastAskMs;
  final int completionsAtLastAsk;

  /// App version whose finish card last offered "rate Lalabuba" (G4); '' = never.
  final String offeredVersion;

  const ReviewState({
    this.completions = 0,
    this.asks = 0,
    this.lastAskMs = 0,
    this.completionsAtLastAsk = 0,
    this.offeredVersion = '',
  });

  ReviewState withCompletion() => ReviewState(
        completions: completions + 1,
        asks: asks,
        lastAskMs: lastAskMs,
        completionsAtLastAsk: completionsAtLastAsk,
        offeredVersion: offeredVersion,
      );

  ReviewState withAsk(int nowMs) => ReviewState(
        completions: completions,
        asks: asks + 1,
        lastAskMs: nowMs,
        completionsAtLastAsk: completions,
        offeredVersion: offeredVersion,
      );

  ReviewState withOffer(String version) => ReviewState(
        completions: completions,
        asks: asks,
        lastAskMs: lastAskMs,
        completionsAtLastAsk: completionsAtLastAsk,
        offeredVersion: version,
      );
}

/// Seams for tests.
abstract class ReviewStore {
  Future<ReviewState> load();
  Future<void> save(ReviewState s);
}

abstract class StoreReviewer {
  Future<bool> isAvailable();
  Future<void> requestReview();
  Future<void> openStoreListing();
}

class _SecureReviewStore implements ReviewStore {
  static const _k = 'review_prompt_';

  @override
  Future<ReviewState> load() async => ReviewState(
        completions: await StorageService.readInt('${_k}completions', 0),
        asks: await StorageService.readInt('${_k}asks', 0),
        lastAskMs: await StorageService.readInt('${_k}last_ask_ms', 0),
        completionsAtLastAsk: await StorageService.readInt('${_k}at_last_ask', 0),
        offeredVersion: await StorageService.read('${_k}offered_version') ?? '',
      );

  @override
  Future<void> save(ReviewState s) async {
    await StorageService.writeInt('${_k}completions', s.completions);
    await StorageService.writeInt('${_k}asks', s.asks);
    await StorageService.writeInt('${_k}last_ask_ms', s.lastAskMs);
    await StorageService.writeInt('${_k}at_last_ask', s.completionsAtLastAsk);
    await StorageService.write('${_k}offered_version', s.offeredVersion);
  }
}

class _PlatformReviewer implements StoreReviewer {
  static const appStoreId = '6761691648'; // codemagic.yaml APP_STORE_APPLE_ID
  final _r = InAppReview.instance;

  @override
  Future<bool> isAvailable() => _r.isAvailable();
  @override
  Future<void> requestReview() => _r.requestReview();
  @override
  Future<void> openStoreListing() => _r.openStoreListing(appStoreId: appStoreId);
}

class ReviewPromptService {
  ReviewPromptService(
      {ReviewStore? store, StoreReviewer? reviewer, int Function()? clock, Future<String> Function()? version})
      : _store = store ?? _SecureReviewStore(),
        _reviewer = reviewer ?? _PlatformReviewer(),
        _clock = clock ?? (() => DateTime.now().millisecondsSinceEpoch),
        _version = version ?? _appVersion;

  static Future<String> _appVersion() async {
    final info = await PackageInfo.fromPlatform();
    return info.version;
  }

  static final instance = ReviewPromptService();

  final ReviewStore _store;
  final StoreReviewer _reviewer;
  final int Function() _clock;
  final Future<String> Function() _version;
  bool _sessionHadError = false;
  bool _busy = false;

  /// A picture was completed. Counts only — never prompts (the child is here).
  Future<void> recordCompletion() async {
    try {
      await _store.save((await _store.load()).withCompletion());
    } catch (_) {}
  }

  /// Something went wrong this session (e.g. a failed generation): no ask
  /// until the app restarts.
  void recordError() => _sessionHadError = true;

  /// A grown-up just passed the parental gate AND the gated action succeeded.
  /// The only place the automatic prompt can fire. Returns true if requested.
  Future<bool> onParentActionSucceeded() async {
    if (_busy) return false;
    _busy = true;
    try {
      final s = await _store.load();
      final now = _clock();
      if (!ReviewPolicy.shouldAsk(s, now, sessionHadError: _sessionHadError)) return false;
      if (!await _reviewer.isAvailable()) return false;
      // Persist BEFORE requesting: the OS may or may not show it; either way
      // this was one of our two chances.
      await _store.save(s.withAsk(now));
      await _reviewer.requestReview();
      AnalyticsService.track('review_prompt_requested', {'ask': '${s.asks + 1}'});
      return true;
    } catch (_) {
      return false;
    } finally {
      _busy = false;
    }
  }

  /// G4: should this finish card offer "⭐ For grown-ups: rate Lalabuba"?
  /// Call after [recordCompletion] has finished. A true answer is recorded as
  /// this version's one offer (and counted as `review_prompt` act=shown).
  Future<bool> offerOnFinish() async {
    try {
      final s = await _store.load();
      final v = await _version();
      if (!ReviewPolicy.shouldOfferOnFinish(s, v, sessionHadError: _sessionHadError)) return false;
      await _store.save(s.withOffer(v));
      AnalyticsService.track('review_prompt_requested', {'act': 'shown', 'source': 'finish'});
      return true;
    } catch (_) {
      return false;
    }
  }

  /// G4: the grown-up passed the parental gate after tapping the finish-card
  /// offer → the store page (write a review). Never the OS sheet (see above).
  Future<void> rateFromFinish() async {
    try {
      await _reviewer.openStoreListing();
      AnalyticsService.track('review_store_listing_opened', {'source': 'finish'});
    } catch (_) {}
  }

  /// Settings → "Rate Lalabuba" (caller has already passed the parental gate).
  Future<void> openStoreListing() async {
    try {
      await _reviewer.openStoreListing();
      AnalyticsService.track('review_store_listing_opened');
    } catch (_) {}
  }
}
