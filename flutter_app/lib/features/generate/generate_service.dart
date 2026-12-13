import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/di/providers.dart';
import '../../core/drawing_config_service.dart';
import '../../shared/services/analytics_service.dart' show GenerateErrorLike;
import '../../shared/services/app_check_service.dart';
import '../../shared/services/device_id_service.dart';
import '../../shared/services/usage_service.dart';
import 'generate_models.dart';

class GenerateService {
  final Dio _dio;

  GenerateService(AppConfig config, {@visibleForTesting HttpClientAdapter? adapter})
      : _dio = Dio(BaseOptions(
          baseUrl: config.generateUrl.replaceFirst('/api/generate-image', ''),
          connectTimeout: const Duration(seconds: 15),
          receiveTimeout: Duration(seconds: config.timeoutSeconds + 60),
          responseType: ResponseType.bytes,
        )) {
    if (adapter != null) _dio.httpClientAdapter = adapter;
  }

  Future<GenerationResult> generate({
    required String subject,
    required String difficulty,
    required int colorCount,
    int? seed,
    String? source,
  }) async {
    final deviceId = await DeviceIdService.getDeviceId();
    // Attestation proof for the server's bot gate (null if unavailable).
    final appCheckToken = await AppCheckService.token();
    final effectiveSeed = seed ?? _newSeed();
    final resolution =
        DrawingConfigService.instance.difficulties[difficulty]?.resolution ??
            1024;
    final width = resolution;
    final height = resolution;

    final req = GenerationRequest(
      subject: subject,
      difficulty: difficulty,
      width: width,
      height: height,
      seed: effectiveSeed,
      deviceId: deviceId,
      source: source,
      lang: UsageService.lang,
    );

    // CancelToken-based timeout: Future.timeout / receiveTimeout can't cancel
    // the underlying TCP socket on Android (SLIRP NAT keeps the connection
    // alive silently). A CancelToken sends an abort to Dio's HTTP layer, which
    // actually cancels the platform socket and lets the Future resolve.
    final cancel = CancelToken();
    final timeoutMs = DrawingConfigService.instance.generation.clientTimeoutMs;
    final timer = Timer(
      Duration(milliseconds: timeoutMs),
      () => cancel.cancel(
          'Generation timeout — server did not respond within ${timeoutMs ~/ 1000} s'),
    );

    try {
      Future<Response<dynamic>> post() => _dio.post(
            '/api/generate-image',
            data: req.toJson(),
            cancelToken: cancel,
            options: Options(
              headers: {
                'Content-Type': 'application/json',
                'X-Device-ID': deviceId,
                ...UsageService.clientHeaders,
                if (appCheckToken != null) 'X-Firebase-AppCheck': appCheckToken,
              },
            ),
          );

      // A server restart or a stalled origin answers in milliseconds with 502 /
      // Cloudflare 52x or a refused connection — the drawing never ran, so a
      // quiet retry is safe and the child never sees "busy" for a blip
      // (2026-11-30: prod restarted, 6 s gap, the app showed the error screen).
      // Slow failures (504/524, our own timeout) are not retried.
      late Response<dynamic> response;
      for (var attempt = 0;; attempt++) {
        try {
          response = await post();
          break;
        } on DioException catch (e) {
          if (CancelToken.isCancel(e) ||
              attempt >= retryWaits.length ||
              !isTransientFailure(e)) {
            rethrow;
          }
          await Future.delayed(retryWaits[attempt]);
          if (cancel.isCancelled) rethrow;
        }
      }

      final bytes = response.data as Uint8List;
      final returnedSeed =
          int.tryParse(response.headers.value('x-image-seed') ?? '') ??
              effectiveSeed;

      // Server returns a relative path (/img/c/...) — make it absolute so it
      // works in share sheets and QR links outside the app.
      final rawUrl = response.headers.value('x-image-url');
      final baseUrl = _dio.options.baseUrl.replaceFirst(RegExp(r'/$'), '');
      final imageUrl = rawUrl == null
          ? null
          : rawUrl.startsWith('/')
              ? '$baseUrl$rawUrl'
              : rawUrl;

      return GenerationResult(
        imageBytes: bytes,
        seed: returnedSeed,
        subject: subject,
        imageUrl: imageUrl,
      );
    } on DioException catch (e) {
      if (CancelToken.isCancel(e)) {
        throw const GenerateError('generationError');
      }
      throw _mapError(e);
    } finally {
      timer.cancel();
    }
  }

