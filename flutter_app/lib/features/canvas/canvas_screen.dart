// showcaseview 5.1.0's ShowCaseWidget/of/startShowCase are marked deprecated
// (slated for removal in v6) but are the documented, self-contained per-screen
// API for this pinned version; the v6 register() replacement adds global scope
// lifecycle we don't need. Intentional until we bump the package major.
// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:io';
import 'dart:math' show Random;
import 'dart:ui' as ui;
import 'package:dio/dio.dart' show DioException;
import 'package:flutter_colorpicker/flutter_colorpicker.dart';
import 'package:vector_math/vector_math_64.dart' show Vector3;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderRepaintBoundary;
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:gal/gal.dart';
import 'package:path_provider/path_provider.dart';
import 'package:showcaseview/showcaseview.dart';
import '../../core/l10n/l10n_service.dart';
import '../../core/di/providers.dart';
import '../../services/account_service.dart';
import '../../features/generate/generate_service.dart';
import '../../features/generate/generate_models.dart' show ReadyPicture;
import '../../features/gallery/gallery_screen.dart';
import '../../features/community/community_service.dart';
import '../../features/community/widgets/nickname_picker.dart';
import '../../features/community/widgets/share_type_picker.dart';
import '../../shared/services/analytics_service.dart';
import '../../shared/services/feedback_service.dart';
import '../../shared/services/review_prompt_service.dart';
import '../../shared/services/storage_service.dart';
import '../../shared/widgets/lala_color_swatch.dart';
import '../../shared/widgets/lala_loading_overlay.dart';
import '../../shared/widgets/lala_showcase.dart';
import '../../shared/widgets/parental_gate.dart';
import 'canvas_models.dart';
import '../../shared/models/subject_model.dart' show SubjectCard;
import 'stroke_mask.dart';
import 'canvas_painter.dart';
import 'narration_service.dart';
import 'challenge_link.dart';
import 'completion_celebration.dart';
import '../advent/advent_screen.dart' show AdventStore, adventDay;
import '../advent/season.dart' show seasonProvider;
import '../daily/daily_picture.dart';
import 'first_fill_hint.dart';
import 'challenge_strip.dart';
import 'report_content_sheet.dart';
import '../rewards/crayon_packs.dart';
import '../rewards/scenes.dart';
import '../../core/drawing_config_service.dart';

// Args passed when navigating to CanvasScreen
class CanvasScreenArgs {
  final String subject;
  final String displayLabel;
  final int? seed; // null = generate new
  // Where the subject came from: 'custom' (typed), 'card', 'daily', 'surprise', 'explore'.
  // Drives the "own idea" and "daily word" stickers on completion.
  final String source;
  // When set, skip API generation and render this image directly.
  final Uint8List? preloadedBytes;
  // Fallback URL: if preloadedBytes is null, _renderPreloaded fetches this URL
  // using Flutter's own HttpClient (same stack as Image.network, handles CDN
  // redirects and certificates correctly).
  final String? preloadedUrl;
  // Difficulty to use when preloadedBytes is set (affects palette/region counts).
  final String preloadedDifficulty;

  const CanvasScreenArgs({
    required this.subject,
    required this.displayLabel,
    this.seed,
    this.source = 'custom',
    this.preloadedBytes,
    this.preloadedUrl,
    this.preloadedDifficulty = 'medium',
  });
}

class CanvasScreen extends ConsumerStatefulWidget {
  final CanvasScreenArgs args;
  const CanvasScreen({super.key, required this.args});

  @override
  ConsumerState<CanvasScreen> createState() => _CanvasScreenState();
}

class _CanvasScreenState extends ConsumerState<CanvasScreen> {
  bool _isGenerating = false;
  bool _isPreloading = false;
  String? _errorMsg;
  // G7: ready-made pictures offered with rateLimitedMsg / rerollCapMsg.
  List<ReadyPicture> _readyPics = const [];
  int? _waitMin;
  bool _hintVisible = true;
  // One-shot guard so the completion celebration fires once per finished image.
  bool _celebrationShown = false;
  // Growth plan L12: the current picture got its first colour (tap, paint or
  // pencil). Until then the "Tap here!" hint shows; first_fill is sent once.
  bool _firstFillDone = false;
  // Last press on the picture (canvas-local) — where the first-fill sparkle plays.
  Offset? _lastPressLocal;
  Offset? _sparkleAt;
  int _sparkleSeq = 0;
  String _subject = '';
  // What the child sees as the picture's name; a refused subject's one-tap idea
  // replaces it (and _subject) for the next drawing.
  String _displayLabel = '';
  String? _sourceOverride;
  // Progress of the current picture, cached by state identity (colouredTargetCount
  // walks every region) — the pill, and the 'abandon' event when it is left.
  _Progress? _progress;
  CanvasState? _progressOf;
  bool _abandonSent = false;

  // Growth plan L12b (same as the web): nudges at 25 / 50 / 75 % (once each per
  // picture) and from 75 % "✨ Fill the rest" as a reward; a finish that used it
  // is logged as complete with mode=autofill.
  static const _nudges = [(0.75, 'nudge75'), (0.5, 'nudge50'), (0.25, 'nudge25')];
  static const double _autofillAt = 0.75;
  final Set<String> _nudgesShown = {};
  String? _nudgeKey;
  Timer? _nudgeTimer;
  bool _autofilling = false;
  bool _autofillUsed = false;
  Size? _canvasSize;
  int _autoSparkleSeq = 0;
  final Map<int, Offset> _autoSparkles = {}; // seq → where (canvas coords)
  String _difficulty = 'medium';
  List<SubjectCard>? _ideas;
  String? _challengeCid;
  String? _challengeCidKey;
  int? _currentSeed;
  // The AI picture currently on the canvas — what the 🚩 report sends so the
  // team reviews exactly the image the child saw.
  String? _imageUrl;
  Uint8List? _imageBytes;
  // Pictures already reported this session (by seed/url) — the flag shows a
  // "thanks" state instead of re-opening the sheet.
  final Set<String> _reported = {};
  // Timestamps for analytics duration tracking.
  DateTime? _generateStart;
  DateTime? _coloringStart;
  // Colour currently under the finger while dragging the eyedropper (null when
  // not sampling). Shown as a floating preview pill.
  Color? _eyedropperPreview;
  final _canvasKey = GlobalKey();
  final _transformCtrl = TransformationController();


  // Whole-screen eyedropper. When the dropper is armed we snapshot the entire
  // page into a bitmap once, then sample that bitmap under the finger — so the
  // child can pick ANY colour visible anywhere on screen (the artwork, a fill
  // they already placed, a palette swatch, the line art), not only regions that
  // happen to be coloured. Captured once on arm (before the preview pill paints)
  // and reused for every sample, so the pill never contaminates the snapshot.
  final _pageKey = GlobalKey();
  ui.Image? _screenSnap;
  ByteData? _screenSnapBytes;
  double _snapRatio = 1;
  int _snapW = 0;
  int _snapH = 0;

  // Coach-mark tutorial targets (colours, canvas, modes, save). Runs once the
  // first time a page is ready, and again when replayed from home's How-to-play.
  final _scColors = GlobalKey();
  final _scCanvas = GlobalKey();
  final _scModes = GlobalKey();
  final _scSave = GlobalKey();
  bool _canvasTutorialSeen = true;
  bool _canvasTutorialScheduled = false;

  @override
  void initState() {
    super.initState();
    _subject = widget.args.subject;
    _displayLabel = widget.args.displayLabel;
    StorageService.readBool(StorageService.kTutorialCanvas, false).then((seen) {
      if (mounted && !seen) setState(() => _canvasTutorialSeen = false);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (widget.args.preloadedBytes != null || widget.args.preloadedUrl != null) {
        _renderPreloaded();
      } else {
        _generate();
      }
    });
  }

  @override
  void dispose() {
    _reportAbandon(); // leaving the canvas with a started, unfinished picture
    _nudgeTimer?.cancel();
    _transformCtrl.dispose();
    _disposeScreenSnap();
    super.dispose();
  }

  // Render an image from the Explore screen without an API generation call.
  // Accepts pre-fetched bytes (fast path) or fetches from preloadedUrl using
  // Flutter's own HttpClient — same TLS/redirect stack as Image.network.
  /// [url]/[diff]/[source] override the route args — used when a ready-made
  /// picture is opened from the paused / reroll-cap screen (G7).
  Future<void> _renderPreloaded({String? url, String? diff, String? source}) async {
    debugPrint('LALABUBA_PATH: _renderPreloaded called (source=${source ?? widget.args.source})');
    final srcUrl = url ?? widget.args.preloadedUrl;
    Uint8List? bytes = url != null ? null : widget.args.preloadedBytes;

    if (bytes == null) {
      final url = srcUrl;
      if (url == null) return;
      setState(() { _isPreloading = true; _errorMsg = null; });
      try {
        final client = HttpClient()
          ..connectionTimeout = const Duration(seconds: 20)
          ..idleTimeout = const Duration(seconds: 30);
        try {
          final request = await client.getUrl(Uri.parse(url));
          request.headers.set('User-Agent', 'LalabubaFlutter/1.0');
          final response = await request.close()
              .timeout(const Duration(seconds: 30), onTimeout: () {
            throw Exception('Image fetch timed out after 30s');
          });
          if (response.statusCode != 200) {
            throw Exception('HTTP ${response.statusCode}');
          }
          final chunks = <List<int>>[];
          await for (final chunk in response) {
            chunks.add(chunk);
          }
          bytes = Uint8List.fromList(chunks.expand((c) => c).toList());
        } finally {
          client.close();
        }
      } catch (e) {
        debugPrint('LALABUBA_PATH: _renderPreloaded fetch failed: $e');
        if (mounted) setState(() { _isPreloading = false; _errorMsg = e is GenerateError ? e.key : 'generationError'; });
        return;
      }
    } else {
      setState(() { _isPreloading = true; _errorMsg = null; });
    }

    if (bytes.isEmpty) {
      if (mounted) setState(() { _isPreloading = false; _errorMsg = 'generationError'; });
      return;
    }
    _imageUrl = srcUrl;
    _imageBytes = bytes;
    // A library / ready-made picture has no seed of its own; a stale seed from an
    // earlier generated picture must not ride along on its challenge link.
    _currentSeed = url != null ? null : widget.args.seed;

    // Bytes ready — clear the fetch spinner immediately so the image appears as
    // soon as the codec decodes it (canvas renders during BFS segmentation).
    if (mounted) setState(() { _isPreloading = false; });

    ref.read(canvasProvider.notifier).reset();
    _firstFillDone = false;
    _sparkleAt = null;
    _resetFinishHelpers();
    final settings = ref.read(settingsProvider).value;
    final difficulty = diff ?? widget.args.preloadedDifficulty;
    _difficulty = difficulty;
    final colorCount = settings?.colorCount ?? 12;
    final paletteColors = _getPaletteColors(settings?.palette ?? 'classic', colorCount);
    try {
      await ref.read(canvasProvider.notifier).loadImage(
        bytes,
        _minAreaFor(difficulty),
        showNumbers: settings?.showNumbers ?? true,
        palette: paletteColors,
        maxNumbered: _maxNumberedFor(difficulty),
      );
      _coloringStart = DateTime.now();
      AnalyticsService.track('image_generate_success', {
        'subject': _subject,
        'difficulty': difficulty,
        'source': 'explore',
        'preloaded': true,
      });
      AnalyticsService.track('picture_opened', {'source': source ?? 'library', 'difficulty': difficulty});
      if (mounted) setState(() { _hintVisible = true; });
    } catch (e) {
      debugPrint('LALABUBA_PATH: _renderPreloaded load failed: $e');
      if (mounted) setState(() { _errorMsg = e is GenerateError ? e.key : 'generationError'; });
    }
  }

