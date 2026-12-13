import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_fonts/google_fonts.dart';
import 'app.dart';
import 'core/config/app_config.dart';
import 'core/drawing_config_service.dart';
import 'core/l10n/l10n_service.dart';
import 'core/router/app_router.dart';
import 'shared/services/analytics_service.dart';
import 'shared/services/reminder_service.dart';
import 'shared/services/usage_service.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Fonts are bundled under google_fonts/ — never reach out to the network.
  // This guarantees Fredoka/Nunito render offline, on first launch, and in
  // regions where fonts.gstatic.com is blocked (notably China / zh users).
  GoogleFonts.config.allowRuntimeFetching = false;

  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
    DeviceOrientation.landscapeLeft,
    DeviceOrientation.landscapeRight,
  ]);

  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    systemNavigationBarColor: Colors.transparent,
  ));

  // Load the bundle config once so we can pass the API base URL to both
  // DrawingConfigService and analytics. rootBundle reads are fast (no ANR risk).
  AppConfig? appConfig;
  try {
    appConfig = await AppConfig.load();
  } catch (_) {}

  // Fetch remote drawing parameters before the first screen renders.
  // Falls back silently to hard-coded defaults on any network / parse error,
  // so this never blocks startup on offline devices. The UI language loads in
  // parallel so the first frame is translated (no raw-key flash).
  final l10nFuture = LocaleNotifier.loadInitial();
  // App version for the X-App-Version header on our API calls (fast, local).
  await UsageService.prepare();
  await DrawingConfigService.initialize(
      appConfig?.apiBaseUrl ?? 'https://lalabuba.com');
  final initialL10n = await l10nFuture;
  UsageService.lang = initialL10n.locale;
  // R5: keep a grown-up's daily reminder scheduled (no-op when it is off).
  unawaited(ReminderService.restore(initialL10n));

  // Fire-and-forget: Firebase (App Check + Crashlytics) init is heavy on first
  // launch and blocks the main thread long enough to ANR on slower devices.
  // runApp must not be gated on it. Dart errors before Crashlytics is ready
  // are an acceptable tradeoff vs a black-screen ANR on every cold start.
  unawaited(() async {
    try {
      await AnalyticsService.init(enabled: appConfig?.analyticsEnabled ?? true);
    } catch (_) {
      await AnalyticsService.init();
    }
  }());

  // First-party usage stats (lib/shared/services/usage_service.dart) — off
  // together with crash reporting when the bundle config disables analytics.
  if (appConfig?.analyticsEnabled ?? true) {
    unawaited(UsageService.start(appConfig?.apiBaseUrl ?? 'https://lalabuba.com'));
    UsageService.attachRouter(appRouter);
  }

  runApp(ProviderScope(
    overrides: [initialL10nProvider.overrideWithValue(initialL10n)],
    child: const LalabubaApp(),
  ));
}
