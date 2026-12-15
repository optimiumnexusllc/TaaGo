import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:taago_core/taago_core.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';
import 'fuel_screen.dart';
import 'onboarding_screen.dart';
import 'growth_screen.dart';
import 'more_screen.dart';
import '../freight_tracker.dart';
import 'wallet_screen.dart';
import '../widgets/dashboard.dart';

/// Écran principal chauffeur : en ligne / hors ligne, réception des offres,
/// déroulé de la course (arrivé → code → terminé → encaissement).
class DriverHome extends StatefulWidget {
  final TenantConfig config;
  final Map<String, dynamic> driver;
  final Future<void> Function() onProfileChanged;
  const DriverHome({super.key, required this.config, required this.driver, required this.onProfileChanged});
  @override
  State<DriverHome> createState() => _DriverHomeState();
}

class _DriverHomeState extends State<DriverHome> {
  final _map = MapController();
  bool _online = false;
  LatLng? _me;
  StreamSubscription<Position>? _gps;
  StreamSubscription? _rt;
  Map<String, dynamic>? _offer;
  /// Course suivante acceptée pendant la course en cours (commande en chaîne)
  String? _nextRideId;
  /// Bandeau du haut : priorité, gains et courses du jour
  int? _priority;
  int _todayEarnings = 0;
  int _todayRides = 0;
  int _offerLeft = 0;
  Timer? _offerTimer;
  Timer? _demandTimer;
  List<CircleMarker> _demand = const [];
  RideView? _ride;
  bool _busy = false;
  DateTime _lastHttpPing = DateTime.fromMillisecondsSinceEpoch(0);
  // demandes à prix proposé reçues (mode négociation)
  final Map<String, Map<String, dynamic>> _requests = {};
  final Set<String> _bidSent = {};
  bool _pickDestination = false;
  LatLng? _destination;
  int _unread = 0;

  TenantConfig get c => widget.config;
  /** La marque accepte-t-elle les espèces ? (désactivées par défaut au Niger) */
  bool get _cashOk => c.paymentMethods.any((m) => m.method == 'cash');

  @override
  void initState() {
    super.initState();
    _online = widget.driver['online'] == true;
    _rt = Realtime.I.events.listen(_onEvent);
    _startGps();
    _loadCurrent();
    // fret : reprend le suivi en arrière-plan s'il reste un transport en route
    if (c.features.freightExchange) FreightTracker.I.resume();
    // zones où des passagers attendent : rafraîchies chaque minute
    _loadDemand();
    _demandTimer = Timer.periodic(const Duration(seconds: 60), (_) {
      _loadDemand();
      if (_ride == null) _loadDashboard(); // gains du jour à jour, y compris après minuit
    });
    _loadDashboard();
  }

  /// Priorité et gains du jour (jour local du téléphone)
  Future<void> _loadDashboard() async {
    // deux appels indépendants : l'un peut échouer sans bloquer l'autre
    try {
      final p = Map<String, dynamic>.from(await Api.I.get('/driver/me/priority'));
      if (mounted) setState(() => _priority = (p['points'] as num?)?.toInt());
    } catch (_) {/* on garde la dernière valeur */}
    try {
      // « aujourd'hui » calculé par le serveur dans le fuseau de la marque
      final e = Map<String, dynamic>.from(await Api.I.get('/driver/earnings?days=1'));
      final today = Map<String, dynamic>.from((e['today'] as Map?) ?? const {});
      if (mounted) {
        setState(() {
          _todayEarnings = (today['earnings'] as num?)?.toInt() ?? 0;
          _todayRides = (today['rides'] as num?)?.toInt() ?? 0;
        });
      }
    } catch (_) {/* on garde la dernière valeur */}
  }

  Future<void> _loadDemand() async {
    if (_ride != null) return;
    try {
      final d = await Api.I.get('/driver/demand');
      if (!mounted) return;
      setState(() => _demand = [
            for (final z in d['zones'] as List)
              CircleMarker(
                point: LatLng((z['lat'] as num).toDouble(), (z['lng'] as num).toDouble()),
                radius: 280,
                useRadiusInMeter: true,
                color: Palette.sun.withValues(alpha: .12 + .3 * (z['intensity'] as num).toDouble()),
                borderColor: Palette.sun.withValues(alpha: .6),
                borderStrokeWidth: 1,
              ),
          ]);
    } catch (_) {/* réseau : on garde la dernière carte */}
  }

  @override
  void dispose() {
    _gps?.cancel();
    _rt?.cancel();
    _offerTimer?.cancel();
    _demandTimer?.cancel();
    WakelockPlus.disable();
    super.dispose();
  }