  /// [again]: a new picture of the same subject (🎲, "Again!", report → new
  /// one) — reported as source `again` to the stats dashboard.
  Future<void> _generate({int? seed, bool again = false}) async {
    debugPrint('LALABUBA_PATH: _generate called (source=${widget.args.source}, seed=$seed)');
    // FIX 3: re-entrancy guard. The celebration "Again" callback and the
    // error-retry button can both fire _generate while one is already running,
    // racing the detection isolate (fix 2). Bail out if a generation is already
    // in flight; _isGenerating is set before the first await below and cleared
    // in finally, so the guard can never get stuck.
    if (_isGenerating) return;

    GenerateService svc;
    try {
      svc = ref.read(generateServiceProvider);
    } catch (_) {
      final config = await ref.read(appConfigProvider.future);
      svc = GenerateService(config);
    }
    final settings = ref.read(settingsProvider).value;
    final sub = ref.read(subscriptionProvider).value;

    if (sub != null && !sub.canGenerate) {
      _showDailyLimitReached();
      return;
    }

    _reportAbandon(); // the picture on the canvas is being replaced
    setState(() {
      _isGenerating = true;
      _errorMsg = null;
      _celebrationShown = false; // arm the celebration for the new image
      _firstFillDone = false;    // and the "Tap here!" hint
      _sparkleAt = null;
    });
    ref.read(canvasProvider.notifier).reset();
    _abandonSent = false;
    _progress = null;
    _progressOf = null;
    _resetFinishHelpers();
    _ideas = null;
    _imageUrl = null;
    _imageBytes = null;

    final difficulty = settings?.difficulty ?? 'medium';
    _difficulty = difficulty;
    final colorCount = settings?.colorCount ?? 12;
    _generateStart = DateTime.now();
    AnalyticsService.track('image_generate_started', {
      'subject': _subject,
      'difficulty': difficulty,
      'color_count': colorCount,
      'source': widget.args.source,
      'is_retry': seed != null,
    });

    try {
      final result = await svc.generate(
        subject: _subject,
        difficulty: difficulty,
        colorCount: colorCount,
        seed: seed,
        source: again ? 'again' : (_sourceOverride ?? widget.args.source),
      );
      // The child left the canvas while the picture was being made: `ref` now
      // throws StateError ("used after the widget was disposed"), which was
      // counted as an app error and blocked that session's rating offer (G4).
      if (!mounted) return;

      final minArea = _minAreaFor(difficulty);
      final maxNumbered = _maxNumberedFor(difficulty);
      final paletteColors = _getPaletteColors(
        settings?.palette ?? 'classic',
        colorCount,
      );
      _imageUrl = result.imageUrl;
      _imageBytes = result.imageBytes;
      await ref.read(canvasProvider.notifier).loadImage(
        result.imageBytes,
        minArea,
        showNumbers: settings?.showNumbers ?? true,
        palette: paletteColors,
        maxNumbered: maxNumbered,
      );
      if (!mounted) return;

      await ref.read(subscriptionProvider.notifier).recordGeneration();
      unawaited(ref.read(progressProvider.notifier).recordGeneration());

      _coloringStart = DateTime.now();
      final genMs = _generateStart != null
          ? _coloringStart!.difference(_generateStart!).inMilliseconds
          : 0;
      AnalyticsService.track('image_generate_success', {
        'subject': _subject,
        'difficulty': difficulty,
        'color_count': colorCount,
        'duration_ms': genMs,
      });
      AnalyticsService.track('picture_opened', {'source': 'generated', 'difficulty': difficulty});

      if (mounted) {
        setState(() {
          _hintVisible = true;
          _currentSeed = result.seed;
        });
        Future.delayed(const Duration(seconds: 4), () {
          if (mounted) setState(() => _hintVisible = false);
        });
      }
    } catch (e, stack) {
      debugPrint('LALABUBA_PATH: _generate failed: $e');
      // Left mid-generation: not an error the child saw, and not one to count.
      if (!mounted && e is StateError) return;
      AnalyticsService.recordError(e, stack);
      ReviewPromptService.instance.recordError();
      AnalyticsService.track('image_generate_failed', {
        'subject': _subject,
        'difficulty': difficulty,
        'error': e.toString().substring(0, e.toString().length.clamp(0, 200)),
      });
      if (mounted) {
        final refused = e is GenerateError && e.key == 'contentSafetyError';
        setState(() {
          _errorMsg = e is GenerateError ? e.key : 'generationError';
          _readyPics = e is GenerateError ? e.pictures : const [];
          _waitMin = e is GenerateError ? e.retryAfterMin : null;
          // Never show the refused words again: title bar, share/print names
          // and 🎲 (disabled while empty) all read these. The original words
          // are kept server-side for /admin/stats → Safety only.
          if (refused) {
            _subject = '';
            _displayLabel = '';
          }
        });
        if (refused) ref.read(subjectRefusedProvider.notifier).state++;
      }
    } finally {
      // FIX 3: always clear the in-flight flag so the guard can't get stuck,
      // regardless of success or error path.
      if (mounted) {
        setState(() => _isGenerating = false);
      } else {
        _isGenerating = false;
      }
    }
  }

  int _minAreaFor(String difficulty) =>
      DrawingConfigService.instance.difficulties[difficulty]?.minArea ?? 2000;

  /// Difficulty-scaled cap on how many areas get a number badge. This is ALSO
  /// the set of "meaningful areas" a child must colour to finish (in free mode,
  /// ~90% of these — see CanvasState.isComplete), so it directly tunes how
  /// reachable the reward is per level. Mirrors the recommended ranges:
  /// Easy ~6-10 · Medium ~12-20 · Hard ~24-36 · Extreme ~48-64.
  int _maxNumberedFor(String difficulty) =>
      DrawingConfigService.instance.difficulties[difficulty]?.maxRegions ?? 10;

  void _showDailyLimitReached() {
    if (!mounted) return;
    final l10n = ref.read(l10nProvider);
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Text('🌙 ${l10n.t('dailyLimitTitle')}',
            style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
        content: Text(l10n.t('dailyLimitBody'),
            style: GoogleFonts.nunito(fontSize: 14)),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text(l10n.t('ok'),
                style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Future<bool> _confirmLeave(BuildContext context, L10n l10n) async {
    final canvas = ref.read(canvasProvider);
    final hasProgress =
        canvas.regionColors.isNotEmpty || canvas.strokes.isNotEmpty;
    // A finished guided picture is auto-saved to the Journal the instant it
    // completes (_onColoringComplete), so leaving loses nothing — going back is
    // a valid "I'm done!" action, not a discard. Only warn about UNFINISHED work.
    // If the child later undoes a region, isComplete flips back to false and the
    // guard re-arms automatically.
    if (!hasProgress || canvas.isComplete) return true;

    final result = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.t('backConfirmTitle'),
            style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
        content: Text(l10n.t('backConfirmBody'),
            style: GoogleFonts.nunito(fontSize: 14)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text(l10n.t('backConfirmStay'),
                style: GoogleFonts.nunito(fontWeight: FontWeight.w700)),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(l10n.t('backConfirmLeave'),
                style: GoogleFonts.nunito(
                    fontWeight: FontWeight.w700,
                    color: Theme.of(context).colorScheme.error)),
          ),
        ],
      ),
    );
    return result ?? false;
  }

