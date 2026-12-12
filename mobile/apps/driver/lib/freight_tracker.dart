import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:taago_core/taago_core.dart';

/// Suivi des transports de fret EN ARRIÈRE-PLAN.
///
/// Sur Android, un service de premier plan (notification permanente « Transport en cours »)
/// garde le GPS actif écran éteint ou application en arrière-plan. Chaque position est d'abord
/// mise de côté sur le téléphone ([TrackBuffer]) puis envoyée dès que le réseau le permet :
/// rien n'est perdu dans les zones sans réseau. Le suivi reprend seul au redémarrage de l'app
/// et s'arrête de lui-même quand il n'y a plus de transport en route.
class FreightTracker {
  FreightTracker._();
  static final FreightTracker I = FreightTracker._();

  StreamSubscription<Position>? _sub;
  Timer? _flushTimer;
  final Set<String> _loads = {};
  DateTime _lastSample = DateTime.fromMillisecondsSinceEpoch(0);

  /// Positions en attente de réseau (affichées dans l'écran « Mes transports »)
  final ValueNotifier<int> pending = ValueNotifier<int>(0);
  /// Suivi actif ?
  final ValueNotifier<bool> running = ValueNotifier<bool>(false);
  /// Dernière position enregistrée
  final ValueNotifier<DateTime?> lastFix = ValueNotifier<DateTime?>(null);

  /// À l'ouverture de l'app : reprend le suivi s'il reste des transports en route.
  Future<void> resume() async {
    try {
      final jobs = await Api.I.get('/freight/jobs') as List;
      await sync(jobs.where((j) => (j as Map)['status'] == 'in_transit').map((j) => (j as Map)['id'] as String).toSet());
    } catch (_) {
      // hors réseau : on garde l'état actuel, les positions continuent d'être mises de côté
    }
    await flush();
  }

  /// Aligne le suivi sur la liste des transports en route.
  Future<void> sync(Set<String> inTransit) async {
    _loads
      ..clear()
      ..addAll(inTransit);
    if (_loads.isEmpty) return stop();
    if (_sub != null) return;
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return;
    final LocationSettings settings;
    if (defaultTargetPlatform == TargetPlatform.android) {
      settings = AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 100,
        intervalDuration: const Duration(seconds: 60),
        foregroundNotificationConfig: const ForegroundNotificationConfig(
          notificationTitle: 'Transport en cours',
          notificationText: 'Votre position est transmise à l’expéditeur, même sans réseau.',
          notificationChannelName: 'Suivi du fret',
          enableWakeLock: true,
          setOngoing: true,
        ),
      );
    } else if (defaultTargetPlatform == TargetPlatform.iOS) {
      settings = AppleSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 100,
        activityType: ActivityType.automotiveNavigation,
        pauseLocationUpdatesAutomatically: false,
        showBackgroundLocationIndicator: true,
        allowBackgroundLocationUpdates: true,
      );
    } else {
      settings = const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 100);
    }
    _sub = Geolocator.getPositionStream(locationSettings: settings).listen(_onPosition, onError: (Object _) {});
    _flushTimer = Timer.periodic(const Duration(minutes: 2), (_) => flush());
    running.value = true;
  }

  Future<void> _onPosition(Position p) async {
    // une position par minute suffit (le GPS peut en donner beaucoup plus)
    if (DateTime.now().difference(_lastSample) < const Duration(seconds: 55)) return;
    _lastSample = DateTime.now();
    lastFix.value = _lastSample;
    for (final id in _loads) {
      await TrackBuffer.add(id, p.latitude, p.longitude);
    }
    pending.value = await TrackBuffer.pending();
    if (pending.value >= 3) await flush();
  }

  /// Point de passage (frontière, péage…) ou incident, enregistré même sans réseau.
  Future<bool> mark(String loadId, String label, {String kind = 'checkpoint'}) async {
    final pos = await currentPosition();
    if (pos == null) return false;
    await TrackBuffer.add(loadId, pos.latitude, pos.longitude, kind: kind, label: label);
    await flush();
    return true;
  }

  Future<void> flush() async {
    await TrackBuffer.flush();
    pending.value = await TrackBuffer.pending();
  }

  Future<void> stop() async {
    await _sub?.cancel();
    _sub = null;
    _flushTimer?.cancel();
    _flushTimer = null;
    running.value = false;
    await flush();
  }
}