  int _newSeed() => Random().nextInt(2147483647);

  /// Waits before each retry of a transient failure (see [isTransientFailure]).
  static const retryWaits = [Duration(seconds: 2), Duration(seconds: 5)];

  /// Fast failures where the server never generated anything: connection
  /// refused/reset, 502 from nginx (app restarting), Cloudflare 520-523
  /// (origin unreachable).
  static bool isTransientFailure(DioException e) {
    if (e.type == DioExceptionType.connectionError) return true;
    final status = e.response?.statusCode;
    return status == 502 || (status != null && status >= 520 && status <= 523);
  }

  GenerateError _mapError(DioException e) {
    if (e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.receiveTimeout) {
      return const GenerateError('generationError');
    }
    if (e.type == DioExceptionType.connectionError) {
      return const GenerateError('networkError');
    }
    final status = e.response?.statusCode;
    // Fail softly (server 2026-12-13): new drawings can't be made right now
    // (safety check or picture service unavailable) → ready-made pictures.
    if (status == 503 || status == 500) {
      final body = _jsonBody(e.response?.data);
      if (body?['code'] == 'paused') {
        final baseUrl = _dio.options.baseUrl.replaceFirst(RegExp(r'/$'), '');
        return GenerateError.withPictures('pausedMsg', status,
            pictures: ReadyPicture.listFrom(body?['pictures'], baseUrl));
      }
    }
    // G7: paused / re-drawn too often → minutes to wait + ready-made pictures.
    if (status == 429 || status == 409) {
      final body = _jsonBody(e.response?.data);
      final code = body?['code'];
      if (code == 'rate_limited' || code == 'reroll_cap') {
        final baseUrl = _dio.options.baseUrl.replaceFirst(RegExp(r'/$'), '');
        final secs = (body?['retryAfterSec'] as num?)?.toInt();
        return GenerateError.withPictures(
          code == 'rate_limited' ? 'rateLimitedMsg' : 'rerollCapMsg',
          status,
          retryAfterMin: secs == null ? null : ((secs + 59) ~/ 60).clamp(1, 24 * 60),
          pictures: ReadyPicture.listFrom(body?['pictures'], baseUrl),
        );
      }
    }
    final key = switch (status) {
      400 => 'contentSafetyError',
      403 => 'generationBlockedError',
      429 => 'accountRateLimitError',
      _ => 'generationError',
    };
    return GenerateError(key, status);
  }
}

Map<String, dynamic>? _jsonBody(Object? data) {
  try {
    final text = data is List<int> ? utf8.decode(data) : data?.toString();
    final v = text == null ? null : jsonDecode(text);
    return v is Map<String, dynamic> ? v : null;
  } catch (_) {
    return null;
  }
}

/// A failed generation, as an l10n key the canvas translates for the child.
/// toString keeps the HTTP status for analytics/crash reports.
class GenerateError implements GenerateErrorLike {
  final String key;
  final int? status;
  /// rateLimitedMsg: minutes until new drawings are possible.
  final int? retryAfterMin;
  /// rateLimitedMsg / rerollCapMsg: up to three ready-made pictures to colour.
  final List<ReadyPicture> pictures;
  const GenerateError(this.key, [this.status])
      : retryAfterMin = null,
        pictures = const [];
  const GenerateError.withPictures(this.key, this.status, {this.retryAfterMin, this.pictures = const []});

  @override
  String get errorKey => key;

  @override
  String toString() => status == null ? key : '$key (HTTP $status)';
}

final generateServiceProvider = Provider<GenerateService>((ref) {
  final config = ref.watch(appConfigProvider).value;
  if (config == null) throw StateError('AppConfig not loaded');
  return GenerateService(config);
});