  Future<void> _onGoFree(BuildContext context, CanvasState canvas, L10n l10n) async {
    if (canvas.isFreeMode) return;
    final hasProgress = canvas.regionColors.isNotEmpty || canvas.strokes.isNotEmpty;

    bool proceed = !hasProgress;
    if (hasProgress) {
      final result = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('🎨', style: TextStyle(fontSize: 56)),
              const SizedBox(height: 10),
              Text(
                l10n.t('goFreeTitle'),
                style: GoogleFonts.fredoka(fontSize: 18, fontWeight: FontWeight.w700),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              Text(
                l10n.t('goFreeBody'),
                style: GoogleFonts.nunito(fontSize: 14),
                textAlign: TextAlign.center,
              ),
            ],
          ),
          actionsAlignment: MainAxisAlignment.center,
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(l10n.t('goFreeCancel'),
                  style: GoogleFonts.nunito(fontWeight: FontWeight.w700)),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: Theme.of(ctx).colorScheme.primary,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(50)),
              ),
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(l10n.t('goFreeConfirm'),
                  style: GoogleFonts.fredoka(fontWeight: FontWeight.w700, color: Colors.white)),
            ),
          ],
        ),
      );
      proceed = result ?? false;
    }

    if (proceed) {
      ref.read(canvasProvider.notifier).setFreeMode();
    }
  }

  // A broad grid of kid-friendly colours — the default picker, mirroring the web
  // app's swatch grid (far more intuitive for children than dragging an HSV
  // spectrum). The rainbow spectrum is still available behind a toggle for
  // mixing a custom shade.
  static const _gridColors = <Color>[
    Color(0xFFFF4757), Color(0xFFFF6B6B), Color(0xFFFF7043), Color(0xFFFF8E53),
    Color(0xFFFFA726), Color(0xFFFFCA28), Color(0xFFFFEB3B), Color(0xFFD4E157),
    Color(0xFF9CCC65), Color(0xFF66BB6A), Color(0xFF26C281), Color(0xFF00BFA5),
    Color(0xFF26C6DA), Color(0xFF29B6F6), Color(0xFF1E90FF), Color(0xFF42A5F5),
    Color(0xFF5C6BC0), Color(0xFF7C4DFF), Color(0xFF9C27B0), Color(0xFFAB47BC),
    Color(0xFFEC407A), Color(0xFFE91E63), Color(0xFFF06292), Color(0xFFFFB3BA),
    Color(0xFF8D6E63), Color(0xFF795548), Color(0xFFA1887F), Color(0xFFFFCC80),
    Color(0xFF000000), Color(0xFF616161), Color(0xFF9E9E9E), Color(0xFFFFFFFF),
  ];

  void _showColorPickerDialog(BuildContext context, CanvasState canvas, L10n l10n) {
    final initial = canvas.activeColor == Colors.transparent
        ? const Color(0xFFFF4757)
        : canvas.activeColor;
    Color picked = initial;
    bool gridMode = true; // grid by default; toggle to the spectrum

    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 12),
          child: StatefulBuilder(
            builder: (ctx2, setS) => Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('🌈', style: TextStyle(fontSize: 28)),
                const SizedBox(height: 4),
                Text(
                  l10n.t('pickColorBtn'),
                  style: GoogleFonts.fredoka(fontSize: 20, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 12),
                // Grid ⇄ Spectrum toggle
                _PickerModeToggle(
                  gridMode: gridMode,
                  gridLabel: l10n.t('pickerGrid'),
                  spectrumLabel: l10n.t('pickerSpectrum'),
                  onChanged: (g) => setS(() => gridMode = g),
                ),
                const SizedBox(height: 14),
                if (gridMode)
                  SizedBox(
                    width: 300,
                    child: Wrap(
                      spacing: 10,
                      runSpacing: 10,
                      alignment: WrapAlignment.center,
                      children: [
                        for (final c in _gridColors)
                          GestureDetector(
                            onTap: () => setS(() => picked = c),
                            child: Container(
                              width: 40,
                              height: 40,
                              decoration: BoxDecoration(
                                color: c,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: picked.toARGB32() == c.toARGB32()
                                      ? Theme.of(ctx2).colorScheme.primary
                                      : Colors.black12,
                                  width: picked.toARGB32() == c.toARGB32() ? 4 : 1,
                                ),
                                boxShadow: [
                                  BoxShadow(
                                      color: Colors.black.withValues(alpha: 0.08),
                                      blurRadius: 4,
                                      offset: const Offset(0, 2)),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  )
                else
                  ColorPicker(
                    pickerColor: picked,
                    onColorChanged: (c) => setS(() => picked = c),
                    pickerAreaHeightPercent: 0.7,
                    enableAlpha: false,
                    displayThumbColor: true,
                  ),
                const SizedBox(height: 14),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: picked,
                      foregroundColor: _isLight(picked) ? Colors.black87 : Colors.white,
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(50)),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    onPressed: () {
                      ref.read(canvasProvider.notifier).setActiveColor(picked);
                      Navigator.pop(ctx);
                    },
                    child: Text(
                      l10n.t('pickColorConfirm'),
                      style: GoogleFonts.fredoka(fontSize: 16, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  bool _isLight(Color c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 0.6;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final l10n = ref.watch(l10nProvider);
    final canvas = ref.watch(canvasProvider);
    final settings = ref.watch(settingsProvider).value;
    final isLandscape =
        MediaQuery.orientationOf(context) == Orientation.landscape;

    // Fire the completion celebration once when the last guided region is filled.
    ref.listen<CanvasState>(canvasProvider, (prev, next) {
      // First colour of this picture (every colouring op pushes an undo entry):
      // hide the hint, sparkle where the child pressed, count it once.
      if (!_firstFillDone &&
          next.isReady &&
          next.undoStack.isNotEmpty &&
          (prev == null || prev.undoStack.isEmpty)) {
        final at = _lastPressLocal ?? _hintCenter;
        setState(() {
          _firstFillDone = true;
          _sparkleAt = at;
          _sparkleSeq++;
        });
        AnalyticsService.track('first_fill', {'difficulty': _difficulty});
      }
      if (next.isReady && !_celebrationShown && !_autofilling) _maybeNudge(next);
      if (!_celebrationShown &&
          next.isReady &&
          next.isComplete &&
          !_isGenerating) {
        setState(() { _celebrationShown = true; });
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _onColoringComplete(next);
        });
      }
    });

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final ok = await _confirmLeave(context, l10n);
        if (ok && context.mounted) context.pop();
      },
      child: Scaffold(
        backgroundColor: cs.surface,
        appBar: _buildAppBar(context, cs, l10n),
        body: RepaintBoundary(
          key: _pageKey,
          child: Stack(children: [
            SafeArea(
          top: false,
          bottom: false,
          child: ShowCaseWidget(
            onFinish: _onCanvasTutorialFinish,
            disableMovingAnimation: true,
            builder: (sctx) {
              if (canvas.isReady &&
                  !_isGenerating &&
                  !_canvasTutorialSeen &&
                  !_canvasTutorialScheduled) {
                _canvasTutorialScheduled = true;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (mounted) {
                    ShowCaseWidget.of(sctx).startShowCase(
                        [_scColors, _scCanvas, _scModes, _scSave]);
                  }
                });
              }
              return isLandscape
                  ? _buildLandscape(context, canvas, settings, l10n)
                  : _buildPortrait(context, canvas, settings, l10n);
            },
          ),
            ),
            // Full-screen sampling layer — only present while the dropper is
            // armed. It intercepts touches anywhere on the page so the child can
            // lift a colour from ANY pixel, then returns to tap-to-fill.
            if (canvas.mode == DrawMode.eyedropper)
              Positioned.fill(child: _buildEyedropperOverlay(context, l10n)),
          ]),
        ),
      ),
    );
  }

  // Transparent gesture layer covering the whole page while the eyedropper is
  // armed. A tap lifts the colour under the finger; a drag live-previews and
  // commits on release. Samples the page snapshot taken when the dropper armed.
  Widget _buildEyedropperOverlay(BuildContext context, L10n l10n) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapUp: (d) {
        final c = _sampleScreenAt(d.globalPosition);
        if (c != null) {
          HapticFeedback.selectionClick();
          ref.read(canvasProvider.notifier).setActiveColor(c);
        }
        _endEyedropper();
      },
      onPanStart: (d) => _onScreenEyedropperSample(d.globalPosition),
      onPanUpdate: (d) => _onScreenEyedropperSample(d.globalPosition),
      onPanEnd: (_) {
        final c = _eyedropperPreview;
        if (c != null) ref.read(canvasProvider.notifier).setActiveColor(c);
        _endEyedropper();
      },
      child: const SizedBox.expand(),
    );
  }

  void _onScreenEyedropperSample(Offset globalPos) {
    final c = _sampleScreenAt(globalPos);
    if (c == null) return;
    if (_eyedropperPreview?.toARGB32() != c.toARGB32()) {
      HapticFeedback.selectionClick();
      setState(() => _eyedropperPreview = c);
    }
  }

  void _endEyedropper() {
    ref.read(canvasProvider.notifier).setMode(DrawMode.tap);
    _disposeScreenSnap();
    if (_eyedropperPreview != null) {
      setState(() => _eyedropperPreview = null);
    }
  }

  // Snapshot the whole page into a bitmap so the eyedropper can read any pixel.
  Future<void> _captureScreen() async {
    try {
      final boundary =
          _pageKey.currentContext?.findRenderObject() as RenderRepaintBoundary?;
      if (boundary == null) return;
      final ratio = MediaQuery.devicePixelRatioOf(context);
      final img = await boundary.toImage(pixelRatio: ratio);
      final bytes = await img.toByteData(format: ui.ImageByteFormat.rawRgba);
      _screenSnap?.dispose();
      _screenSnap = img;
      _screenSnapBytes = bytes;
      _snapRatio = ratio;
      _snapW = img.width;
      _snapH = img.height;
    } catch (_) {
      // Boundary not painted yet / platform refused — sampling will no-op until
      // the next arm. Never throw into the gesture path.
    }
  }

  void _disposeScreenSnap() {
    _screenSnap?.dispose();
    _screenSnap = null;
    _screenSnapBytes = null;
  }

  // Reads the page snapshot at a GLOBAL screen position. Converts to the page
  // boundary's local space, scales by the capture pixel ratio, and returns the
  // pixel colour. null if outside the snapshot or before it was captured.
  Color? _sampleScreenAt(Offset globalPos) {
    final bytes = _screenSnapBytes;
    final boundary =
        _pageKey.currentContext?.findRenderObject() as RenderRepaintBoundary?;
    if (bytes == null || boundary == null) return null;
    final local = boundary.globalToLocal(globalPos);
    final px = (local.dx * _snapRatio).round();
    final py = (local.dy * _snapRatio).round();
    if (px < 0 || py < 0 || px >= _snapW || py >= _snapH) return null;
    final idx = (py * _snapW + px) * 4;
    if (idx < 0 || idx + 2 >= bytes.lengthInBytes) return null;
    return Color.fromARGB(
        255, bytes.getUint8(idx), bytes.getUint8(idx + 1), bytes.getUint8(idx + 2));
  }

  void _onCanvasTutorialFinish() {
    StorageService.writeBool(StorageService.kTutorialCanvas, true);
  }

  // ─── Kids-friendly AppBar ────────────────────────────────────────────────────

  PreferredSizeWidget _buildAppBar(BuildContext context, ColorScheme cs, L10n l10n) {
    return AppBar(
      automaticallyImplyLeading: false,
      titleSpacing: 0,
      title: Padding(
        padding: const EdgeInsets.only(left: 8),
        child: Row(
          children: [
            IconButton(
              icon: const Icon(Icons.arrow_back_rounded),
              style: IconButton.styleFrom(
                backgroundColor: cs.primary,
                foregroundColor: Colors.white,
                minimumSize: const Size(40, 40),
                padding: const EdgeInsets.all(8),
              ),
              onPressed: () async {
                final ok = await _confirmLeave(context, l10n);
                if (ok && context.mounted) context.pop();
              },
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                _displayLabel,
                style: GoogleFonts.fredoka(fontWeight: FontWeight.w700, fontSize: 16),
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
              ),
            ),
          ],
        ),
      ),
      actions: [
        // Read-aloud toggle: speaks the number the child colors + praise on
        // finish. Off by default; the icon reflects state. Turning it on speaks
        // the praise line immediately so the child hears the voice is working.
        Builder(builder: (_) {
          final on = ref.watch(narrationProvider).value ?? false;
          return IconButton(
            icon: Text(on ? '🔊' : '🔈', style: const TextStyle(fontSize: 19)),
            tooltip: l10n.t(on ? 'narrateOnChip' : 'narrateOffChip'),
            onPressed: () async {
              await ref.read(narrationProvider.notifier).toggle();
              if (ref.read(narrationProvider).value ?? false) {
                final locale =
                    ref.read(l10nProvider).locale;
                ref
                    .read(narrationProvider.notifier)
                    .speak(l10n.t('narratePraise'), locale);
              }
            },
          );
        }),
        // Report this AI picture (Play AI-Generated Content policy): always on
        // the coloring screen so a child or parent can flag it in-app.
        Builder(builder: (_) {
          final ready = ref.watch(canvasProvider).isReady;
          final done = _reported.contains(_reportKey());
          return IconButton(
            key: const ValueKey('report_picture_btn'),
            icon: Text(done ? '✅' : '🚩', style: const TextStyle(fontSize: 19)),
            tooltip: l10n.t('reportPictureBtn'),
            onPressed: ready && !_isGenerating ? _reportPicture : null,
          );
        }),
        Builder(builder: (_) {
          // Empty subject = just refused (words cleared): 🎲 would resend
          // nothing. An emoji ignores IconButton's disabled colour, so dim it.
          final canRegen = !_isGenerating && _subject.isNotEmpty;
          return IconButton(
            key: const ValueKey('regen-dice'),
            icon: Opacity(
              opacity: canRegen ? 1 : 0.4,
              child: const Text('🎲', style: TextStyle(fontSize: 20)),
            ),
            tooltip: l10n.t('regenBtn'),
            onPressed: canRegen ? () => _generate(again: true) : null,
          );
        }),
        const SizedBox(width: 4),
      ],
    );
  }

  // ─── Portrait layout ────────────────────────────────────────────────────────

  Widget _buildPortrait(BuildContext context, CanvasState canvas,
      SettingsState? settings, L10n l10n) {
    final hasContent = canvas.hasImage || canvas.isReady;
    return Column(
      children: [
        Expanded(
          child: Stack(
            children: [
              _buildCanvasArea(context, canvas),
              if (_hintVisible && canvas.isReady)
                Positioned(
                  top: 0, left: 0, right: 0,
                  child: _buildHintBanner(context, l10n),
                ),
              if (_eyedropperPreview != null)
                Positioned(
                  top: 12, left: 0, right: 0,
                  child: _buildEyedropperPreview(context, l10n),
                ),
              if (_isPreloading)
                Positioned.fill(
                  child: LalaLoadingOverlay(
                    message: l10n.t('communityLoadingLb'),
                  ),
                ),
              if (!_isPreloading && (_isGenerating || (canvas.isProcessing && widget.args.source != 'explore')))
                Positioned.fill(
                  child: LalaLoadingOverlay(
                    message: l10n.t('generating',
                        {'subject': _displayLabel}),
                  ),
                ),
              _buildProgressPill(context, canvas),
              _buildNudge(context, canvas),
              _buildAutofillButton(context, canvas, l10n),
              if (_errorMsg != null)
                Positioned.fill(child: _buildError(context, l10n)),
            ],
          ),
        ),
        if (_challengeReady(canvas)) _buildChallengeStrip(l10n),
        if (hasContent) _buildDrawingPanel(context, canvas, settings, l10n),
        if (hasContent) _buildActionBar(context, canvas, l10n),
        SizedBox(height: MediaQuery.paddingOf(context).bottom),
      ],
    );
  }

  // ─── Landscape layout ───────────────────────────────────────────────────────

  Widget _buildLandscape(BuildContext context, CanvasState canvas,
      SettingsState? settings, L10n l10n) {
    final hasContent = canvas.hasImage || canvas.isReady;
    return Row(
      children: [
        Expanded(
          child: Column(
            children: [
              Expanded(
                child: Stack(
                  children: [
                    _buildCanvasArea(context, canvas),
                    if (_hintVisible && canvas.isReady)
                      Positioned(
                          top: 0, left: 0, right: 0,
                          child: _buildHintBanner(context, l10n)),
                    if (_eyedropperPreview != null)
                      Positioned(
                          top: 12, left: 0, right: 0,
                          child: _buildEyedropperPreview(context, l10n)),
                    if (_isPreloading)
                      Positioned.fill(
                          child: LalaLoadingOverlay(
                              message: l10n.t('communityLoadingLb'))),
                    if (!_isPreloading && (_isGenerating || (canvas.isProcessing && widget.args.source != 'explore')))
                      Positioned.fill(
                          child: LalaLoadingOverlay(
                              message: l10n.t('generating',
                                  {'subject': _displayLabel}))),
                    _buildProgressPill(context, canvas),
                    _buildNudge(context, canvas),
                    _buildAutofillButton(context, canvas, l10n),
                    if (_errorMsg != null)
                      Positioned.fill(child: _buildError(context, l10n)),
                  ],
                ),
              ),
              if (_challengeReady(canvas))
                _buildChallengeStrip(l10n, compact: true),
              if (hasContent) _buildActionBar(context, canvas, l10n),
              SizedBox(height: MediaQuery.paddingOf(context).bottom),
            ],
          ),
        ),
        if (hasContent) _buildDrawingSidebar(context, canvas, settings, l10n),
      ],
    );
  }

  // ─── Challenge strip ─────────────────────────────────────────────────────────
  // Same gate as the toolbar 🏆 Challenge button: a challenge link needs the
  // picture's seed or its stored image (library pictures have no seed), and the
  // picture must be ready to colour.
  bool _challengeReady(CanvasState canvas) =>
      canBuildChallenge(seed: _currentSeed, imageUrl: _imageUrl) && canvas.isReady;

  Widget _buildChallengeStrip(L10n l10n, {bool compact = false}) =>
      ChallengeStrip(
        hint: l10n.t('challengeHint'),
        shareLabel: l10n.t('challengeShare'),
        onShare: _showChallengeDialog,
        compact: compact,
      );

  // ─── Canvas area ─────────────────────────────────────────────────────────────

  Widget _buildCanvasArea(BuildContext context, CanvasState canvas) {
    final cs = Theme.of(context).colorScheme;
    final l10n = ref.read(l10nProvider);
    return LalaShowcase(
      showcaseKey: _scCanvas,
      title: l10n.t('tipCanvasTitle'),
      description: l10n.t('tipCanvasBody'),
      child: Container(
        color: cs.surfaceContainerLow,
        child: canvas.hasImage
            ? _buildZoomableCanvas(context, canvas)
            : const SizedBox.expand(),
      ),
    );
  }

  Widget _buildZoomableCanvas(BuildContext context, CanvasState canvas) {
    // Lock pan/zoom while tapping, painting, drawing OR eyedropping. With pan
    // enabled the InteractiveViewer's ScaleGestureRecognizer enters the gesture
    // arena and can swallow the tap before the child GestureDetector's
    // TapGestureRecognizer fires — identical to the eyedropper "tap was
    // swallowed entirely" fix already applied. Tap/fill mode also needs pan
    // locked so every finger-down resolves as a fill, not a pan attempt.
    // Zooming is still available via the +/− buttons in the action bar.
    final lockGestures = canvas.mode == DrawMode.tap ||
        canvas.mode == DrawMode.paint ||
        canvas.mode == DrawMode.pencil ||
        canvas.mode == DrawMode.eyedropper;
    return InteractiveViewer(
      transformationController: _transformCtrl,
      panEnabled: !lockGestures,
      scaleEnabled: !lockGestures,
      minScale: 0.5,
      maxScale: 6.0,
      boundaryMargin: const EdgeInsets.all(40),
      child: _buildInteractiveCanvas(context, canvas),
    );
  }

  // Canvas-local centre of the current "Tap here!" target (null = no hint).
  Offset? _hintCenter;

  Offset? _hintCenterFor(CanvasState canvas, Size size) {
    final d = canvas.detection;
    final target = canvas.firstFillHint;
    if (d == null || target == null) return null;
    final rect = fitImageRect(
        d.width.toDouble(), d.height.toDouble(), size.width, size.height);
    return Offset(rect.left + target.centroid.dx * rect.width / d.width,
        rect.top + target.centroid.dy * rect.height / d.height);
  }

  Widget _buildInteractiveCanvas(BuildContext context, CanvasState canvas) {
    return LayoutBuilder(builder: (ctx, constraints) {
      final size = Size(constraints.maxWidth, constraints.maxHeight);
      _canvasSize = size;
      final showHint = canvas.isReady && !_firstFillDone && !_isGenerating;
      _hintCenter = showHint ? _hintCenterFor(canvas, size) : null;
      final hintAt = _hintCenter;
      final sparkleAt = _sparkleAt;
      return Stack(
        clipBehavior: Clip.none,
        children: [
          Listener(
            onPointerDown: (e) => _lastPressLocal = e.localPosition,
            child: _buildGestureCanvas(canvas, size),
          ),
          if (hintAt != null)
            Positioned.fill(
              child: TapHereHint(
                key: const ValueKey('tap-here-hint'),
                center: hintAt,
                area: size,
                label: ref.read(l10nProvider).t('tapHere'),
              ),
            ),
          if (sparkleAt != null)
            Positioned.fill(
              child: FirstFillSparkle(
                key: ValueKey('first-fill-sparkle-$_sparkleSeq'),
                center: sparkleAt,
                onDone: () {
                  if (mounted) setState(() => _sparkleAt = null);
                },
              ),
            ),
          for (final e in _autoSparkles.entries)
            Positioned.fill(
              child: FirstFillSparkle(
                key: ValueKey('autofill-sparkle-${e.key}'),
                center: e.value,
                onDone: () {
                  if (mounted) setState(() => _autoSparkles.remove(e.key));
                },
              ),
            ),
        ],
      );
    });
  }

  Widget _buildGestureCanvas(CanvasState canvas, Size size) {
    return Builder(builder: (ctx) {
      return GestureDetector(
        // A tap fills in BOTH tap and paint modes (and samples in eyedropper).
        // Paint mode used to react only to drags, so after the eraser forced
        // paint mode a single tap did nothing — users reported "it takes several
        // taps to colour". Treating a tap as a zero-length paint makes a single
        // tap always fill the region under the finger.
        onTapUp: (canvas.mode == DrawMode.tap ||
                canvas.mode == DrawMode.paint ||
                canvas.mode == DrawMode.eyedropper)
            ? (d) => _onCanvasTap(d.localPosition, size)
            : null,
        onPanStart: canvas.mode == DrawMode.paint
            ? (d) => _onPanUpdate(d.localPosition, size)
            : canvas.mode == DrawMode.pencil
                ? (d) => ref.read(canvasProvider.notifier).beginStroke(
                      d.localPosition,
                      canvasSize: size,
                      assist: maskAssistFor(
                          ref.read(settingsProvider).value?.difficulty),
                    )
                : canvas.mode == DrawMode.eyedropper
                    ? (d) => _onEyedropperSample(d.localPosition, size)
                    : null,
        onPanUpdate: canvas.mode == DrawMode.paint
            ? (d) => _onPanUpdate(d.localPosition, size)
            : canvas.mode == DrawMode.pencil
                ? (d) => ref
                    .read(canvasProvider.notifier)
                    .continueStroke(d.localPosition)
                : canvas.mode == DrawMode.eyedropper
                    ? (d) => _onEyedropperSample(d.localPosition, size)
                    : null,
        onPanEnd: canvas.mode == DrawMode.eyedropper
            ? (_) => _commitEyedropper()
            : canvas.mode != DrawMode.tap
                ? (_) => ref.read(canvasProvider.notifier).endStroke(size)
                : null,
        child: RepaintBoundary(
          key: _canvasKey,
          child: CustomPaint(
            size: size,
            painter: CanvasPainter(canvas),
          ),
        ),
      );
    });
  }

  void _onCanvasTap(Offset pos, Size size) {
    final canvas = ref.read(canvasProvider);
    if (canvas.mode == DrawMode.eyedropper) {
      final c = ref.read(canvasProvider.notifier).colorAtOffset(pos, size);
      if (c != null) {
        HapticFeedback.selectionClick();
        ref.read(canvasProvider.notifier).setActiveColor(c);
      }
      // Sample once, then return to TAP mode so the very next tap applies the
      // picked colour to a region (paint mode would need a drag).
      ref.read(canvasProvider.notifier).setMode(DrawMode.tap);
      if (_eyedropperPreview != null) setState(() => _eyedropperPreview = null);
      return;
    }
    _onTap(pos, size);
  }

  // Eyedropper drag: live-sample the colour under the finger and show it in a
  // floating preview pill so the child can SEE the colour before committing.
  void _onEyedropperSample(Offset pos, Size size) {
    final c = ref.read(canvasProvider.notifier).colorAtOffset(pos, size);
    if (c == null) return;
    if (_eyedropperPreview?.toARGB32() != c.toARGB32()) {
      HapticFeedback.selectionClick();
      setState(() => _eyedropperPreview = c);
    }
  }

  // Release after dragging the eyedropper: adopt the previewed colour and return
  // to tap-to-fill so the next tap paints with it.
  void _commitEyedropper() {
    final c = _eyedropperPreview;
    if (c != null) {
      ref.read(canvasProvider.notifier).setActiveColor(c);
    }
    ref.read(canvasProvider.notifier).setMode(DrawMode.tap);
    setState(() => _eyedropperPreview = null);
  }

  void _onTap(Offset pos, Size size) {
    if (_autofilling) return; // "Fill the rest" is colouring — let it finish
    final notifier = ref.read(canvasProvider.notifier);
    // The eraser (transparent active colour) must clear WHATEVER is under the
    // finger — both region fills and freehand pencil/doodle strokes. Region
    // erase happens via fillRegion below; stroke erase is handled here. Without
    // this, the eraser only removed fills and left doodles behind (reported bug).
    if (ref.read(canvasProvider).activeColor == Colors.transparent) {
      notifier.eraseStrokesAt(pos);
    }
    final regionId = notifier.regionAtOffset(pos, size);
    if (regionId != null) {
      final bgId = ref.read(canvasProvider).detection?.backgroundRegionId;
      if (regionId == bgId) {
        notifier.floodFillAt(pos, size);
      } else {
        HapticFeedback.lightImpact();
        notifier.fillRegion(regionId);
        _narrateRegion(regionId);
      }
    }
  }

  // Read-aloud the number the child just tapped (color-by-number reinforcement).
  // No-op unless narration is enabled. Spoken only on discrete taps, never on
  // drag-paint, so dragging across regions doesn't queue a backlog of numbers.
  void _narrateRegion(int regionId) {
    final pi = ref.read(canvasProvider).detection?.regionPaletteIndex[regionId];
    if (pi == null) return; // numberless / free-fill region — nothing to read
    final locale = ref.read(l10nProvider).locale;
    ref.read(narrationProvider.notifier).speak('${pi + 1}', locale);
  }

  void _onPanUpdate(Offset pos, Size size) {
    final notifier = ref.read(canvasProvider.notifier);
    // Dragging the eraser rubs out strokes along the path as well as fills.
    if (ref.read(canvasProvider).activeColor == Colors.transparent) {
      notifier.eraseStrokesAt(pos);
    }
    final regionId = notifier.regionAtOffset(pos, size);
    if (regionId != null) {
      final bgId = ref.read(canvasProvider).detection?.backgroundRegionId;
      if (regionId != bgId) {
        notifier.fillRegion(regionId);
      }
      // Background region: skip BFS fill on pan (tap-only for perf)
    }
  }

  void _zoomBy(double factor) {
    final current = _transformCtrl.value;
    final currentScale = current.getMaxScaleOnAxis();
    final newScale = (currentScale * factor).clamp(0.5, 6.0);
    if ((newScale - currentScale).abs() < 0.001) return;
    final actualFactor = newScale / currentScale;
    _transformCtrl.value = current.clone()
      ..scaleByVector3(Vector3(actualFactor, actualFactor, 1.0));
  }

  void _resetZoom() => _transformCtrl.value = Matrix4.identity();

  // ─── Hint banner ─────────────────────────────────────────────────────────────

  Widget _buildHintBanner(BuildContext context, L10n l10n) {
    final cs = Theme.of(context).colorScheme;
    return GestureDetector(
      onTap: () => setState(() => _hintVisible = false),
      child: Container(
        margin: const EdgeInsets.all(8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: cs.primaryContainer,
          borderRadius: BorderRadius.circular(12),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.08),
              blurRadius: 6,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                l10n.t('coloringHint'),
                style: GoogleFonts.nunito(
                    fontSize: 13, color: cs.onPrimaryContainer),
              ),
            ),
            Icon(Icons.close_rounded,
                size: 16, color: cs.onPrimaryContainer),
          ],
        ),
      ),
    );
  }

  // ─── Eyedropper live preview pill ────────────────────────────────────────────

  Widget _buildEyedropperPreview(BuildContext context, L10n l10n) {
    final c = _eyedropperPreview!;
    final hex = '#${c.toARGB32().toRadixString(16).substring(2).toUpperCase()}';
    return Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: Colors.black.withValues(alpha: 0.78),
          borderRadius: BorderRadius.circular(50),
          boxShadow: [
            BoxShadow(
                color: Colors.black.withValues(alpha: 0.25),
                blurRadius: 10,
                offset: const Offset(0, 3)),
          ],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.colorize_rounded, color: Colors.white, size: 18),
            const SizedBox(width: 8),
            Container(
              width: 26,
              height: 26,
              decoration: BoxDecoration(
                color: c,
                shape: BoxShape.circle,
                border: Border.all(color: Colors.white, width: 2),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              hex,
              style: GoogleFonts.nunito(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                fontSize: 13,
              ),
            ),
          ],
        ),
      ),
    );
  }

  // ─── Action bar (zoom + utilities) ──────────────────────────────────────────

  Widget _buildActionBar(BuildContext context, CanvasState canvas, L10n l10n) {
    final cs = Theme.of(context).colorScheme;

    return Container(
      height: 56,
      decoration: BoxDecoration(
        color: cs.surface,
        border: Border(top: BorderSide(color: cs.outlineVariant, width: 0.5)),
        boxShadow: [
          BoxShadow(
              color: Colors.black.withValues(alpha: 0.04),
              blurRadius: 8,
              offset: const Offset(0, -2)),
        ],
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            // Manual "I'm finished!" — always available in free-colour mode so a
            // child can claim their reward whenever they feel done (the most
            // reliable + most motivating "done" signal for uneven/pencil work).
            // Hidden in guided colour-by-number, where finishing is the strict
            // all-numbers-placed event.
            if (canvas.isReady && (canvas.isFreeMode || !canvas.showNumbers)) ...[
              _FinishBtn(
                label: l10n.t('finishBtn'),
                enabled: canvas.hasMeaningfulProgress && !_celebrationShown,
                onTap: () => _onFinishPressed(canvas),
              ),
              const SizedBox(width: 16),
              Container(width: 1, height: 28, color: cs.outlineVariant),
              const SizedBox(width: 16),
            ],
            _ActionBtn(label: l10n.t('zoomIn'), onTap: () => _zoomBy(1.4)),
            const SizedBox(width: 8),
            _ActionBtn(label: l10n.t('zoomOut'), onTap: () => _zoomBy(1 / 1.4)),
            const SizedBox(width: 8),
            _ActionBtn(label: l10n.t('zoomReset'), onTap: _resetZoom),
            const SizedBox(width: 16),
            Container(width: 1, height: 28, color: cs.outlineVariant),
            const SizedBox(width: 16),
            _ActionBtn(
              label: l10n.t('printBtn'),
              onTap: canvas.isReady ? () => _printArtwork(canvas) : null,
            ),
            const SizedBox(width: 8),
            LalaShowcase(
              showcaseKey: _scSave,
              title: l10n.t('tipSaveTitle'),
              description: l10n.t('tipSaveBody'),
              child: _ActionBtn(
                label: l10n.t('saveBtn'),
                onTap: canvas.isReady ? () => _saveArtwork(canvas) : null,
              ),
            ),
            const SizedBox(width: 8),
            _ActionBtn(
              label: l10n.t('shareArtBtn'),
              onTap: canvas.isReady ? () => _shareArtwork(canvas) : null,
            ),
            const SizedBox(width: 8),
            _ActionBtn(
              label: l10n.t('communityShareBtn'),
              onTap: canvas.isReady ? () => _shareToCommunity(canvas) : null,
            ),
            const SizedBox(width: 8),
            _ActionBtn(
              label: l10n.t('challengeBtn'),
              onTap: _challengeReady(canvas)
                  ? _showChallengeDialog
                  : null,
            ),
          ],
        ),
      ),
    );
  }

  // ─── Drawing panel (portrait) ────────────────────────────────────────────────

  Widget _buildDrawingPanel(BuildContext context, CanvasState canvas,
      SettingsState? settings, L10n l10n) {
    final cs = Theme.of(context).colorScheme;
    final mode = canvas.mode;
    final isEraser = canvas.activeColor == Colors.transparent;

    return Container(
      decoration: BoxDecoration(
        color: cs.surface,
        border: Border(top: BorderSide(color: cs.outlineVariant, width: 0.5)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Row 1: Mode buttons. A Wrap (not a Row of Expanded) so each button
          // keeps a readable natural width and the set flows onto a second line
          // when the localized labels don't all fit — instead of squeezing the
          // text until it wraps vertically inside each button.
          LalaShowcase(
            showcaseKey: _scModes,
            title: l10n.t('tipModesTitle'),
            description: l10n.t('tipModesBody'),
            child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 4),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.center,
              children: [
                _ActionBtn(
                  label: l10n.t('tapModeBtn'),
                  active: mode == DrawMode.tap && !isEraser,
                  onTap: () {
                    ref.read(canvasProvider.notifier).setMode(DrawMode.tap);
                    if (isEraser) {
                      final colors = _getPaletteColors(
                          settings?.palette ?? 'classic', settings?.colorCount ?? 12);
                      if (colors.isNotEmpty) {
                        ref.read(canvasProvider.notifier).setActiveColor(colors.first);
                      }
                    }
                  },
                ),
                _ActionBtn(
                  label: l10n.t('paintModeBtn'),
                  active: mode == DrawMode.paint && !isEraser,
                  onTap: () =>
                      ref.read(canvasProvider.notifier).setMode(DrawMode.paint),
                ),
                _ActionBtn(
                  label: l10n.t('pencilBtn'),
                  active: mode == DrawMode.pencil,
                  onTap: () => _onPencilTap(mode),
                ),
                _ActionBtn(
                  label: l10n.t('eraserBtn'),
                  active: isEraser,
                  onTap: () {
                    HapticFeedback.selectionClick();
                    ref.read(canvasProvider.notifier)
                        .setActiveColor(Colors.transparent);
                    ref.read(canvasProvider.notifier)
                        .setMode(DrawMode.paint);
                  },
                ),
                _ActionBtn(
                  label: l10n.t('undoBtn'),
                  onTap: canvas.undoStack.isEmpty
                      ? null
                      : () => ref.read(canvasProvider.notifier).undo(),
                ),
              ],
            ),
          ),
          ),
          // Row 2: Numbers toggle + Go free. In free mode the Numbers button
          // returns to guided coloring (reversible, mirrors the web app).
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
            child: Row(
              children: [
                _ActionBtn(
                  // In free mode this button returns to numbered coloring, so label
                  // it with the noun ("Numbers") not the ON/OFF toggle state.
                  label: canvas.isFreeMode
                      ? '🔢 ${l10n.t("numbersLabel")}'
                      : (canvas.showNumbers
                          ? '🔢 ${l10n.t("numbersOn")}'
                          : '🔡 ${l10n.t("numbersOff")}'),
                  active: !canvas.isFreeMode && canvas.showNumbers,
                  onTap: () => canvas.isFreeMode
                      ? ref.read(canvasProvider.notifier).exitFreeMode()
                      : ref.read(canvasProvider.notifier).toggleNumbers(),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: canvas.isFreeMode
                      ? const SizedBox.shrink()
                      : _ActionBtn(
                          label: l10n.t('goFreeBtn'),
                          onTap: () => _onGoFree(context, canvas, l10n),
                        ),
                ),
              ],
            ),
          ),
          // Row 3: Color section — swatches (guided) or HSV picker (free)
          LalaShowcase(
            showcaseKey: _scColors,
            title: l10n.t('tipColorsTitle'),
            description: l10n.t('tipColorsBody'),
            child: canvas.isFreeMode
                ? _buildFreeColorRow(context, canvas, l10n)
                : _buildColorSwatches(context, canvas, settings, swatch: 40),
          ),
        ],
      ),
    );
  }

  // ─── Drawing sidebar (landscape) ─────────────────────────────────────────────

  Widget _buildDrawingSidebar(BuildContext context, CanvasState canvas,
      SettingsState? settings, L10n l10n) {
    final cs = Theme.of(context).colorScheme;
    final mode = canvas.mode;
    final isEraser = canvas.activeColor == Colors.transparent;

    // Width scales with the screen (relative, not a fixed 128px) so the German
    // labels ("Freihand", "Rückgängig", …) have room instead of truncating.
    // Tablets get a wider sidebar so the palette isn't a cramped speck-grid.
    final isTablet = MediaQuery.sizeOf(context).shortestSide >= 600;
    final sidebarW = isTablet
        ? 252.0
        : (MediaQuery.sizeOf(context).width * 0.20).clamp(140.0, 184.0);

    return Container(
      width: sidebarW,
      decoration: BoxDecoration(
        color: cs.surface,
        border: Border(left: BorderSide(color: cs.outlineVariant, width: 0.5)),
      ),
      child: Column(
        children: [
          // Mode buttons
          LalaShowcase(
            showcaseKey: _scModes,
            title: l10n.t('tipModesTitle'),
            description: l10n.t('tipModesBody'),
            child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 10, 8, 8),
            child: Column(
              children: [
                Row(
                  children: [
                    Expanded(
                      child: _SidebarBtn(
                        label: l10n.t('tapModeBtn'),
                        active: mode == DrawMode.tap && !isEraser,
                        onTap: () {
                          ref.read(canvasProvider.notifier).setMode(DrawMode.tap);
                          if (isEraser) {
                            final colors = _getPaletteColors(
                                settings?.palette ?? 'classic',
                                settings?.colorCount ?? 12);
                            if (colors.isNotEmpty) {
                              ref.read(canvasProvider.notifier)
                                  .setActiveColor(colors.first);
                            }
                          }
                        },
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: _SidebarBtn(
                        label: l10n.t('paintModeBtn'),
                        active: mode == DrawMode.paint && !isEraser,
                        onTap: () =>
                            ref.read(canvasProvider.notifier).setMode(DrawMode.paint),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: _SidebarBtn(
                        label: l10n.t('pencilBtn'),
                        active: mode == DrawMode.pencil,
                        onTap: () => _onPencilTap(mode),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: _SidebarBtn(
                        label: l10n.t('eraserBtn'),
                        active: isEraser,
                        onTap: () {
                          HapticFeedback.selectionClick();
                          ref.read(canvasProvider.notifier)
                              .setActiveColor(Colors.transparent);
                          ref.read(canvasProvider.notifier)
                              .setMode(DrawMode.paint);
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                SizedBox(
                  width: double.infinity,
                  child: _SidebarBtn(
                    label: l10n.t('undoBtn'),
                    onTap: canvas.undoStack.isEmpty
                        ? null
                        : () => ref.read(canvasProvider.notifier).undo(),
                  ),
                ),
                // Numbers + Go free. In free mode the Numbers button returns to
                // guided coloring (reversible, mirrors the web app).
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: _SidebarBtn(
                        label: canvas.isFreeMode
                            ? '🔢'
                            : (canvas.showNumbers ? '🔢' : '🔡'),
                        active: !canvas.isFreeMode && canvas.showNumbers,
                        onTap: () => canvas.isFreeMode
                            ? ref.read(canvasProvider.notifier).exitFreeMode()
                            : ref.read(canvasProvider.notifier).toggleNumbers(),
                      ),
                    ),
                    if (!canvas.isFreeMode) ...[
                      const SizedBox(width: 6),
                      Expanded(
                        child: _SidebarBtn(
                          label: l10n.t('goFreeBtn'),
                          onTap: () => _onGoFree(context, canvas, l10n),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
          ),
          Divider(height: 1, thickness: 0.5, color: cs.outlineVariant),
          // Color section
          if (canvas.isFreeMode)
            LalaShowcase(
              showcaseKey: _scColors,
              title: l10n.t('tipColorsTitle'),
              description: l10n.t('tipColorsBody'),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(8, 10, 8, 10),
                child: Column(
                  children: [
                    _buildSidebarColorPicker(context, canvas, l10n),
                    const SizedBox(height: 8),
                    SizedBox(
                      width: double.infinity,
                      child:
                          _buildEyedropperBtn(context, canvas, l10n, size: 48),
                    ),
                  ],
                ),
              ),
            )
          else
            Expanded(
              child: LalaShowcase(
                showcaseKey: _scColors,
                title: l10n.t('tipColorsTitle'),
                description: l10n.t('tipColorsBody'),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(8, 10, 8, 10),
                  child: _buildColorSwatches(context, canvas, settings,
                      swatch: isTablet ? 56 : 44),
                ),
              ),
            ),
        ],
      ),
    );
  }

  // ─── Color swatches helper ────────────────────────────────────────────────────

  Widget _buildColorSwatches(BuildContext context, CanvasState canvas,
      SettingsState? settings, {required double swatch}) {
    final colors = _getPaletteColors(
        settings?.palette ?? 'classic', settings?.colorCount ?? 12);
    final hintColor = canvas.hintColor;
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      alignment: WrapAlignment.center,
      children: [
        for (final color in colors)
          LalaColorSwatch(
            color: color,
            size: swatch,
            active: canvas.activeColor == color,
            pulse: hintColor != null && hintColor == color,
            onTap: () {
              final n = ref.read(canvasProvider.notifier);
              n.setActiveColor(color);
              // Picking a swatch while the eyedropper is armed cancels it back
              // to tap-to-fill so the next tap colours a region.
              if (ref.read(canvasProvider).mode == DrawMode.eyedropper) {
                n.setMode(DrawMode.tap);
              }
            },
          ),
      ],
    );
  }

  // ─── Free mode color picker (portrait row) ───────────────────────────────────

  Widget _buildFreeColorRow(BuildContext context, CanvasState canvas, L10n l10n) {
    final currentColor = canvas.activeColor == Colors.transparent
        ? const Color(0xFFFF4757)
        : canvas.activeColor;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
      child: Row(
        children: [
          Expanded(
            child: GestureDetector(
              onTap: () => _showColorPickerDialog(context, canvas, l10n),
              child: Container(
                height: 52,
                decoration: BoxDecoration(
                  color: currentColor,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: [
                    BoxShadow(
                      color: currentColor.withValues(alpha: 0.35),
                      blurRadius: 12,
                      offset: const Offset(0, 4),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Text('🎨', style: TextStyle(fontSize: 22)),
                    const SizedBox(width: 8),
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          l10n.t('pickColorBtn'),
                          maxLines: 1,
                          style: GoogleFonts.fredoka(
                            color: _isLight(currentColor)
                                ? Colors.black87
                                : Colors.white,
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          _buildEyedropperBtn(context, canvas, l10n, size: 52),
        ],
      ),
    );
  }

  // Eyedropper: arms sample-from-canvas mode. Active until the next canvas tap,
  // which sets the picked colour and returns to painting.
  Widget _buildEyedropperBtn(
      BuildContext context, CanvasState canvas, L10n l10n,
      {required double size}) {
    final cs = Theme.of(context).colorScheme;
    final active = canvas.mode == DrawMode.eyedropper;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        ref.read(canvasProvider.notifier).setMode(DrawMode.eyedropper);
        // Snapshot the page on the NEXT frame (after the overlay mounts but
        // before the preview pill paints) so the dropper can read any pixel.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _captureScreen();
        });
        ScaffoldMessenger.of(context)
          ..clearSnackBars()
          ..showSnackBar(SnackBar(
            content: Text(l10n.t('eyedropperHint'), style: GoogleFonts.nunito()),
            duration: const Duration(seconds: 2),
          ));
      },
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          color: active ? cs.primaryContainer : cs.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: active ? cs.primary : cs.outlineVariant,
            width: active ? 2 : 1,
          ),
        ),
        child: Icon(
          Icons.colorize_rounded,
          color: active ? cs.onPrimaryContainer : cs.onSurface,
          size: size * 0.5,
        ),
      ),
    );
  }

  // ─── Free mode color picker (landscape sidebar) ───────────────────────────────

  Widget _buildSidebarColorPicker(BuildContext context, CanvasState canvas, L10n l10n) {
    final currentColor = canvas.activeColor == Colors.transparent
        ? const Color(0xFFFF4757)
        : canvas.activeColor;
    return GestureDetector(
      onTap: () => _showColorPickerDialog(context, canvas, l10n),
      child: Container(
        height: 60,
        decoration: BoxDecoration(
          color: currentColor,
          borderRadius: BorderRadius.circular(14),
          boxShadow: [
            BoxShadow(
              color: currentColor.withValues(alpha: 0.35),
              blurRadius: 10,
              offset: const Offset(0, 3),
            ),
          ],
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Text('🎨', style: TextStyle(fontSize: 20)),
            Text(
              l10n.t('pickColorBtn'),
              style: GoogleFonts.fredoka(
                color: _isLight(currentColor) ? Colors.black87 : Colors.white,
                fontSize: 10,
                fontWeight: FontWeight.w700,
              ),
              textAlign: TextAlign.center,
              maxLines: 2,
            ),
          ],
        ),
      ),
    );
  }

  // ─── Error state ─────────────────────────────────────────────────────────────

  /// Coloured / counted areas of [canvas] — the same areas completion judges.
  _Progress _progressFor(CanvasState canvas) {
    if (!identical(canvas, _progressOf) || _progress == null) {
      _progressOf = canvas;
      _progress = _Progress(
        done: canvas.colouredTargetCount,
        total: canvas.regionColorMap.length,
        started: canvas.hasMeaningfulProgress,
      );
    }
    return _progress!;
  }

  void _resetFinishHelpers() {
    _nudgeTimer?.cancel();
    _nudgesShown.clear();
    _nudgeKey = null;
    _autofilling = false;
    _autofillUsed = false;
    _autoSparkles.clear();
  }

  /// Highest milestone reached that wasn't shown yet for this picture — one at a
  /// time, so a jump from 20 % to 60 % shows "Halfway", not both (web parity).
  void _maybeNudge(CanvasState canvas) {
    final total = canvas.regionColorMap.length;
    if (total == 0 || !canvas.hasMeaningfulProgress) return;
    final done = canvas.colouredTargetCount.clamp(0, total);
    if (done >= total || canvas.isComplete) return;
    final ratio = done / total;
    for (final (at, key) in _nudges) {
      if (ratio < at) continue;
      if (_nudgesShown.contains(key)) return;
      for (final (at2, key2) in _nudges) {
        if (at2 <= at) _nudgesShown.add(key2);
      }
      final l10n = ref.read(l10nProvider);
      _nudgeTimer?.cancel();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        setState(() => _nudgeKey = key);
        ref.read(narrationProvider.notifier).speak(l10n.t(key), l10n.locale);
        _nudgeTimer = Timer(const Duration(milliseconds: 3200), () {
          if (mounted) setState(() => _nudgeKey = null);
        });
      });
      return;
    }
  }

  double _ratio(CanvasState canvas) {
    final total = canvas.regionColorMap.length;
    if (total == 0) return 0;
    return canvas.colouredTargetCount.clamp(0, total) / total;
  }

  /// "Halfway! Almost there 💪" — above the progress pill, a few seconds.
  Widget _buildNudge(BuildContext context, CanvasState canvas) {
    final key = _nudgeKey;
    if (key == null || !canvas.isReady || _celebrationShown || _errorMsg != null) {
      return const SizedBox.shrink();
    }
    final l10n = ref.read(l10nProvider);
    return Positioned(
      left: 8,
      right: 8,
      bottom: 44,
      child: IgnorePointer(
        child: Align(
          alignment: Alignment.bottomLeft,
          child: TweenAnimationBuilder<double>(
            key: ValueKey('nudge-$key'),
            tween: Tween(begin: 0.6, end: 1),
            duration: const Duration(milliseconds: 320),
            curve: Curves.elasticOut,
            builder: (_, v, child) => Transform.scale(
                scale: v, alignment: Alignment.bottomLeft, child: child),
            child: Container(
              key: const ValueKey('color-nudge'),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFFFFF4D6),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFFFC94D), width: 1.5),
                boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.12), blurRadius: 10, offset: const Offset(0, 3))],
              ),
              child: Text(
                l10n.t(key),
                style: GoogleFonts.fredoka(
                    fontSize: 15, fontWeight: FontWeight.w700, color: const Color(0xFF5A3E00)),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// "✨ Fill the rest" from 75 % — bottom-right of the canvas.
  Widget _buildAutofillButton(BuildContext context, CanvasState canvas, L10n l10n) {
    if (!canvas.isReady || _celebrationShown || _autofilling || _isGenerating ||
        _errorMsg != null || canvas.isComplete || !canvas.hasMeaningfulProgress ||
        _ratio(canvas) < _autofillAt) {
      return const SizedBox.shrink();
    }
    return Positioned(
      right: 8,
      bottom: 8,
      child: FilledButton(
        key: const ValueKey('autofill-btn'),
        style: FilledButton.styleFrom(
          backgroundColor: const Color(0xFF7C5CFF),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          minimumSize: const Size(0, 40),
          shape: const StadiumBorder(),
          elevation: 3,
        ),
        onPressed: _autofillRest,
        child: Text(l10n.t('autofillBtn'),
            style: GoogleFonts.fredoka(fontSize: 15, fontWeight: FontWeight.w700)),
      ),
    );
  }

  Future<void> _autofillRest() async {
    final canvas = ref.read(canvasProvider);
    if (_autofilling || _celebrationShown || !canvas.isReady) return;
    final settings = ref.read(settingsProvider).value;
    final palette = _getPaletteColors(settings?.palette ?? 'classic', settings?.colorCount ?? 12);
    HapticFeedback.mediumImpact();
    _nudgeTimer?.cancel();
    setState(() {
      _autofilling = true;
      _autofillUsed = true;
      _nudgeKey = null;
    });
    final d = canvas.detection;
    final n = canvas.missingTargets.length;
    try {
      await ref.read(canvasProvider.notifier).autofillRest(
        freePalette: palette,
        step: Duration(milliseconds: (1200 / (n == 0 ? 1 : n)).round().clamp(20, 90)),
        onEach: (id) {
          final size = _canvasSize;
          if (!mounted || d == null || size == null) return;
          Region? r;
          for (final x in d.regions) {
            if (x.id == id) { r = x; break; }
          }
          if (r == null) return;
          final rect = fitImageRect(d.width.toDouble(), d.height.toDouble(), size.width, size.height);
          final at = Offset(rect.left + r.centroid.dx * rect.width / d.width,
              rect.top + r.centroid.dy * rect.height / d.height);
          setState(() => _autoSparkles[++_autoSparkleSeq] = at);
        },
      );
    } finally {
      if (mounted) setState(() => _autofilling = false);
    }
    // Free mode celebrates at ~90 %; colour-by-number at 100 %. Both are reached
    // now, and the listener fires the celebration — unless it was already
    // complete before (nothing missing), then finish here like "I'm finished!".
    final after = ref.read(canvasProvider);
    if (!_celebrationShown && mounted && after.hasMeaningfulProgress && after.isComplete) {
      _onFinishPressed(after);
    }
  }

  /// A picture that was started (first colour) and is left before it was
  /// finished: counted once, with the share of its areas coloured in 5% steps.
  /// Uses the cached progress so it is safe from dispose().
  void _reportAbandon() {
    final p = _progress;
    if (_abandonSent || _celebrationShown || p == null || !p.started || p.total == 0) return;
    _abandonSent = true;
    final pct = ((100 * p.done.clamp(0, p.total) / p.total) / 5).round() * 5;
    AnalyticsService.track('picture_abandoned', {'difficulty': _difficulty, 'pct': pct});
  }

  /// "🎨 7 / 12" — bottom-left of the canvas once the child has started.
  /// IgnorePointer: never takes a tap meant for the picture.
  Widget _buildProgressPill(BuildContext context, CanvasState canvas) {
    if (!canvas.isReady || _errorMsg != null || _isGenerating) return const SizedBox.shrink();
    final p = _progressFor(canvas);
    if (!p.started || p.total == 0) return const SizedBox.shrink();
    final cs = Theme.of(context).colorScheme;
    final done = p.done >= p.total;
    return Positioned(
      left: 8,
      bottom: 8,
      child: IgnorePointer(
        child: Container(
          key: const ValueKey('color-progress'),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
          decoration: BoxDecoration(
            color: cs.surface,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: done ? Colors.green : cs.outlineVariant, width: 1.5),
            boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.10), blurRadius: 8, offset: const Offset(0, 2))],
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            const Text('🎨', style: TextStyle(fontSize: 13)),
            const SizedBox(width: 6),
            // The bar: how close the child is, at a glance (web: .color-progress-bar).
            SizedBox(
              width: 46,
              height: 7,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(99),
                child: LinearProgressIndicator(
                  key: const ValueKey('color-progress-bar'),
                  value: p.total == 0 ? 0 : p.done.clamp(0, p.total) / p.total,
                  backgroundColor: cs.outlineVariant.withValues(alpha: 0.45),
                  color: done ? Colors.green : const Color(0xFF7C5CFF),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Text(
              '${p.done.clamp(0, p.total)} / ${p.total}',
              style: GoogleFonts.fredoka(
                  fontSize: 14, fontWeight: FontWeight.w700,
                  color: done ? Colors.green.shade700 : cs.onSurface),
            ),
          ]),
        ),
      ),
    );
  }

  /// A refused subject must not be a dead end: three fixed, pre-written card
  /// subjects in the child's language, one tap draws it. The safety verdict is
  /// untouched — these come from the app's own card list (assets/data/subjects.json).
  List<SubjectCard> _refusalIdeas() {
    // watch: called from build, so the ideas appear as soon as the card list
    // has loaded (it normally already has — the canvas opens from home).
    final cards = ref.watch(homeProvider).value?.allCards ?? const <SubjectCard>[];
    if (_ideas != null) return _ideas!; // same three for this refusal, every rebuild
    if (cards.isEmpty) return const [];
    final pool = [...cards]..shuffle();
    return _ideas = pool.take(3).toList();
  }

  void _drawIdea(SubjectCard card, String locale) {
    setState(() {
      _subject = card.englishPrompt;
      _displayLabel = card.label(locale);
      _sourceOverride = 'refused_idea';
      _errorMsg = null;
    });
    _generate();
  }

  void _openReadyPicture(ReadyPicture p) {
    final kind = switch (_errorMsg) { 'rateLimitedMsg' => 'rate_limited', 'pausedMsg' => 'paused', _ => 'reroll_cap' };
    setState(() {
      _subject = p.subject;
      _displayLabel = p.label;
      _errorMsg = null;
      _readyPics = const [];
      _celebrationShown = false;
      _firstFillDone = false;
      _sparkleAt = null;
    });
    _renderPreloaded(url: p.url, diff: p.difficulty, source: kind);
  }

  Widget _readyPicturesRow(ColorScheme cs) => Wrap(
        alignment: WrapAlignment.center,
        spacing: 10,
        runSpacing: 10,
        children: [
          for (final p in _readyPics)
            InkWell(
              key: ValueKey('ready-pic-${p.url}'),
              borderRadius: BorderRadius.circular(14),
              onTap: () => _openReadyPicture(p),
              child: Container(
                width: 104,
                padding: const EdgeInsets.all(6),
                decoration: BoxDecoration(
                  color: cs.surface,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: const Color(0xFF7C4DFF), width: 2),
                ),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Container(
                      color: Colors.white,
                      width: 88,
                      height: 88,
                      child: Image.network(p.url, fit: BoxFit.contain,
                          errorBuilder: (_, __, ___) => const Center(child: Text('🎨', style: TextStyle(fontSize: 32)))),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(p.label,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.center,
                      style: GoogleFonts.fredoka(fontSize: 13, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
        ],
      );

  Widget _buildError(BuildContext context, L10n l10n) {
    final cs = Theme.of(context).colorScheme;
    final refused = _errorMsg == 'contentSafetyError';
    final ideas = refused ? _refusalIdeas() : const <SubjectCard>[];
    final picks = (_errorMsg == 'rateLimitedMsg' || _errorMsg == 'rerollCapMsg' || _errorMsg == 'pausedMsg') ? _readyPics : const <ReadyPicture>[];
    final locale = l10n.locale;
    return Container(
      color: cs.surface,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('😔', style: TextStyle(fontSize: 48)),
              const SizedBox(height: 16),
              Text(
                l10n.t(_errorMsg ?? 'generationError', {'min': '${_waitMin ?? 60}'}),
                textAlign: TextAlign.center,
                style: GoogleFonts.nunito(fontSize: 15),
              ),
              if (picks.isNotEmpty) ...[
                if (_errorMsg == 'rateLimitedMsg') ...[
                  const SizedBox(height: 18),
                  Text(l10n.t('readyPicksTry'),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.nunito(fontSize: 14, fontWeight: FontWeight.w700)),
                ],
                const SizedBox(height: 12),
                _readyPicturesRow(cs),
              ],
              if (ideas.isNotEmpty) ...[
                const SizedBox(height: 18),
                Text(l10n.t('unsafeTry'),
                    textAlign: TextAlign.center,
                    style: GoogleFonts.nunito(fontSize: 14, fontWeight: FontWeight.w700)),
                const SizedBox(height: 10),
                Wrap(
                  alignment: WrapAlignment.center,
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final c in ideas)
                      ActionChip(
                        key: ValueKey('refusal-idea-${c.englishPrompt}'),
                        avatar: Text(c.emoji),
                        label: Text(c.label(locale),
                            style: GoogleFonts.fredoka(fontWeight: FontWeight.w600)),
                        onPressed: () => _drawIdea(c, locale),
                      ),
                  ],
                ),
              ],
              const SizedBox(height: 24),
              if ((!refused || ideas.isEmpty) && picks.isEmpty) ElevatedButton(
                onPressed: () {
                  if (widget.args.preloadedUrl != null || widget.args.preloadedBytes != null) {
                    _renderPreloaded();
                  } else {
                    _generate();
                  }
                },
                child: Text(
                  l10n.t('regenBtn'),
                  style: GoogleFonts.fredoka(fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ─── Sticker side-effects ────────────────────────────────────────────────────

  // Toggle the freehand pen; credit the "draw pen" sticker the first time it's
  // activated (recordDrawPenUse is a cheap no-op once already counted).
  void _onPencilTap(DrawMode mode) {
    final activating = mode != DrawMode.pencil;
    ref
        .read(canvasProvider.notifier)
        .setMode(mode == DrawMode.pencil ? DrawMode.tap : DrawMode.pencil);
    if (activating) {
      ref.read(progressProvider.notifier).recordDrawPenUse().then(_toastBadges);
    }
  }

  // Brief, kid-friendly toast when a non-completion event unlocks a sticker
  // (share/save/challenge/draw-pen). Completion stickers are shown by the big
  // celebration instead, so this only fires for the mid-session events.
  void _toastBadges(List<StickerBadge> badges) {
    if (badges.isEmpty || !mounted) return;
    final l10n = ref.read(l10nProvider);
    final b = badges.first;
    final cap = '${b.id[0].toUpperCase()}${b.id.substring(1)}';
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          l10n.t('stickerEarnedToast',
              {'emoji': b.emoji, 'name': l10n.t('badge${cap}Title')}),
          style: GoogleFonts.nunito(fontWeight: FontWeight.w700),
        ),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  // ─── Completion celebration ─────────────────────────────────────────────────

  /// Manual finish (free-colour mode): the child taps "I'm finished!" to claim
  /// their reward whenever they feel done — the same celebration + sticker as an
  /// auto-detected completion. Guards against firing twice or on an empty page.
  void _onFinishPressed(CanvasState canvas) {
    if (_celebrationShown || !canvas.hasMeaningfulProgress) return;
    setState(() { _celebrationShown = true; });
    HapticFeedback.mediumImpact();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _onColoringComplete(ref.read(canvasProvider));
    });
  }

  Future<void> _onColoringComplete(CanvasState canvas) async {
    final durationMs = _coloringStart != null
        ? DateTime.now().difference(_coloringStart!).inMilliseconds
        : 0;
    AnalyticsService.track('coloring_completed', {
      'subject': _subject,
      'difficulty': ref.read(settingsProvider).value?.difficulty ?? 'medium',
      'regions_filled': canvas.regionColors.length,
      'total_regions': canvas.detection?.regions.length ?? 0,
      'show_numbers': canvas.showNumbers,
      'is_free_mode': canvas.isFreeMode,
      'source': widget.args.source,
      'duration_ms': durationMs,
      if (_autofillUsed) 'mode': 'autofill',
    });

    final l10n = ref.read(l10nProvider);
    final settings = ref.read(settingsProvider).value;

    // Read-aloud praise the moment the picture is finished (no-op unless the
    // child has narration on). Parity with the web speak(narratePraise) call.
    final locale = ref.read(l10nProvider).locale;
    ref.read(narrationProvider.notifier).speak(l10n.t('narratePraise'), locale);

    // 1. Persist the finished artwork to the in-app Journal. We write to the app
    //    documents dir (silent, no permission prompt) — this is the dir the
    //    gallery grid reads. Mirrors the web app's auto-save-on-complete.
    try {
      final bytes = await _captureCanvas(canvas);
      if (bytes != null) {
        final dir = await getApplicationDocumentsDirectory();
        final account = ref.read(accountProvider);
        final childId = account.activeChildId;
        final prefix = childId != null ? 'lalabuba_child${childId}_' : 'lalabuba_';
        final file = File(
            '${dir.path}/$prefix${DateTime.now().millisecondsSinceEpoch}.png');
        await file.writeAsBytes(bytes);
        ref.invalidate(galleryImagesProvider);
      }
    } catch (_) {
      // Saving is best-effort; never block the celebration on it.
    }

    // 2. Record progress + award any new stickers.
    List<StickerBadge> newBadges = const [];
    try {
      newBadges = await ref.read(progressProvider.notifier).recordCompletion(
            subject: _subject,
            difficulty: settings?.difficulty,
            palette: settings?.palette,
            colorCount: settings?.colorCount,
            isCustom: widget.args.source == 'custom',
            isDaily: widget.args.source == 'daily',
            // "With numbers" = it was a colour-by-number page (numbers shown and
            // not in free-colour mode); otherwise it counts as a free-colour page.
            withNumbers: canvas.showNumbers && !canvas.isFreeMode,
          );
    } catch (_) {}
    final progress =
        ref.read(progressProvider).value ?? const Progress();

    // Count toward store-review eligibility. The OS sheet never opens here —
    // the child is the one celebrating. From the 3rd picture the finish card
    // may offer "⭐ For grown-ups: rate Lalabuba" behind the parental gate (G4,
    // once per app version; see ReviewPromptService).
    await ReviewPromptService.instance.recordCompletion();
    final offerRating = await ReviewPromptService.instance.offerOnFinish();

    // While Advent is the server's theme: "🎄 Open today's door" (or the calendar
    // once it is open). Read as the home card loaded it; unknown = no button.
    String? adventLabel;
    final adventToday = adventDay(DateTime.now());
    final adventOn = ref.read(seasonProvider((l10n.locale, localIsoDate(DateTime.now())))).value?.advent ?? false;
    if (adventOn && adventToday > 0) {
      try {
        final store = await AdventStore.load(DateTime.now());
        adventLabel = store.opened.contains(adventToday)
            ? '🎄 ${l10n.t('adventPill')}'
            : l10n.t('adventFinishBtn');
      } catch (_) {}
    }

    // Fire-and-forget: sync completion to server so leaderboard stays current.
    try {
      final svc = ref.read(communityServiceProvider);
      unawaited(svc.syncProgress(
        totalCompleted:  progress.totalCompleted,
        totalGenerated:  progress.totalGenerated,
        currentStreak:   progress.streak,
        longestStreak:   progress.longestStreak,
        lastActiveDate:  progress.lastColoredDay,
        daysColored:     progress.daysColored,
        easyCompleted:   progress.easyCompleted,
        mediumCompleted: progress.mediumCompleted,
        hardCompleted:   progress.hardCompleted,
        extremeCompleted: progress.extremeCompleted,
        drawPenUses:     progress.drawPenUses,
        saves:           progress.saves,
        shares:          progress.shares,
      ));
    } catch (_) {}

    // 2b. Sticker Scenes: capture this finished page as a reusable "My Art"
    //     sticker, then run the theme-matched decoration drip + scene unlocks
    //     (parity with web scenes.js). Done before the celebration so the new
    //     items exist by the time the child opens their scenes.
    AwardResult? sceneAward;
    try {
      final notifier = ref.read(scenesProvider.notifier);
      final thumb = await _captureArtThumb();
      if (thumb != null) {
        await notifier.addArtSticker(
          subject: _subject,
          thumbBytes: thumb,
          ts: DateTime.now().millisecondsSinceEpoch,
        );
      }
      sceneAward =
          await notifier.awardForCompletion(_subject, progress.totalCompleted);
    } catch (_) {}

    if (!mounted) return;

    // 3. Celebrate → reveal sticker → what-next loop back to creation.
    // "Tomorrow: …" (R2) — whatever the home card already loaded; empty if not.
    final tomorrow = tomorrowTeaser(l10n,
        ref.read(dailyPictureProvider((l10n.locale, localIsoDate(DateTime.now())))).value);
    await showCompletionCelebration(
      context,
      l10n: l10n,
      tomorrowText: tomorrow,
      adventLabel: adventLabel,
      onAdvent: adventLabel == null
          ? null
          : () {
              // Replace the finished picture: back from the calendar = home.
              if (mounted && context.mounted) {
                context.pushReplacementNamed('advent', queryParameters: {'from': 'finish'});
              }
            },
      onRateApp: offerRating
          ? () async {
              if (!mounted || !context.mounted) return;
              final ok = await showParentalGate(context, l10n);
              if (ok) await ReviewPromptService.instance.rateFromFinish();
            }
          : null,
      progress: progress,
      newBadges: newBadges,
      onAgain: () {
        if (mounted) _generate(again: true);
      },
      onNew: () {
        if (mounted && context.mounted) context.pop();
      },
      onShare: () => _shareArtwork(ref.read(canvasProvider)),
      // 🏆 Challenge! on the finish card (web parity), when a link can be made.
      onChallenge: _challengeReady(ref.read(canvasProvider))
          ? () { if (mounted) _showChallengeDialog(); }
          : null,
      // Only pictures served by our API can be rated (joined to the generation).
      onRate: _imageUrl == null
          ? null
          : (rating) => unawaited(
              FeedbackService.ratePicture(imageUrl: _imageUrl!, rating: rating)),
    );

    // If this picture pushed the child over a crayon-pack threshold, tell them
    // (after the celebration closes so it isn't hidden behind the dialog).
    final unlockedPacks = packsUnlockedAt(progress.totalCompleted);
    if (unlockedPacks.isNotEmpty && mounted) {
      final pk = unlockedPacks.first;
      final cap = '${pk.id[0].toUpperCase()}${pk.id.substring(1)}';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            l10n.t('crayonUnlockedToast', {'name': l10n.t('pack${cap}Name')}),
            style: GoogleFonts.nunito(fontWeight: FontWeight.w700),
          ),
          duration: const Duration(seconds: 3),
        ),
      );
    }

    // New Sticker-Scenes unlocks (a freshly opened scene, or new decorations).
    if (mounted && sceneAward != null) {
      String? msg;
      if (sceneAward.newScenes.isNotEmpty) {
        final s = sceneAward.newScenes.first;
        final name =
            l10n.t('scene${s.id[0].toUpperCase()}${s.id.substring(1)}Name');
        msg = l10n.t('sceneUnlockedToast', {'name': name});
      } else if (sceneAward.newDecos.isNotEmpty) {
        msg = l10n.t('decoUnlockedToast', {
          'emoji': sceneAward.newDecos.first.emoji,
          'n': '${sceneAward.newDecos.length}',
        });
      }
      if (msg != null) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(msg,
                style: GoogleFonts.nunito(fontWeight: FontWeight.w700)),
            duration: const Duration(seconds: 3),
          ),
        );
      }
    }
  }

  // A small (~160px) thumbnail of the finished page for use as a Sticker-Scenes
  // "My Art" sticker. Capped at 24 by ScenesNotifier, so we never store full-res
  // copies; downscaling here keeps each on-disk thumbnail to a few KB.
  Future<Uint8List?> _captureArtThumb() async {
    try {
      final boundary = _canvasKey.currentContext?.findRenderObject()
          as RenderRepaintBoundary?;
      if (boundary == null) return null;
      final full = await boundary.toImage(pixelRatio: 1.0);
      // 320px longest edge so the sticker stays crisp even at the max 3.5×
      // scene scale (a 60px sticker → ~210px on screen); a flat-fill PNG this
      // size is still only a few KB.
      const target = 320.0;
      final longest =
          (full.width > full.height ? full.width : full.height).toDouble();
      final scale = longest > 0 ? target / longest : 1.0;
      final w = (full.width * scale).round().clamp(1, 640);
      final h = (full.height * scale).round().clamp(1, 640);
      final recorder = ui.PictureRecorder();
      final c = Canvas(recorder);
      c.drawImageRect(
        full,
        Rect.fromLTWH(0, 0, full.width.toDouble(), full.height.toDouble()),
        Rect.fromLTWH(0, 0, w.toDouble(), h.toDouble()),
        Paint()..filterQuality = FilterQuality.medium,
      );
      final picture = recorder.endRecording();
      final small = await picture.toImage(w, h);
      full.dispose();
      picture.dispose();
      final bd = await small.toByteData(format: ui.ImageByteFormat.png);
      small.dispose();
      return bd?.buffer.asUint8List();
    } catch (_) {
      return null;
    }
  }

  // ─── Save / Share ─────────────────────────────────────────────────────────────

  Future<void> _saveArtwork(CanvasState canvas) async {
    final l10n = ref.read(l10nProvider);
    try {
      final bytes = await _captureCanvas(canvas);
      if (bytes == null) return;
      // Save to the device PHOTO GALLERY (not the app's private documents dir,
      // which is invisible to the user — the old behaviour looked like "Save
      // does nothing"). gal handles MediaStore on Android and prompts for
      // add-only Photos access on iOS.
      if (!await Gal.hasAccess()) {
        await Gal.requestAccess();
      }
      // Save into a dedicated "Lalabuba" album so the artwork is easy to FIND.
      // Without an album, gal drops the file into the Photos/Pictures root where
      // it's buried among everything else — users reported "Save did nothing"
      // because they couldn't locate it. An album surfaces it as its own group
      // in the gallery (Android) / Photos (iOS).
      await Gal.putImageBytes(bytes,
          album: 'Lalabuba',
          name: 'lalabuba_${DateTime.now().millisecondsSinceEpoch}');
      AnalyticsService.track('draw_saved', {'subject': _subject});
      // Credit the saving stickers (saver / collector / curator).
      unawaited(
          ref.read(progressProvider.notifier).recordSave().then(_toastBadges));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(l10n.t('savedToGallery'), style: GoogleFonts.nunito()),
            duration: const Duration(seconds: 2),
          ),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(l10n.t('saveFailed'), style: GoogleFonts.nunito())),
        );
      }
    }
  }

  // iPad presents the share sheet as a POPOVER and requires an anchor rect —
  // without sharePositionOrigin the sheet silently fails to appear (this is the
  // "Share does nothing on iPad" bug). Anchor to this screen's render box.
  Rect _shareOrigin() {
    final box = context.findRenderObject() as RenderBox?;
    if (box == null || !box.hasSize) {
      final size = MediaQuery.sizeOf(context);
      return Rect.fromCenter(
          center: Offset(size.width / 2, size.height / 2), width: 1, height: 1);
    }
    return box.localToGlobal(Offset.zero) & box.size;
  }

  Future<void> _shareArtwork(CanvasState canvas) async {
    try {
      final bytes = await _captureCanvas(canvas);
      if (bytes == null) return;
      final file = XFile.fromData(bytes,
          mimeType: 'image/png',
          name: 'lalabuba_$_displayLabel.png');
      final l10n = ref.read(l10nProvider);
      await SharePlus.instance.share(ShareParams(
        files: [file],
        text: l10n.t('shareImageText', {'subject': _displayLabel}),
        sharePositionOrigin: _shareOrigin(),
      ));
      AnalyticsService.track('draw_shared', {'subject': _subject});
      // Credit the sharing stickers (sharer / superSharer).
      unawaited(
          ref.read(progressProvider.notifier).recordShare().then(_toastBadges));
    } catch (_) {}
  }

  String _reportKey() => '${_currentSeed ?? ''}|${_imageUrl ?? ''}|$_subject';

  Future<void> _reportPicture() async {
    final l10n = ref.read(l10nProvider);
    final messenger = ScaffoldMessenger.of(context);
    final key = _reportKey();
    if (_reported.contains(key)) {
      messenger
        ..clearSnackBars()
        ..showSnackBar(SnackBar(content: Text(l10n.t('reportPictureThanks'))));
      return;
    }
    final reason = await showReportContentSheet(context, l10n);
    if (reason == null || !mounted) return;

    try {
      final svc = ref.read(communityServiceProvider);
      String? version;
      try {
        final info = await PackageInfo.fromPlatform();
        version = '${info.version}+${info.buildNumber}';
      } catch (_) {}
      await svc.reportContent(
        reason: reason,
        subject: _subject,
        seed: _currentSeed,
        difficulty: widget.args.preloadedBytes != null || widget.args.preloadedUrl != null
            ? widget.args.preloadedDifficulty
            : ref.read(settingsProvider).value?.difficulty,
        source: widget.args.source,
        imageUrl: _imageUrl,
        imageBytes: _imageBytes,
        platform: Platform.operatingSystem,
        appVersion: version,
      );
      AnalyticsService.track('content_reported', {
        'subject': _subject,
        'reason': reason,
        'source': widget.args.source,
      });
      if (!mounted) return;
      setState(() => _reported.add(key));
      messenger
        ..clearSnackBars()
        ..showSnackBar(SnackBar(
          content: Text(l10n.t('reportPictureThanks')),
          duration: const Duration(seconds: 6),
          action: SnackBarAction(
            label: l10n.t('reportPictureNewOne'),
            onPressed: () => _generate(again: true),
          ),
        ));
    } catch (_) {
      if (!mounted) return;
      messenger
        ..clearSnackBars()
        ..showSnackBar(SnackBar(content: Text(l10n.t('reportPictureError'))));
    }
  }

  Future<void> _shareToCommunity(CanvasState canvas) async {
    if (!canvas.isReady) return;
    final l10n = ref.read(l10nProvider);
    CommunityService svc;
    try {
      svc = ref.read(communityServiceProvider);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.t('communityShareError'))),
      );
      return;
    }

    // 1. Load profile — check if sharing is enabled
    bool withConsent = false;
    bool hasNickname = false;
    try {
      final profile = await svc.getProfile();
      withConsent = !profile.sharingEnabled;
      hasNickname = profile.hasNickname;
    } catch (_) {}

    if (!mounted) return;

    // 2. If sharing not enabled yet, require parental gate
    final gatePassed = withConsent;
    if (withConsent) {
      final ok = await showParentalGate(context, l10n);
      if (!ok || !mounted) return;
    }

    // 3. If no nickname yet, let the child pick one
    if (!hasNickname) {
      final nickname = await showNicknamePicker(context, svc, l10n);
      if (nickname == null || !mounted) return;
      try {
        await svc.setupProfile(
          nickname: nickname,
          withParentalConsent: withConsent,
        );
        withConsent = false; // consent already applied in setupProfile
      } catch (e) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(l10n.t('communityShareError'))),
        );
        return;
      }
    }

    if (!mounted) return;

    // 4. Pick share type
    final shareType = await showShareTypePicker(
      context,
      l10n,
      hasFreehand: canvas.strokes.isNotEmpty,
    );
    if (shareType == null || !mounted) return;

    // 5. Capture canvas as PNG bytes
    final bytes = await _captureCanvas(canvas);
    if (bytes == null || !mounted) return;

    // Show uploading snackbar
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(
        content: Text(l10n.t('communitySharing')),
        duration: const Duration(seconds: 30),
      ));

    // 6. Upload
    try {
      final settings = ref.read(settingsProvider).value;
      await svc.shareArtwork(
        shareType: shareType,
        subject: _subject,
        difficulty: settings?.difficulty,
        seed: _currentSeed,
        jpegBytes: bytes,
        withParentalConsent: withConsent,
      );
      AnalyticsService.track('community_shared', {
        'subject': _subject,
        'shareType': shareType,
      });
      unawaited(
          ref.read(progressProvider.notifier).recordShare().then(_toastBadges));
      if (!mounted) return;
      ScaffoldMessenger.of(context).clearSnackBars();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(l10n.t('communitySharedToast')),
          duration: const Duration(seconds: 2),
        ),
      );
      // Navigate to Journal → Community tab so the child sees their artwork.
      ref.read(communityGalleryRefreshProvider.notifier).state++;
      ref.read(journalTabIndexProvider.notifier).state = 1;
      await Future.delayed(const Duration(milliseconds: 800));
      if (!mounted) return;
      context.goNamed('journal');
      // A grown-up just passed the gate and the share succeeded.
      if (gatePassed) unawaited(ReviewPromptService.instance.onParentActionSucceeded());
    } on DioException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).clearSnackBars();
      final msg = switch (e.response?.statusCode) {
        429 => l10n.t('communityShareLimitReached'),
        403 => l10n.t('communityParentalNeeded'),
        _ => l10n.t('communityShareError'),
      };
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(msg)));
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).clearSnackBars();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.t('communityShareError'))),
      );
    }
  }

  Future<void> _printArtwork(CanvasState canvas) async {
    AnalyticsService.track('draw_printed', {'source': widget.args.source});
    try {
      final bytes = await _captureCanvas(canvas);
      if (bytes == null) return;
      final file = XFile.fromData(bytes,
          mimeType: 'image/png',
          name: 'lalabuba_$_displayLabel.png');
      await SharePlus.instance.share(ShareParams(
        files: [file],
        subject: 'Print — Lalabuba: $_displayLabel',
        sharePositionOrigin: _shareOrigin(),
      ));
    } catch (_) {}
  }

  // ─── Challenge → QR code dialog ──────────────────────────────────────────────

  void _showChallengeDialog() {
    final seed = _currentSeed;
    if (!canBuildChallenge(seed: seed, imageUrl: _imageUrl)) return;

    final baseUrl = ref.read(appConfigProvider).value?.apiBaseUrl
        ?? 'https://lalabuba.com';
    // One random id per shared picture, so the dashboard counts opens per link.
    final cidKey = '${seed ?? ''}|${challengeImagePath(_imageUrl) ?? ''}';
    if (_challengeCid == null || _challengeCidKey != cidKey) {
      final rnd = Random.secure();
      const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
      _challengeCid = List.generate(10, (_) => abc[rnd.nextInt(abc.length)]).join();
      _challengeCidKey = cidKey;
    }
    final cid = _challengeCid!;
    // Same format as the web (share.js): the stored picture (img=, path only)
    // and the app language (l=), so the friend gets this exact picture at once
    // and the link preview shows it (server lib/challenge-preview.js). Library
    // pictures have no seed → seed=0 + img=, like the web.
    final challengeUrl = buildChallengeUrl(
      baseUrl: baseUrl,
      subject: _subject,
      difficulty: _difficulty,
      cid: cid,
      lang: ref.read(l10nProvider).locale,
      seed: seed,
      imageUrl: _imageUrl,
    )!;
    final l10n = ref.read(l10nProvider);
    final cs = Theme.of(context).colorScheme;

    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        shape:
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                l10n.t('challengeBtn'),
                style: GoogleFonts.fredoka(
                    fontSize: 20, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 16),
              Container(
                key: ValueKey('challenge-qr|$challengeUrl'), // read by integration tests
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: [
                    BoxShadow(
                        color: Colors.black.withValues(alpha: 0.08),
                        blurRadius: 12,
                        offset: const Offset(0, 4)),
                  ],
                ),
                child: QrImageView(
                  data: challengeUrl,
                  version: QrVersions.auto,
                  size: 200,
                  backgroundColor: Colors.white,
                ),
              ),
              const SizedBox(height: 14),
              Text(
                l10n.t('challengeHint'),
                style: GoogleFonts.nunito(
                    fontSize: 13,
                    color: cs.onSurface.withValues(alpha: 0.7)),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              // Same as the web share box: the phone's share sheet, WhatsApp
              // straight away, or close. challenge_create counts a link only
              // once it was actually sent (via = share | whatsapp).
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  key: const ValueKey('challenge-send-btn'),
                  onPressed: () async {
                    Navigator.pop(ctx);
                    final text = l10n.t('challengeText', {'subject': _displayLabel});
                    try {
                      final r = await SharePlus.instance.share(ShareParams(
                        text: '$text\n$challengeUrl',
                        subject: 'Lalabuba Challenge 🏆',
                        sharePositionOrigin: _shareOrigin(),
                      ));
                      // Android often can't tell (unavailable); only a cancel is "not sent".
                      if (r.status != ShareResultStatus.dismissed) _challengeSent(cid, 'share');
                    } catch (_) {}
                  },
                  child: Text(l10n.t('shareSendBtn'),
                      style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
                ),
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  key: const ValueKey('challenge-whatsapp-btn'),
                  style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF25D366),
                      foregroundColor: Colors.white),
                  onPressed: () async {
                    Navigator.pop(ctx);
                    final text = l10n.t('challengeText', {'subject': _displayLabel});
                    final wa = Uri.parse(
                        'https://wa.me/?text=${Uri.encodeComponent('$text $challengeUrl')}');
                    try {
                      if (await launchUrl(wa, mode: LaunchMode.externalApplication)) {
                        _challengeSent(cid, 'whatsapp');
                      }
                    } catch (_) {}
                  },
                  child: Text('WhatsApp',
                      style: GoogleFonts.fredoka(fontWeight: FontWeight.w700)),
                ),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: Text(l10n.t('backConfirmStay'), style: GoogleFonts.nunito()),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _challengeSent(String cid, String via) {
    AnalyticsService.track('challenge_created', {'cid': cid, 'via': via});
    // Credit the "challenger" sticker.
    unawaited(ref
        .read(progressProvider.notifier)
        .recordChallengeCreated()
        .then(_toastBadges));
  }

  // ─── Canvas capture ───────────────────────────────────────────────────────────

  Future<Uint8List?> _captureCanvas(CanvasState canvas) async {
    try {
      final boundary = _canvasKey.currentContext?.findRenderObject()
          as RenderRepaintBoundary?;
      if (boundary != null) {
        final image = await boundary.toImage(pixelRatio: 3.0);
        final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();
        return byteData?.buffer.asUint8List();
      }
    } catch (_) {}
    final img = canvas.compositeImage;
    if (img == null) return null;
    final byteData = await img.toByteData(format: ui.ImageByteFormat.png);
    return byteData?.buffer.asUint8List();
  }

  // ─── Palette ──────────────────────────────────────────────────────────────────

  // Palette colours now live in the shared crayon-pack catalogue so the canvas,
  // the settings cycle and the Rewards "Crayon Packs" section all agree.
  List<Color> _getPaletteColors(String palette, int count) =>
      colorsFor(palette, count);
}