  Future<void> _loadCurrent() async {
    try {
      final r = await Api.I.get('/rides/current');
      if (r != null) setState(() => _ride = RideView(Map<String, dynamic>.from(r)));
    } catch (_) {}
  }

  Future<void> _startGps() async {
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
      if (mounted) toast(context, 'La localisation est indispensable pour recevoir des courses.');
      return;
    }
    // Android : service de premier plan (notification permanente) pour que le GPS
    // continue quand le chauffeur passe sur WhatsApp ou Maps ; iOS : mode arrière-plan.
    final LocationSettings settings = switch (defaultTargetPlatform) {
      TargetPlatform.android => AndroidSettings(
          accuracy: LocationAccuracy.high,
          distanceFilter: 15,
          intervalDuration: const Duration(seconds: 5),
          foregroundNotificationConfig: ForegroundNotificationConfig(
            notificationTitle: '${c.branding.appName} Chauffeur',
            notificationText: 'Localisation active : vous pouvez recevoir des courses',
            enableWakeLock: true,
            setOngoing: true,
          ),
        ),
      TargetPlatform.iOS => AppleSettings(
          accuracy: LocationAccuracy.high,
          distanceFilter: 15,
          activityType: ActivityType.automotiveNavigation,
          pauseLocationUpdatesAutomatically: false,
          allowBackgroundLocationUpdates: true,
          showBackgroundLocationIndicator: true,
        ),
      _ => const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 15),
    };
    _gps = Geolocator.getPositionStream(locationSettings: settings).listen((p) {
      final first = _me == null;
      setState(() => _me = LatLng(p.latitude, p.longitude));
      if (first) _map.move(_me!, 15);
      if (!_online) return;
      final payload = {'lat': p.latitude, 'lng': p.longitude, 'heading': p.heading};
      if (Realtime.I.connected) {
        Realtime.I.emit('driver:location', payload);
      } else if (DateTime.now().difference(_lastHttpPing).inSeconds > 10) {
        _lastHttpPing = DateTime.now();
        Api.I.post('/driver/location', payload).catchError((_) => null);
      }
    });
  }

  void _onEvent((String, Map<String, dynamic>) e) {
    final (name, data) = e;
    if (name == 'freight:silence') {
      FreightTracker.I.resume();
      if (mounted) toast(context, 'Suivi de votre transport relancé : vérifiez la localisation et le réseau.');
      return;
    }
    if (name == 'freight:assigned' && mounted) toast(context, 'Une charge vous est attribuée : voir « Plus de services » → Bourse de fret');
    // une course suivante peut arriver pendant la course en cours (commande en chaîne)
    if (name == 'ride:offer' && (_ride == null || (data['chained'] == true && _nextRideId == null))) {
      _offerTimer?.cancel();
      setState(() {
        _offer = data;
        _offerLeft = (data['expiresInSeconds'] as num).toInt();
      });
      _offerTimer = Timer.periodic(const Duration(seconds: 1), (t) {
        if (_offerLeft <= 1) {
          t.cancel();
          setState(() => _offer = null);
        } else {
          setState(() => _offerLeft--);
        }
      });
    } else if (name == 'ride:request' && _ride == null) {
      setState(() => _requests[data['rideId']] = data);
    } else if (name == 'ride:request_closed') {
      setState(() { _requests.remove(data['rideId']); _bidSent.remove(data['rideId']); });
    } else if (name == 'ride:update' && data['status'] == 'accepted' && _bidSent.contains(data['rideId']) && _ride == null) {
      // le passager a choisi notre offre
      _requests.clear();
      _bidSent.clear();
      Api.I.get('/rides/${data['rideId']}').then((r) => setState(() => _ride = RideView(Map<String, dynamic>.from(r))));
    } else if (name == 'chat:message' && data['rideId'] == _ride?.id && data['senderRole'] != 'driver') {
      setState(() => _unread++);
    } else if (name == 'safety:check' && data['rideId'] == _ride?.id) {
      showSafetyCheck(context, _ride!.id);
    } else if (name == 'wallet:low') {
      toast(context, data['message'] ?? 'Solde insuffisant');
    } else if (name == 'driver:offline') {
      WakelockPlus.disable();
      setState(() => _online = false);
      toast(context, 'Vous avez été mis hors ligne : position GPS non reçue depuis 10 minutes.');
    } else if (name == 'tip:received') {
      toast(context, 'Pourboire reçu : ${formatMoney(data['amount'], c.currency)} 🎉');
    } else if (name == 'incentive:reached') {
      toast(context, 'Objectif atteint : prime de ${formatMoney(data['bonus'], c.currency)} versée !');
    } else if (name == 'ride:update' && data['rideId'] == _nextRideId && '${data['status']}'.startsWith('cancelled')) {
      // la course suivante a été annulée par le passager
      setState(() => _nextRideId = null);
      if (mounted) toast(context, 'La course suivante a été annulée par le passager');
    } else if (name == 'ride:next-active') {
      // fin de la course en cours : la course suivante prend le relais (après l'écran de fin, s'il est affiché)
      setState(() => _nextRideId = data['rideId']);
      if (_ride == null) _openNext();
    } else if (name == 'ride:offer_expired' && _offer?['rideId'] == data['rideId']) {
      _offerTimer?.cancel();
      setState(() => _offer = null);
    } else if ((name == 'ride:update' || name == 'payment:update') && data['rideId'] == _ride?.id) {
      _refreshRide();
    } else if (name == 'cod:paid' && data['rideId'] == _ride?.id) {
      // le destinataire vient de payer le colis par mobile money : la remise est possible
      _refreshRide();
      if (mounted) toast(context, 'Colis payé par le destinataire ✔ Vous pouvez le remettre.');
    }
  }

  Future<void> _refreshRide() async {
    if (_ride == null) return;
    final r = RideView(Map<String, dynamic>.from(await Api.I.get('/rides/${_ride!.id}')));
    setState(() => _ride = r);
    if (r.status.startsWith('cancelled')) {
      if (mounted) toast(context, 'Course annulée');
      setState(() => _ride = null);
    }
  }

  Future<void> _toggleOnline() async {
    if (_me == null) return toast(context, 'Position GPS en attente…');
    setState(() => _busy = true);
    try {
      if (_online) {
        await Api.I.post('/driver/offline');
        WakelockPlus.disable();
      } else {
        await Api.I.post('/driver/online', {'lat': _me!.latitude, 'lng': _me!.longitude});
        WakelockPlus.enable();
      }
      setState(() => _online = !_online);
    } on ApiException catch (e) {
      final code = e.body?['code'];
      if (code == 'SELFIE_REQUIRED' && mounted) {
        setState(() => _busy = false);
        if (await ensureSelfie(context, reason: 'Avant de prendre des clients, confirmez que c’est bien vous au volant.')) return _toggleOnline();
        return;
      }
      if (code == 'LOW_BALANCE' && mounted) {
        toast(context, e.message);
        Navigator.push(context, MaterialPageRoute(builder: (_) => WalletScreen(config: c)));
      } else if (mounted) {
        toast(context, e.message);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _act(Future<dynamic> Function() f) async {
    setState(() => _busy = true);
    try {
      final r = await f();
      if (r is Map && r['id'] != null) setState(() => _ride = RideView(Map<String, dynamic>.from(r)));
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _noShow(RideView r) async {
    setState(() => _busy = true);
    try {
      final res = await Api.I.post('/rides/${r.id}/no-show');
      if (!mounted) return;
      final fee = ((res['fee'] as num?) ?? 0).toInt();
      toast(context, fee > 0 ? 'Course close · ${formatMoney(fee, r.currency)} de frais d’attente pour vous' : 'Course close sans pénalité');
      setState(() => _ride = null);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept() async {
    final id = _offer!['rideId'];
    final chained = _offer!['chained'] == true && _ride != null;
    _offerTimer?.cancel();
    setState(() => _offer = null);
    if (!chained) return _act(() => Api.I.post('/rides/$id/accept'));
    // course suivante : on garde la course en cours à l'écran
    try {
      await Api.I.post('/rides/$id/accept');
      setState(() => _nextRideId = id);
      if (mounted) toast(context, 'Course suivante acceptée : elle démarrera après celle-ci');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message);
    }
  }

  /// Affiche la course suivante devenue active
  Future<void> _openNext() async {
    final id = _nextRideId;
    if (id == null) return;
    try {
      final view = RideView(Map<String, dynamic>.from(await Api.I.get('/rides/$id')));
      if (!mounted) return;
      // annulée entre-temps : on reste disponible pour de nouvelles offres
      setState(() { if (view.isActive) _ride = view; _nextRideId = null; });
    } catch (_) {
      if (mounted) setState(() => _nextRideId = null);
    }
  }

  /// Ma priorité : points qui font passer en premier, et comment en gagner
  Future<void> _showPriority() async {
    try {
      final p = Map<String, dynamic>.from(await Api.I.get('/driver/me/priority'));
      if (!mounted) return;
      showModalBottomSheet(context: context, showDragHandle: true, builder: (_) => SafeArea(child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(16), children: [
        Text('Ma priorité : ${p['points']} points', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        const SizedBox(height: 6),
        Text(p['rule'] ?? '', style: const TextStyle(color: Palette.muted)),
        for (final i in (p['items'] as List)) ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(i['label']),
          subtitle: Text(i['hint']),
          trailing: Text('${(i['points'] as num) > 0 ? '+' : ''}${i['points']}', style: TextStyle(fontWeight: FontWeight.w800, color: (i['points'] as num) < 0 ? Colors.red : Colors.green)),
        ),
      ])));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message);
    }
  }

  Future<void> _start() async {
    final r = _ride!;
    // déménagement / fret : photo de l'état du chargement avant de partir (litiges, assurance)
    if ((r.serviceType == 'moving' || r.serviceType == 'freight') && !((r.raw['proofPhotos'] as List?) ?? const []).any((p) => p['stage'] == 'pickup')) {
      if (!await captureProof(context, r.id, 'pickup')) return;
      await _loadCurrent();
    }
    if (!mounted) return;
    final ctl = TextEditingController();
    final pin = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Code du passager'),
        content: TextField(controller: ctl, keyboardType: TextInputType.number, maxLength: 4, autofocus: true, textAlign: TextAlign.center, style: const TextStyle(fontSize: 28, letterSpacing: 10)),
        actions: [FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text), child: const Text('Démarrer'))],
      ),
    );
    if (pin == null || pin.length != 4) return;
    await _act(() => Api.I.post('/rides/${_ride!.id}/start', {'pin': pin}));
  }

  Future<void> _bid(String rideId, int? amount) async {
    try {
      await Api.I.post('/rides/$rideId/bid', {if (amount != null) 'amount': amount});
      setState(() => _bidSent.add(rideId));
      if (mounted) toast(context, 'Offre envoyée, en attente du passager');
    } catch (e) {
      if (mounted) toast(context, e.toString());
      setState(() => _requests.remove(rideId));
    }
  }

  Future<void> _complete() async {
    String? code;
    final r = _ride!;
    final heavy = r.serviceType == 'moving' || r.serviceType == 'freight';
    // déménagement / fret : photo du chargement livré avant de terminer
    if (heavy && !((r.raw['proofPhotos'] as List?) ?? const []).any((p) => p['stage'] == 'dropoff')) {
      if (!await captureProof(context, r.id, 'dropoff')) return;
      await _loadCurrent();
    }
    // paiement à la livraison : l'argent doit être en main avant de remettre le colis
    final cod = r.raw['codAmount'] as int?;
    // sans espèces (Niger) : le destinataire paie par mobile money, la remise attend son paiement
    if (cod != null && !_cashOk && r.raw['codCollectedAt'] == null) {
      final resend = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Icons.phone_android, size: 40),
          title: Text('${formatMoney(cod, r.currency)} pas encore payés'),
          content: const Text('Le destinataire paie le colis par mobile money avec le lien reçu par SMS. Remettez le colis dès que le paiement est confirmé : vous ne prenez pas d’argent.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Attendre')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Renvoyer le lien')),
          ],
        ),
      );
      if (resend == true) {
        try {
          await Api.I.post('/rides/${r.id}/cod-link', {});
          if (mounted) toast(context, 'Lien de paiement renvoyé au destinataire');
        } catch (e) {
          if (mounted) toast(context, e.toString());
        }
      }
      return;
    }
    var cashConfirmed = false;
    if (cod != null && _cashOk && r.raw['codCollectedAt'] == null) {
      final got = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Icons.payments_outlined, size: 40),
          title: Text('Encaissez ${formatMoney(cod, r.currency)}'),
          content: const Text('Le destinataire paie le colis en espèces (ou par mobile money avec le lien reçu par SMS : dans ce cas, attendez « Colis payé »). Les espèces sont retenues sur votre portefeuille : vous les reversez en rechargeant votre portefeuille par mobile money.'),
          actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Pas encore')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('J’ai encaissé'))],
        ),
      );
      if (got != true || !mounted) return;
      cashConfirmed = true;
    }
    if (r.serviceType != 'ride') {
      final ctl = TextEditingController();
      code = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(r.serviceType == 'delivery' ? 'Code du destinataire' : 'Code de livraison du client'),
          content: TextField(controller: ctl, keyboardType: TextInputType.number, maxLength: 4, autofocus: true, textAlign: TextAlign.center, style: const TextStyle(fontSize: 28, letterSpacing: 10)),
          actions: [FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text), child: const Text('Valider la remise'))],
        ),
      );
      if (code == null) return;
    }
    await _act(() => Api.I.post('/rides/${_ride!.id}/complete', {if (code != null) 'deliveryCode': code, if (cashConfirmed) 'codCash': true}));
  }

  Future<void> _setDestination(LatLng p) async {
    try {
      final r = await Api.I.post('/driver/destination', {'lat': p.latitude, 'lng': p.longitude});
      setState(() { _destination = p; _pickDestination = false; });
      if (mounted) toast(context, 'Courses vers cette direction uniquement (4 h). Encore ${r['usesLeftToday']} utilisation(s) aujourd’hui.');
    } catch (e) {
      setState(() => _pickDestination = false);
      if (mounted) toast(context, e.toString());
    }
  }

  void _navigate(LatLng to) => launchUrl(Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${to.latitude},${to.longitude}'), mode: LaunchMode.externalApplication);

  @override
  Widget build(BuildContext context) {
    final b = c.branding;
    return Scaffold(
      appBar: AppBar(
        title: Text(_online ? 'En ligne' : 'Hors ligne'),
        backgroundColor: Palette.night.withValues(alpha: .6),
        flexibleSpace: AnimatedContainer(duration: const Duration(milliseconds: 500), decoration: BoxDecoration(gradient: LinearGradient(colors: _online ? [b.primary.withValues(alpha: .35), b.secondary.withValues(alpha: .15)] : [Palette.surface, Palette.night]))),
        actions: [
          IconButton(icon: const Icon(Icons.account_balance_wallet), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => WalletScreen(config: c)))),
          PopupMenuButton<String>(onSelected: (v) {
            if (v == 'priority') _showPriority();
            if (v == 'dossier') Navigator.push(context, MaterialPageRoute(builder: (_) => OnboardingScreen(config: c, driver: widget.driver, onChanged: widget.onProfileChanged)));
            if (v == 'fuel') Navigator.push(context, MaterialPageRoute(builder: (_) => FuelScreen(lat: (_me ?? c.cities.first.center).latitude, lng: (_me ?? c.cities.first.center).longitude)));
            if (v == 'growth') Navigator.push(context, MaterialPageRoute(builder: (_) => GrowthScreen(config: c)));
            if (v == 'more') Navigator.push(context, MaterialPageRoute(builder: (_) => MoreScreen(config: c)));
            if (v == 'dest') {
              if (_destination != null) {
                Api.I.delete('/driver/destination');
                setState(() => _destination = null);
              } else {
                setState(() => _pickDestination = true);
                toast(context, 'Touchez la carte à l’endroit où vous voulez aller');
              }
            }
            if (v == 'support') openWhatsapp(c.supportWhatsapp ?? c.supportPhone);
            if (v == 'logout') { Realtime.I.disconnect(); Api.I.logout(); }
            if (v == 'account') Navigator.push(context, MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(title: const Text('Mon compte')), body: ListView(children: const [AccountActions(driver: true)]))));
          }, itemBuilder: (_) => [const PopupMenuItem(value: 'priority', child: Text('Ma priorité')), const PopupMenuItem(value: 'dossier', child: Text('Mon dossier (permis, assurance, pièces)')), const PopupMenuItem(value: 'fuel', child: Text('Carburant autour de moi')), const PopupMenuItem(value: 'more', child: Text('Plus de services')), const PopupMenuItem(value: 'growth', child: Text('Forfaits & objectifs')), PopupMenuItem(value: 'dest', child: Text(_destination == null ? 'Ma destination' : 'Retirer ma destination')), PopupMenuItem(value: 'support', child: Text(tr('support'))), const PopupMenuItem(value: 'account', child: Text('Mon compte')), PopupMenuItem(value: 'logout', child: Text(tr('logout')))]),
        ],
      ),
      body: Stack(children: [
        BrandMap(
          controller: _map,
          center: _me ?? c.cities.first.center,
          onTap: (_, p) { if (_pickDestination) _setDestination(p); },
          circles: _ride == null ? _demand : const [],
          markers: [
            if (_destination != null) pin(_destination!, Colors.purple, Icons.home_work),
            if (_ride != null) for (final st in _ride!.stops) pin(LatLng((st['lat'] as num).toDouble(), (st['lng'] as num).toDouble()), Colors.orange.shade800, Icons.adjust, size: 28),
            if (_me != null) vehicleMarker(_me!, _online ? b.primary : Palette.muted, icon: Icons.navigation),
            if (_ride != null) pin(_ride!.pickup, Colors.green.shade700, Icons.person_pin_circle),
            if (_ride != null) pin(_ride!.dropoff, Colors.red.shade700, Icons.flag),
          ],
        ),
        Align(alignment: Alignment.bottomCenter, child: _bottom()),
        // priorité, gains et courses du jour, comme dans les apps chauffeur des grands services
        if (_ride == null && _offer == null && _requests.isEmpty)
          Positioned(
            top: 10,
            left: 12,
            right: 12,
            child: DriverDashboard(
              branding: c.branding,
              online: _online,
              priorityPoints: _priority,
              todayEarnings: _todayEarnings,
              todayRides: _todayRides,
              currency: c.currency,
              onPriority: _showPriority,
              onEarnings: () => Navigator.push(context, MaterialPageRoute(builder: (_) => WalletScreen(config: c))).then((_) => _loadDashboard()),
            ),
          ),
        if (_offer != null) _offerCard(),
        if (_offer == null && _ride == null && _requests.isNotEmpty) _requestsList(),
      ]),
    );
  }

  Widget _bottom() {
    final r = _ride;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: const BoxDecoration(color: Palette.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(28)), border: Border(top: BorderSide(color: Palette.line))),
      child: SafeArea(
        top: false,
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 400),
          child: r == null
              ? Column(key: ValueKey(_online), mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (_online) Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    PulseRadar(color: c.branding.primary, size: 54),
                    const SizedBox(width: 6),
                    const Text('À l’écoute des demandes…', style: TextStyle(color: Palette.muted)),
                  ]),
                  const SizedBox(height: 8),
                  _online
                      ? OutlinedButton(onPressed: _busy ? null : _toggleOnline, child: Text(tr('go_offline')))
                      : GradientButton(branding: c.branding, busy: _busy, icon: Icons.power_settings_new, label: tr('go_online'), onPressed: _toggleOnline),
                ])
              : KeyedSubtree(key: ValueKey('${r.id}-${r.status}-${r.paymentStatus}'), child: _ridePanel(r)),
        ),
      ),
    );
  }

  Widget _ridePanel(RideView r) {
    final p = r.passenger ?? {};
    final target = r.status == 'in_progress' ? r.dropoff : r.pickup;
    final header = ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text('${p['firstName'] ?? 'Passager'} · ★ ${(p['rating'] as num?)?.toStringAsFixed(1) ?? '5.0'}'),
      subtitle: Text(r.status == 'in_progress' ? '→ ${r.dropoffAddress}' : '📍 ${r.pickupAddress}'),
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
        IconButton.filledTonal(onPressed: () => _navigate(target), icon: const Icon(Icons.directions)),
        if (r.status != 'completed') CallButton(rideId: r.id, target: 'passenger', masked: r.raw['maskedCalls'] == true, directPhone: p['phone']),
      ]),
    );
    final fare = Text('${formatMoney(r.fare, r.currency)} · ${c.paymentMethods.firstWhere((m) => m.method == r.paymentMethod, orElse: () => PaymentOption(r.paymentMethod, r.paymentMethod)).label}',
        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16));
    final waiting = r.status == 'arrived' ? r.waitingLabel() : null;
    final children = <Widget>[
      header,
      fare,
      if (waiting != null) Text('⏱ $waiting', style: const TextStyle(fontWeight: FontWeight.w600)),
      if (r.waitingFee > 0) Text('Attente facturée : ${formatMoney(r.waitingFee, r.currency)} (incluse dans le prix)'),
      if (_nextRideId != null || r.nextRideId != null) const Text('➡ Course suivante acceptée : elle s’affichera à la fin de celle-ci', style: TextStyle(fontWeight: FontWeight.w700, color: Colors.green)),
      if (r.serviceType == 'delivery') Text('📦 Colis pour ${r.raw['recipientName'] ?? ''} · ${r.raw['packageDescription'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w600)),
      if (r.raw['codAmount'] != null && r.raw['codCollectedAt'] != null) Text('✔ Colis payé par le destinataire (${formatMoney(r.raw['codAmount'] as int, r.currency)})', style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.green)),
      if (r.raw['codAmount'] != null && r.raw['codCollectedAt'] == null) Text(_cashOk
          ? '💵 À encaisser auprès du destinataire : ${formatMoney(r.raw['codAmount'] as int, r.currency)}'
          : '📱 Le destinataire paie ${formatMoney(r.raw['codAmount'] as int, r.currency)} par mobile money avant la remise', style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.deepOrange)),
      if (r.raw['cargo'] != null) ...[
        Text('${r.serviceType == 'moving' ? '🛋️ Déménagement' : '🚛 Fret'} : ${r.raw['cargo']['description']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        Text(cargoSummary(Map<String, dynamic>.from(r.raw['cargo']))),
        if (r.isActive)
          Align(alignment: Alignment.centerLeft, child: TextButton.icon(
            onPressed: () async { await captureProof(context, r.id, r.status == 'in_progress' ? 'dropoff' : 'pickup'); await _loadCurrent(); },
            icon: const Icon(Icons.photo_camera_outlined),
            label: Text('Photos preuves : ${((r.raw['proofPhotos'] as List?) ?? const []).length}'))),
      ],
      if (r.raw['riderName'] != null)
        Row(children: [
          Expanded(child: Text('👤 Passager : ${r.raw['riderName']}')),
          if (r.isActive) CallButton(rideId: r.id, target: 'rider', masked: r.raw['maskedCalls'] == true, directPhone: r.raw['riderPhone']),
        ]),
      if (r.serviceType == 'delivery' && r.isActive)
        Align(alignment: Alignment.centerLeft, child: TextButton.icon(
          onPressed: () => r.raw['maskedCalls'] == true ? maskedCall(context, r.id, 'recipient') : callPhone(r.raw['recipientPhone']),
          icon: const Icon(Icons.call), label: const Text('Appeler le destinataire'))),
      if (r.status == 'completed' && r.raw['commission'] != null)
        Text('Vous gagnez ${formatMoney(r.raw['driverEarning'] ?? 0, r.currency)} · commission ${formatMoney(r.raw['commission'], r.currency)}',
            style: const TextStyle(fontWeight: FontWeight.w600)),
      if (c.features.chat && r.isActive)
        TextButton.icon(
          onPressed: () { setState(() => _unread = 0); Navigator.push(context, MaterialPageRoute(builder: (_) => RideChat(rideId: r.id, myRole: 'driver', quickReplies: const ['Je suis arrivé', 'J’arrive dans 2 min', 'Embouteillages', 'Où êtes-vous ?']))); },
          icon: Badge(isLabelVisible: _unread > 0, label: Text('$_unread'), child: const Icon(Icons.chat_bubble_outline)),
          label: const Text('Messages'),
        ),
      const SizedBox(height: 10),
    ];
    switch (r.status) {
      case 'accepted':
        children.addAll([
          FilledButton(onPressed: _busy ? null : () => _act(() => Api.I.post('/rides/${r.id}/arrived')), child: Text(tr('i_arrived'))),
          TextButton(onPressed: () => _act(() => Api.I.post('/rides/${r.id}/cancel', {'reason': 'Annulée par le chauffeur'})), child: Text(tr('cancel'))),
        ]);
      case 'arrived':
        children.addAll([
          FilledButton(onPressed: _busy ? null : _start, child: Text(tr('start'))),
          // passager absent : clôture SANS pénalité et frais d'attente versés au chauffeur
          TextButton(onPressed: _busy ? null : () => _noShow(r), child: const Text('Passager absent')),
        ]);
      case 'in_progress':
        if (r.stops.isNotEmpty) children.add(Text('Arrêts : ${r.stops.map((x) => x['address'] ?? '').join(' → ')}'));
        children.add(FilledButton(onPressed: _busy ? null : _complete,
            child: Text(switch (r.serviceType) { 'delivery' => 'Remettre le colis', 'moving' || 'freight' => 'Livraison terminée', _ => tr('finish') })));
      case 'completed':
        final paid = r.paymentStatus == 'succeeded';
        children.addAll([
          if (r.paymentMethod == 'cash') Text('Encaissez ${formatMoney(r.fare, r.currency)} en espèces', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
          if (r.paymentMethod != 'cash' && !paid) ...[
            const Text('Paiement mobile en attente…'),
            OutlinedButton(onPressed: () => _act(() => Api.I.post('/rides/${r.id}/collect-cash')), child: Text(tr('cash_received'))),
          ],
          if (paid && r.paymentMethod != 'cash') const Text('Paiement reçu ✔', style: TextStyle(color: Colors.green, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: () async {
              try { await Api.I.post('/rides/${r.id}/rate', {'rating': 5}); } catch (_) {}
              setState(() => _ride = null);
              _loadDashboard();
              if (_nextRideId != null) await _openNext();
            },
            child: const Text('Course suivante'),
          ),
        ]);
    }
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
  }

  // demandes à prix proposé : accepter le prix ou faire une contre-offre
  Widget _requestsList() {
    final list = _requests.values.toList();
    return Positioned(
      left: 8,
      right: 8,
      top: 8,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 360),
        child: ListView(shrinkWrap: true, children: list.map((o) {
          final id = o['rideId'] as String;
          final price = o['offeredFare'] as int;
          final sent = _bidSent.contains(id);
          return FadeSlideIn(child: Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Text(formatMoney(price, o['currency']), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
                  const SizedBox(width: 8),
                  if (o['serviceType'] != null && o['serviceType'] != 'ride') Chip(label: Text(serviceInfo[o['serviceType']]?.$1 ?? '')),
                  const Spacer(),
                  Text('à ${((o['distanceToPickupM'] as num) / 1000).toStringAsFixed(1)} km'),
                ]),
                Text('📍 ${o['pickup']['address']}\n🏁 ${o['dropoff']['address']} · ${((o['tripDistanceM'] as num) / 1000).toStringAsFixed(1)} km'),
                if (o['codAmount'] != null) Text(_cashOk
                    ? '💵 À encaisser à la livraison : ${formatMoney(o['codAmount'] as int, o['currency'])} (retenu sur votre portefeuille)'
                    : '📱 Colis de ${formatMoney(o['codAmount'] as int, o['currency'])} payé par le destinataire par mobile money : vous ne portez pas d’argent', style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.deepOrange)),
                if (o['cargo'] != null) Text('${o['cargo']['description']}\n${cargoSummary(Map<String, dynamic>.from(o['cargo']))}', style: const TextStyle(fontWeight: FontWeight.w600)),
                if (o['scheduledAt'] != null) Text('🗓️ Prévu le ${DateTime.parse(o['scheduledAt']).toLocal().toString().substring(0, 16)}'),
                const SizedBox(height: 8),
                sent
                    ? const Text('Offre envoyée, en attente du passager…', textAlign: TextAlign.center)
                    : Row(children: [
                        for (final plus in [200, 500])
                          Padding(padding: const EdgeInsets.only(right: 6), child: OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 42)), onPressed: () => _bid(id, price + plus), child: Text('+$plus'))),
                        Expanded(child: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 42)), onPressed: () => _bid(id, null), child: Text('Accepter ${formatMoney(price, o['currency'])}'))),
                      ]),
              ]),
            ),
          ));
        }).toList()),
      ),
    );
  }

  Widget _offerCard() {
    final o = _offer!;
    return Positioned(
      left: 12,
      right: 12,
      top: 12,
      child: FadeSlideIn(child: GlassCard(
        padding: const EdgeInsets.all(16),
        child: Padding(
          padding: EdgeInsets.zero,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Text(o['chained'] == true ? 'Course suivante' : 'Nouvelle course', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: c.branding.primary)),
              const Spacer(),
              SizedBox(
                width: 40,
                height: 40,
                child: Stack(alignment: Alignment.center, children: [
                  CircularProgressIndicator(value: _offerLeft / ((_offer?['expiresInSeconds'] as num?) ?? 15), strokeWidth: 3.5, color: c.branding.primary, backgroundColor: Palette.line),
                  Text('$_offerLeft', style: const TextStyle(fontWeight: FontWeight.w800)),
                ]),
              ),
            ]),
            const SizedBox(height: 6),
            Text(formatMoney(o['fare'] as int, o['currency']), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900)),
            Text('À ${((o['distanceToPickupM'] as num) / 1000).toStringAsFixed(1)} km${o['etaToPickupS'] != null ? ' (${((o['etaToPickupS'] as num) / 60).ceil()} min)' : ''} · trajet ${((o['tripDistanceM'] as num) / 1000).toStringAsFixed(1)} km'),
            if (o['chained'] == true) const Text('Près de la destination de votre course : elle démarre quand vous l’aurez terminée.', style: TextStyle(color: Palette.muted)),
            const SizedBox(height: 6),
            Text('📍 ${o['pickup']['address']}'),
            Text('🏁 ${o['dropoff']['address']}'),
            if (o['note'] != null) Text('💬 ${o['note']}'),
            Text(c.paymentMethods.firstWhere((m) => m.method == o['paymentMethod'], orElse: () => PaymentOption('', o['paymentMethod'])).label),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: OutlinedButton(onPressed: () { Api.I.post('/rides/${o['rideId']}/decline'); _offerTimer?.cancel(); setState(() => _offer = null); }, child: Text(tr('decline')))),
              const SizedBox(width: 10),
              Expanded(flex: 2, child: GradientButton(branding: c.branding, onPressed: _accept, label: tr('accept'))),
            ]),
          ]),
        ),
      )),
    );
  }
}
