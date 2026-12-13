import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_timezone/flutter_timezone.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import '../../core/l10n/l10n_service.dart';
import 'storage_service.dart';
import 'usage_service.dart';

/// R5 (growth plan): a daily reminder that a GROWN-UP turns on, behind the
/// parental gate, at an hour they pick — "Today's picture is ready".
///
/// - Off by default. Local notification only: nothing is sent to a server
///   except the `reminder` usage event (act = on | off | open) for the lever
///   metric (opt-in rate; D7 of opted-in vs not). No push, no token.
/// - Inexact daily alarm (no exact-alarm permission; a few minutes late is fine).
/// - Re-scheduled on every start and language change, so the text follows the
///   app language and the time follows the device's time zone.
class ReminderService {
  static const kOn = 'reminder_on';
  static const kHour = 'reminder_hour';
  static const defaultHour = 17;
  /// Hours a parent can pick (local time). Never at night.
  static const hours = [8, 12, 15, 16, 17, 18, 19];
  static const _id = 5005;
  static const _channelId = 'daily_picture';

  static final _plugin = FlutterLocalNotificationsPlugin();
  static bool _ready = false;

  /// Next time [hour]:00 comes round after [now] (same day if still ahead).
  static tz.TZDateTime nextAt(tz.TZDateTime now, int hour) {
    var at = tz.TZDateTime(now.location, now.year, now.month, now.day, hour);
    if (!at.isAfter(now)) at = at.add(const Duration(days: 1));
    // Across a DST change add(days:1) can land an hour off: rebuild from the date.
    return tz.TZDateTime(now.location, at.year, at.month, at.day, hour);
  }

  static Future<bool> isOn() => StorageService.readBool(kOn, false);
  static Future<int> hour() => StorageService.readInt(kHour, defaultHour);

  static Future<void> _init() async {
    if (_ready || kIsWeb) return;
    tzdata.initializeTimeZones();
    try {
      final info = await FlutterTimezone.getLocalTimezone();
      tz.setLocalLocation(tz.getLocation(info.identifier));
    } catch (_) {
      // Unknown zone name: stay on UTC rather than fail; the hour is then off
      // by the zone offset, which the next start with a known zone corrects.
    }
    await _plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('ic_stat_palette'),
        // Ask only when a grown-up turns the reminder on, never at launch.
        iOS: DarwinInitializationSettings(
          requestAlertPermission: false,
          requestBadgePermission: false,
          requestSoundPermission: false,
        ),
      ),
      onDidReceiveNotificationResponse: (_) => UsageService.track('reminder', props: {'act': 'open'}),
    );
    // Cold start from a tap on the notification.
    try {
      final launch = await _plugin.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp == true) {
        UsageService.track('reminder', props: {'act': 'open'});
      }
    } catch (_) {}
    _ready = true;
  }

  /// App start / language change: keep an enabled reminder scheduled, in [l10n]'s language.
  static Future<void> restore(L10n l10n) async {
    try {
      if (kIsWeb) return;
      await _init();
      if (await isOn()) await _schedule(await hour(), l10n);
    } catch (e) {
      debugPrint('[Reminder] restore failed: $e');
    }
  }

  /// A grown-up turned it on (gate already passed). False = permission refused.
  static Future<bool> enable(int hour, L10n l10n) async {
    await _init();
    final granted = await _requestPermission();
    if (!granted) return false;
    final wasOn = await isOn();
    await StorageService.writeBool(kOn, true);
    await StorageService.writeInt(kHour, hour);
    await _schedule(hour, l10n);
    // Only the switch from off counts as an opt-in; a new hour is not one.
    if (!wasOn) UsageService.track('reminder', props: {'act': 'on'});
    return true;
  }

  static Future<void> disable() async {
    await _init();
    await _plugin.cancel(id: _id);
    await StorageService.writeBool(kOn, false);
    UsageService.track('reminder', props: {'act': 'off'});
  }

  static Future<bool> _requestPermission() async {
    if (defaultTargetPlatform == TargetPlatform.android) {
      final android = _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      // Android < 13 has no runtime permission: null/true both mean allowed,
      // but the user may have switched notifications off for the app.
      final asked = await android?.requestNotificationsPermission();
      if (asked == false) return false;
      return await android?.areNotificationsEnabled() ?? true;
    }
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      final ios = _plugin.resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>();
      return await ios?.requestPermissions(alert: true, sound: true) ?? false;
    }
    return false;
  }

  static Future<void> _schedule(int hour, L10n l10n) async {
    await _plugin.cancel(id: _id);
    await _plugin.zonedSchedule(
      id: _id,
      title: l10n.t('reminderNotifTitle'),
      body: l10n.t('reminderNotifBody'),
      scheduledDate: nextAt(tz.TZDateTime.now(tz.local), hour),
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          _channelId,
          l10n.t('reminderChannel'),
          importance: Importance.defaultImportance,
          priority: Priority.defaultPriority,
        ),
        iOS: const DarwinNotificationDetails(),
      ),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      matchDateTimeComponents: DateTimeComponents.time,
      payload: 'daily',
    );
  }
}