// ─── Helper widgets ───────────────────────────────────────────────────────────

class _ActionBtn extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  final bool active;

  const _ActionBtn({required this.label, this.onTap, this.active = false});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
        decoration: BoxDecoration(
          color:
              active ? cs.primaryContainer : cs.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(22),
        ),
        // Keep the label on a single line; if a (localized) label is wider than
        // its box it scales down rather than wrapping vertically.
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            label,
            maxLines: 1,
            softWrap: false,
            style: GoogleFonts.fredoka(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: onTap == null
                  ? cs.onSurface.withValues(alpha: 0.3)
                  : active
                      ? cs.onPrimaryContainer
                      : cs.onSurface,
            ),
          ),
        ),
      ),
    );
  }
}

// Prominent, celebratory "I'm finished!" button (free-colour mode). Greyed when
// the page is still untouched so it can't claim a reward on an empty canvas.
class _FinishBtn extends StatelessWidget {
  final String label;
  final bool enabled;
  final VoidCallback onTap;

  const _FinishBtn(
      {required this.label, required this.enabled, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return GestureDetector(
      onTap: enabled ? onTap : null,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
        decoration: BoxDecoration(
          gradient: enabled
              ? const LinearGradient(
                  colors: [Color(0xFF2EC76A), Color(0xFF12A150)])
              : null,
          color: enabled ? null : cs.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(22),
        ),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            label,
            maxLines: 1,
            softWrap: false,
            style: GoogleFonts.fredoka(
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
              color: enabled
                  ? Colors.white
                  : cs.onSurface.withValues(alpha: 0.3),
            ),
          ),
        ),
      ),
    );
  }
}

// Segmented Grid ⇄ Spectrum toggle for the free-mode colour dialog.
class _PickerModeToggle extends StatelessWidget {
  final bool gridMode;
  final String gridLabel;
  final String spectrumLabel;
  final ValueChanged<bool> onChanged;

  const _PickerModeToggle({
    required this.gridMode,
    required this.gridLabel,
    required this.spectrumLabel,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    Widget seg(String label, IconData icon, bool selected, VoidCallback onTap) {
      return Expanded(
        child: GestureDetector(
          onTap: onTap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.symmetric(vertical: 8),
            decoration: BoxDecoration(
              color: selected ? cs.primary : Colors.transparent,
              borderRadius: BorderRadius.circular(50),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(icon,
                    size: 16,
                    color: selected ? Colors.white : cs.onSurfaceVariant),
                const SizedBox(width: 6),
                Text(
                  label,
                  style: GoogleFonts.fredoka(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: selected ? Colors.white : cs.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: cs.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(50),
      ),
      child: Row(
        children: [
          seg(gridLabel, Icons.grid_view_rounded, gridMode, () => onChanged(true)),
          seg(spectrumLabel, Icons.gradient_rounded, !gridMode,
              () => onChanged(false)),
        ],
      ),
    );
  }
}

class _SidebarBtn extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  final bool active;

  const _SidebarBtn({required this.label, this.onTap, this.active = false});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        height: 34,
        alignment: Alignment.center,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: active ? cs.primaryContainer : cs.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(10),
        ),
        // Scale the label down to fit the button width instead of truncating —
        // keeps full words readable at any sidebar width.
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            label,
            style: GoogleFonts.fredoka(
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              color: onTap == null
                  ? cs.onSurface.withValues(alpha: 0.3)
                  : active
                      ? cs.onPrimaryContainer
                      : cs.onSurface,
            ),
            textAlign: TextAlign.center,
            maxLines: 1,
          ),
        ),
      ),
    );
  }
}

/// Coloured / counted areas of the picture on the canvas.
class _Progress {
  final int done;
  final int total;
  final bool started;
  const _Progress({required this.done, required this.total, required this.started});
}
