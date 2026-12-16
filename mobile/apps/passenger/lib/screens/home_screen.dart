import 'dart:async';
import 'package:flutter/material.dart';
import '../widgets/home_widgets.dart';
import 'account_screen.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:taago_core/taago_core.dart';
import 'services_screen.dart';
import 'vitrine_screen.dart';
import 'ride_screen.dart';

/// Accueil passager : course ou colis, départ / arrêts / destination sur la carte,
/// lieux favoris, prix fixe ou « proposer mon prix », réservation, commande pour un proche.
class HomeScreen extends StatefulWidget {
  final TenantConfig config;
  const HomeScreen({super.key, required this.config});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

enum _Tap { pickup, stop, dropoff }

class _HomeScreenState extends State<HomeScreen> {
  final _map = MapController();
  Place? _pickup, _dropoff;
  final List<Place> _stops = [];
  _Tap _tapMode = _Tap.dropoff;
  List<Quote>? _quotes;
  /// Voitures libres autour du départ (positions approchées) et destinations fréquentes
  List<Map<String, dynamic>> _cars = [];
  List<Map<String, dynamic>> _frequent = [];
  Timer? _carsTimer;
  bool _rideOpen = false;
  /// Délai de la voiture libre la plus proche (toutes catégories), pour la tuile « Course »
  int? _etaMin;
  String? _selected;
  late String _payment = widget.config.paymentMethods.isEmpty ? 'cash' : widget.config.paymentMethods.first.method;
  String? _promo;
  bool _busy = false;
  List<Map<String, dynamic>> _places = [];

  // options
  String _service = 'ride'; // ride | delivery | moving | freight
  Map<String, dynamic>? _cargo; // déménagement, fret
  bool get _heavy => _service == 'moving' || _service == 'freight';
  bool _offerMode = false;
  int? _offer;
  DateTime? _scheduledAt;
  String? _riderName, _riderPhone;
  String? _recipientName, _recipientPhone, _package;
  int? _cod; // paiement à la livraison : montant encaissé par le livreur pour moi
  // version 9 : offre de saison, point relais, adresse mémorisée du destinataire, repère
  List<Map<String, dynamic>> _offers = [];
  String? _offerCode, _offerLabel, _relayId, _relayName, _landmark;
  int? _units;
  bool _knownAvailable = false, _useKnown = false;

  TenantConfig get c => widget.config;
  Features get f => c.features;

  @override
  void initState() {
    super.initState();
    _locate();
    _resumeActiveRide();
    _loadPlaces();
    _loadOffers();
    // voitures autour du point de départ, rafraîchies toutes les 20 secondes
    _carsTimer = Timer.periodic(const Duration(seconds: 20), (_) => _loadCars());
  }

  @override
  void dispose() {
    _carsTimer?.cancel();
    super.dispose();
  }

  Future<void> _loadCars() async {
    final p = _pickup?.point;
    if (p == null || _rideOpen) return;
    try {
      // délai et voitures du service choisi (pas de camion pour la tuile « Course »)
      final service = _service == 'delivery' || _service == 'moving' || _service == 'freight' ? _service : 'ride';
      final r = await Api.I.get('/rides/nearby?lat=${p.latitude}&lng=${p.longitude}&service=$service');
      final etas = ((r['classes'] as List?) ?? const []).map((e) => (e as Map)['etaMin']).whereType<num>().map((e) => e.toInt()).toList()..sort();
      if (mounted) {
        setState(() {
          _cars = ((r['cars'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
          _etaMin = etas.isEmpty ? null : etas.first;
        });
      }
    } catch (_) {
      // hors zone ou réseau : pas de délai affiché plutôt qu'un délai faux
      if (mounted) setState(() { _cars = []; _etaMin = null; });
    }
  }

  Future<void> _loadOffers() async {
    if (!c.features.seasonal) return;
    try {
      final l = await Api.I.get('/offers/seasonal') as List;
      if (mounted) setState(() => _offers = l.map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (_) {}
  }

  /// Offre de saison pour le service choisi (ex. moutons de Tabaski)
  Future<void> _pickOffer(Map<String, dynamic> o) async {
    final v = await askForm(context, o['title'] as String, [Ask('units', 'Nombre (${o['unitLabel']})', type: TextInputType.number, initial: '${_units ?? 1}')],
        intro: '${o['description'] ?? ''} ${formatMoney(o['unitFee'] as int, c.currency)} par ${o['unitLabel']}, ajouté au prix du trajet.');
    if (v == null) return;
    final n = int.tryParse(v['units'] ?? '');
    setState(() {
      _offerCode = n == null || n < 1 ? null : o['code'] as String;
      _offerLabel = n == null || n < 1 ? null : '$n ${o['unitLabel']}';
      _units = n;
    });
    if (_dropoff != null) _quote();
  }

  /// Colis déposé dans un point relais de quartier (retrait contre code)
  Future<void> _pickRelay() async {
    final pos = _pickup?.point;
    final r = await attempt(context, () => Api.I.get('/relay-points${pos != null ? '?lat=${pos.latitude}&lng=${pos.longitude}' : ''}'));
    if (r == null || !mounted) return;
    final list = (r as List).cast<Map>();
    if (list.isEmpty) return toast(context, 'Aucun point relais pour le moment');
    final v = await askForm(context, 'Point relais', [
      Ask('id', 'Boutique', choices: {
        'home': 'Livraison à domicile',
        for (final x in list) x['id'] as String: '${x['name']}${x['distanceM'] != null ? ' · ${((x['distanceM'] as num) / 1000).toStringAsFixed(1)} km' : ''}',
      }),
    ], intro: 'Le destinataire retire son colis quand il veut, avec le code reçu par SMS.');
    if (v == null) return;
    final chosen = list.where((x) => x['id'] == v['id']).toList();
    setState(() {
      _relayId = chosen.isEmpty ? null : chosen.first['id'] as String;
      _relayName = chosen.isEmpty ? null : chosen.first['name'] as String;
      if (_relayId != null) _cod = null;
    });
  }

  Future<void> _loadPlaces() async {
    try {
      // favoris, puis lieux où le passager va souvent à cette heure-ci
      final d = await Api.I.get('/me/destinations');
      if (!mounted) return;
      setState(() {
        _places = ((d['saved'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e)).toList();
        _frequent = ((d['frequent'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e)).toList();
      });
    } catch (_) {}
  }

  Future<void> _resumeActiveRide() async {
    try {
      final r = await Api.I.get('/rides/current');
      if (r != null && mounted) _openRide(RideView(Map<String, dynamic>.from(r)));
    } catch (_) {}
  }

  Future<void> _locate() async {
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition();
      final p = LatLng(pos.latitude, pos.longitude);
      setState(() => _pickup = Place('Ma position', p));
      _map.move(p, 15);
      _loadCars();
    } catch (_) {}
  }

  void _setPoint(Place p) {
    final pickupChanged = _tapMode == _Tap.pickup;
    setState(() {
      switch (_tapMode) {
        case _Tap.pickup:
          _pickup = p;
        case _Tap.stop:
          if (_stops.length < 2) _stops.add(p);
        case _Tap.dropoff:
          _dropoff = p;
      }
      _tapMode = _Tap.dropoff;
      _quotes = null;
    });
    if (pickupChanged) _loadCars();
    if (_pickup != null && _dropoff != null) _quote();
  }

  void _onTap(TapPosition _, LatLng p) {
    final label = switch (_tapMode) { _Tap.pickup => 'Point de départ choisi', _Tap.stop => 'Arrêt ${_stops.length + 1}', _Tap.dropoff => 'Destination choisie' };
    if (_pickup == null) _tapMode = _Tap.pickup;
    _setPoint(Place(label, p));
  }

  Map<String, dynamic> get _trip => {
        'pickupLat': _pickup!.point.latitude,
        'pickupLng': _pickup!.point.longitude,
        'dropoffLat': _dropoff!.point.latitude,
        'dropoffLng': _dropoff!.point.longitude,
        if (_stops.isNotEmpty) 'stops': _stops.map((s) => {'lat': s.point.latitude, 'lng': s.point.longitude, 'address': s.label}).toList(),
        if (_promo != null && !_offerMode) 'promoCode': _promo,
        'serviceType': _service,
        if (_heavy && _cargo != null) 'cargo': _cargo,
        if (_offerCode != null) ...{'offerCode': _offerCode, 'units': _units},
        if (_relayId != null) 'relayPointId': _relayId,
        if (_useKnown && _relayId == null && _recipientPhone != null) ...{'useKnownAddress': true, 'recipientPhone': _recipientPhone},
      };

  Quote? get _q => _quotes?.firstWhere((q) => q.code == _selected, orElse: () => _quotes!.first);

  /// Tuiles de l'accueil : un service de course, la vitrine (repas, boutiques) ou tous les services
  void _onTile(String k, TenantConfig c) {
    if (k == 'more') {
      Navigator.push(context, MaterialPageRoute(builder: (_) => ServicesScreen(config: c)));
    } else if (k == 'food' || k == 'shops') {
      Navigator.push(context, MaterialPageRoute(builder: (_) => VitrineScreen(config: c, kind: k == 'food' ? 'restaurant' : 'boutique')));
    } else {
      _pickService(k);
    }
  }

  /// Choix du service : déménagement et fret demandent d'abord la description du chargement
  Future<void> _pickService(String s) async {
    if (s == 'moving' || s == 'freight') {
      final c = await showCargoSheet(context, s, _service == s ? _cargo : null);
      if (c == null) return;
      setState(() { _service = s; _cargo = c; _offerMode = false; });
    } else {
      setState(() { _service = s; _cargo = null; });
    }
    _loadCars(); // voitures et délai du service choisi
    if (_pickup != null && _dropoff != null) _quote();
  }

  Future<void> _editCargo() async {
    final c = await showCargoSheet(context, _service, _cargo);
    if (c == null) return;
    setState(() => _cargo = c);
    if (_dropoff != null) _quote();
  }

  Future<void> _quote() async {
    if (_heavy && _cargo == null) return _editCargo();
    setState(() => _busy = true);
    try {
      final r = await Api.I.post('/rides/quote', _trip);
      final qs = (r['quotes'] as List).map((q) => Quote.fromJson(Map<String, dynamic>.from(q))).toList();
      setState(() {
        _quotes = qs;
        if (!qs.any((q) => q.code == _selected)) _selected = _service == 'delivery' && qs.any((q) => q.code == 'moto') ? 'moto' : qs.first.code;
        final none = (r['unavailable'] as List?) ?? const [];
        if (none.isNotEmpty && _heavy) toast(context, 'Non proposés : ${none.map((u) => '${u['name']} (${u['reason']})').join(', ')}');
        _offer = _q!.fare;
      });
    } catch (e) {
      if (mounted) toast(context, e.toString());
      if (e is ApiException && _promo != null) setState(() => _promo = null);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _order() async {
    if (_service == 'delivery' && (_recipientPhone == null || _recipientName == null)) {
      await _deliverySheet();
      if (_recipientPhone == null) return;
    }
    setState(() => _busy = true);
    try {
      final r = await Api.I.post('/rides', {
        ..._trip,
        'vehicleClassCode': _selected,
        'paymentMethod': _payment,
        'pickupAddress': _pickup!.label,
        'dropoffAddress': _dropoff!.label,
        if (_offerMode) ...{'pricingMode': 'offer', 'offeredFare': _offer},
        if (_scheduledAt != null) 'scheduledAt': _scheduledAt!.toUtc().toIso8601String(),
        if (_riderPhone != null) ...{'riderName': _riderName, 'riderPhone': _riderPhone},
        if (_service == 'delivery') ...{'recipientName': _recipientName, 'recipientPhone': _recipientPhone, 'packageDescription': _package, if (_cod != null && _relayId == null) 'codAmount': _cod},
        if (_landmark != null) 'dropoffLandmark': _landmark,
        // déménagement / fret : contact à l'arrivée facultatif (il reçoit le code de livraison)
        if (_heavy && _recipientPhone != null) ...{'recipientName': _recipientName, 'recipientPhone': _recipientPhone},
      });
      final ride = RideView(Map<String, dynamic>.from(r));
      if (ride.status == 'scheduled') {
        if (mounted) toast(context, 'Course réservée ✔ Nous chercherons un chauffeur 15 min avant.');
        _reset();
      } else {
        _openRide(ride);
      }
    } on ApiException catch (e) {
      if (e.body?['code'] == 'SELFIE_REQUIRED' && mounted) {
        setState(() => _busy = false);
        if (await ensureSelfie(context, reason: 'Une seule fois : un selfie protège les chauffeurs et rend la communauté plus sûre.')) return _order();
        return;
      }
      if (mounted) toast(context, e.message);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _reset() => setState(() {
        _dropoff = null;
        _stops.clear();
        _quotes = null;
        _promo = null;
        _scheduledAt = null;
        _riderName = _riderPhone = null;
        _recipientName = _recipientPhone = _package = null;
        _cod = null;
        _offerCode = _offerLabel = _relayId = _relayName = _landmark = null;
        _units = null;
        _knownAvailable = _useKnown = false;
        _offerMode = false;
      });

  void _openRide(RideView r) async {
    // pendant la course, la carte d'accueil ne se rafraîchit pas
    _rideOpen = true;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RideScreen(config: c, initial: r)));
    _rideOpen = false;
    if (mounted) {
      _reset();
      _loadCars();
    }
  }

  // ---------------------------------------------------------------- options
  Future<String?> _input(String title, String hint, {TextInputType type = TextInputType.text, String? initial}) {
    final ctl = TextEditingController(text: initial);
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextField(controller: ctl, keyboardType: type, autofocus: true, decoration: InputDecoration(hintText: hint)),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, ''), child: const Text('Effacer')), FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text.trim()), child: const Text('OK'))],
      ),
    );
  }

  Future<void> _askPromo() async {
    final v = await _input(tr('promo'), 'BIENVENUE', initial: _promo);
    if (v == null) return;
    setState(() => _promo = v.isEmpty ? null : v.toUpperCase());
    if (_dropoff != null) _quote();
  }

  Future<void> _forSomeone() async {
    final name = await _input('Pour qui ?', 'Prénom', initial: _riderName);
    if (name == null) return;
    if (name.isEmpty) return setState(() => _riderName = _riderPhone = null);
    final phone = await _input('Son numéro', 'Il recevra les infos du chauffeur par SMS', type: TextInputType.phone, initial: _riderPhone);
    if (phone == null || phone.isEmpty) return;
    setState(() { _riderName = name; _riderPhone = phone; });
  }

  Future<void> _deliverySheet() async {
    final name = await _input(_heavy ? 'Contact à l’arrivée' : 'Destinataire', 'Prénom et nom', initial: _recipientName);
    if (name == null || name.isEmpty) return;
    final phone = await _input(_heavy ? 'Téléphone du contact' : 'Téléphone du destinataire', 'Il recevra le code de livraison par SMS', type: TextInputType.phone, initial: _recipientPhone);
    if (phone == null || phone.isEmpty) return;
    final pkg = _heavy ? null : await _input('Contenu du colis', 'Ex. documents, vêtements…', initial: _package);
    int? cod;
    if (!_heavy && f.cashOnDelivery) {
      final v = await _input('Paiement à la livraison', 'Montant que le livreur encaisse pour vous (laisser vide sinon)', type: TextInputType.number, initial: _cod?.toString());
      cod = int.tryParse((v ?? '').replaceAll(RegExp(r'\D'), ''));
      if (cod != null && (cod < 100 || cod > 5000000)) {
        if (mounted) toast(context, 'Montant entre 100 et 5 000 000');
        cod = null;
      }
    }
    final landmark = await _input('Repère pour le livreur', 'Ex. derrière la mosquée, portail vert', initial: _landmark);
    var known = false;
    try {
      final k = await Api.I.get('/addresses/known?phone=${Uri.encodeQueryComponent(phone)}');
      known = (k as Map)['known'] == true;
    } catch (_) {}
    setState(() {
      _recipientName = name;
      _recipientPhone = phone;
      _package = pkg;
      _cod = cod;
      _landmark = (landmark ?? '').isEmpty ? null : landmark;
      _knownAvailable = known;
      _useKnown = known;
    });
    if (known && mounted) toast(context, 'Ce destinataire a mémorisé son adresse : le livreur l’y conduira');
  }

  Future<void> _schedule() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 7)), initialDate: now);
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(now.add(const Duration(hours: 1))));
    if (t == null) return;
    final at = DateTime(d.year, d.month, d.day, t.hour, t.minute);
    if (at.isBefore(now.add(const Duration(minutes: 20)))) return toast(context, 'Réservez au moins 20 minutes à l’avance');
    setState(() { _scheduledAt = at; _offerMode = false; });
  }

  Future<void> _savePlace(Place p) async {
    final kind = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.home), title: const Text('Maison'), onTap: () => Navigator.pop(ctx, 'home')),
        ListTile(leading: const Icon(Icons.work), title: const Text('Travail'), onTap: () => Navigator.pop(ctx, 'work')),
        ListTile(leading: const Icon(Icons.star), title: const Text('Autre lieu'), onTap: () => Navigator.pop(ctx, 'other')),
      ])),
    );
    if (kind == null) return;
    final label = kind == 'home' ? 'Maison' : kind == 'work' ? 'Travail' : (await _input('Nom du lieu', 'Ex. Marché, Église…') ?? '');
    if (label.isEmpty) return;
    await Api.I.post('/me/places', {'kind': kind, 'label': label, 'address': p.label, 'lat': p.point.latitude, 'lng': p.point.longitude});
    _loadPlaces();
  }

  // ---------------------------------------------------------------- UI
  @override
  Widget build(BuildContext context) {
    final b = c.branding;
    final center = _pickup?.point ?? c.cities.first.center;
    return Scaffold(
      body: Stack(children: [
        BrandMap(
          controller: _map,
          center: center,
          onTap: _onTap,
          markers: [
            if (_pickup != null) Marker(point: _pickup!.point, width: 60, height: 60, child: PulsingDot(color: b.primary)),
            for (final s in _stops) pin(s.point, Colors.orange.shade800, Icons.adjust, size: 30),
            if (_dropoff != null) pin(_dropoff!.point, Colors.red.shade700, Icons.location_on),
            // voitures libres autour : l'offre disponible, sans désigner de chauffeur
            for (final car in _cars)
              Marker(
                point: LatLng((car['lat'] as num).toDouble(), (car['lng'] as num).toDouble()),
                width: 26,
                height: 26,
                child: Transform.rotate(
                  angle: ((car['heading'] as num?) ?? 0).toDouble() * 3.14159 / 180,
                  child: Icon(car['vehicleClassCode'] == 'moto' ? Icons.two_wheeler : Icons.local_taxi, size: 22, color: b.primary),
                ),
              ),
          ],
          lines: _pickup != null && _dropoff != null
              ? [Polyline(points: [_pickup!.point, ..._stops.map((s) => s.point), _dropoff!.point], color: b.primary, strokeWidth: 4)]
              : [],
        ),
        // panneau d'abord, rangée du haut ensuite : le bouton « Mon compte » reste toujours au-dessus
        Align(
          alignment: Alignment.bottomCenter,
          child: ConstrainedBox(constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .62), child: _sheet()),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              FloatingActionButton.small(heroTag: 'menu', tooltip: 'Mon compte', backgroundColor: Palette.surface, onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => AccountScreen(config: c))).then((_) => _loadPlaces()), child: const Icon(Icons.person)),
              const SizedBox(width: 8),
              Expanded(
                // les services se choisissent dans le panneau d'accueil ; ici, seulement une fois la destination posée
                child: _dropoff == null ? const SizedBox.shrink() : SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(children: [
                    for (final s in ['ride', if (f.delivery) 'delivery', if (f.moving) 'moving', if (f.freight) 'freight'])
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          avatar: Icon(serviceInfo[s]!.$2, size: 18),
                          label: Text(serviceInfo[s]!.$1),
                          selected: _service == s,
                          backgroundColor: Palette.surface,
                          selectedColor: b.primary.withValues(alpha: .25),
                          onSelected: (_) => _pickService(s),
                        ),
                      ),
                  ]),
                ),
              ),
              const SizedBox(width: 8),
              FloatingActionButton.small(heroTag: 'loc', backgroundColor: Palette.surface, onPressed: _locate, child: const Icon(Icons.gps_fixed)),
            ]),
          ),
        ),
      ]),
    );
  }

  Widget _sheet() {
    final b = c.branding;
    return Container(
      decoration: BoxDecoration(
        color: Palette.surface.withValues(alpha: .96),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        border: const Border(top: BorderSide(color: Palette.line)),
        boxShadow: [BoxShadow(blurRadius: 40, color: b.primary.withValues(alpha: .12), offset: const Offset(0, -10))],
      ),
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (_dropoff == null) ...[
              ServiceTiles(
                accent: b.primary,
                selected: _service,
                tiles: [
                  ServiceTileData('ride', 'Course', Icons.local_taxi, subtitle: _etaMin == null || _service != 'ride' ? 'Commander' : 'à partir de $_etaMin min'),
                  if (f.delivery) const ServiceTileData('delivery', 'Livraison', Icons.inventory_2, subtitle: 'Colis en ville'),
                  if (f.restaurants && f.delivery && f.cashOnDelivery) const ServiceTileData('food', 'Repas', Icons.restaurant, subtitle: 'Livrés chez vous'),
                  if (f.shops && f.delivery && f.cashOnDelivery) const ServiceTileData('shops', 'Boutiques', Icons.storefront, subtitle: 'Du quartier'),
                  if (f.moving) const ServiceTileData('moving', 'Déménagement', Icons.chair_alt),
                  if (f.freight) const ServiceTileData('freight', 'Fret', Icons.local_shipping),
                  const ServiceTileData('more', 'Plus', Icons.apps),
                ],
                onTap: (k) => _onTile(k, c),
              ),
              const SizedBox(height: 12),
              WhereToBar(
                accent: b.primary,
                icon: serviceInfo[_service]?.$2 ?? Icons.local_taxi,
                label: _service == 'delivery' ? 'Où livrer le colis ?' : 'Où allons-nous ?',
                onTap: () { setState(() => _tapMode = _Tap.dropoff); toast(context, 'Touchez la carte à l’endroit voulu, ou choisissez un lieu ci-dessous'); },
              ),
              const SizedBox(height: 4),
            ],
            ListTile(
              dense: true,
              leading: Icon(Icons.circle, color: b.primary, size: 14),
              title: Text(_pickup?.label ?? tr('pickup')),
              trailing: TextButton(onPressed: () => setState(() => _tapMode = _Tap.pickup), child: Text(_tapMode == _Tap.pickup ? 'Touchez la carte' : 'Modifier')),
            ),
            for (var i = 0; i < _stops.length; i++)
              ListTile(dense: true, leading: Icon(Icons.adjust, color: Colors.orange.shade800, size: 16), title: Text(_stops[i].label), trailing: IconButton(icon: const Icon(Icons.close, size: 18), onPressed: () => setState(() { _stops.removeAt(i); if (_dropoff != null) _quote(); }))),
            if (_dropoff != null) ListTile(
              dense: true,
              leading: Icon(Icons.location_on, color: Colors.red.shade700),
              title: Text(_dropoff?.label ?? (_service == 'delivery' ? 'Où livrer le colis ?' : tr('where_to')), style: TextStyle(fontWeight: _dropoff == null ? FontWeight.w800 : FontWeight.normal, fontSize: _dropoff == null ? 18 : 14)),
              subtitle: _dropoff == null ? const Text('Touchez la carte ou choisissez un favori') : null,
              trailing: _dropoff != null
                  ? Row(mainAxisSize: MainAxisSize.min, children: [
                      IconButton(tooltip: 'Enregistrer en favori', icon: const Icon(Icons.star_border), onPressed: () => _savePlace(_dropoff!)),
                      if (f.multiStop && _stops.length < 2) IconButton(tooltip: 'Ajouter un arrêt', icon: const Icon(Icons.add_location_alt_outlined), onPressed: () { setState(() => _tapMode = _Tap.stop); toast(context, 'Touchez la carte pour placer l’arrêt'); }),
                    ])
                  : null,
            ),
            // favoris puis destinations fréquentes à cette heure-ci, comme une liste de lieux récents ;
            // au-delà (petit écran : 2 lignes, sinon 3), les autres lieux en rangée défilante
            if (_dropoff == null) ...(() {
              final all = [..._places, ..._frequent];
              final rows = MediaQuery.sizeOf(context).height < 700 ? 2 : 3;
              Place placeOf(Map<String, dynamic> p) => Place(
                    p.containsKey('score') ? '${p['address'] ?? ''}'.split(',').first : '${p['label']}',
                    LatLng((p['lat'] as num).toDouble(), (p['lng'] as num).toDouble()),
                  );
              IconData iconOf(Map<String, dynamic> p) => p['kind'] == 'home' ? Icons.home : p['kind'] == 'work' ? Icons.work : p.containsKey('score') ? Icons.history : Icons.star;
              void go(Map<String, dynamic> p) { _tapMode = _Tap.dropoff; _setPoint(placeOf(p)); }
              return <Widget>[
                for (final p in all.take(rows)) PlaceRow(icon: iconOf(p), title: placeOf(p).label, subtitle: '${p['address'] ?? ''}', onTap: () => go(p)),
                if (all.length > rows)
                  SizedBox(
                    height: 40,
                    child: ListView(scrollDirection: Axis.horizontal, children: [
                      for (final p in all.skip(rows))
                        Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: ActionChip(avatar: Icon(iconOf(p), size: 18), label: Text(placeOf(p).label, overflow: TextOverflow.ellipsis), onPressed: () => go(p)),
                        ),
                    ]),
                  ),
              ];
            })(),
            if (_busy && _quotes == null) const Padding(padding: EdgeInsets.all(12), child: Column(children: [Shimmer(height: 84), SizedBox(height: 10), Shimmer(height: 52)])),
            AnimatedSize(
              duration: const Duration(milliseconds: 400),
              curve: Curves.easeOutCubic,
              child: _quotes == null ? const SizedBox(width: double.infinity) : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _orderPanel()),
            ),
          ]),
        ),
      ),
    );
  }

  List<Widget> _orderPanel() {
    final b = c.branding;
    final q = _q!;
    return [
      const Divider(),
      SizedBox(
        height: 100,
        child: ListView(
          scrollDirection: Axis.horizontal,
          children: _quotes!.map((x) {
            final sel = x.code == _selected;
            return GestureDetector(
              onTap: () => setState(() { _selected = x.code; _offer = x.fare; }),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 300),
                curve: Curves.easeOutCubic,
                width: 124,
                margin: const EdgeInsets.only(right: 10),
                padding: const EdgeInsets.all(10),
                transform: Matrix4.translationValues(0, sel ? -4 : 0, 0),
                decoration: BoxDecoration(
                  color: sel ? b.primary.withValues(alpha: .12) : Palette.night2,
                  border: Border.all(color: sel ? b.primary : Palette.line, width: sel ? 1.6 : 1),
                  borderRadius: BorderRadius.circular(18),
                  boxShadow: sel ? [BoxShadow(color: b.primary.withValues(alpha: .35), blurRadius: 18, spreadRadius: -4)] : [],
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Icon(x.code == 'moto' ? Icons.two_wheeler : x.code == 'tricycle' ? Icons.local_shipping : Icons.directions_car, color: b.primary),
                  Text(x.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(x.pickupEtaMin == null ? 'Pas de voiture tout près' : 'Voiture à ${x.pickupEtaMin} min', style: const TextStyle(fontSize: 11.5, color: Palette.muted)),
                  if (_heavy && (x.capacityKg != null || x.volumeM3 != null))
                    Text([if (x.capacityKg != null) '${x.capacityKg} kg', if (x.volumeM3 != null) '${x.volumeM3!.toStringAsFixed(0)} m³'].join(' · '), style: const TextStyle(fontSize: 11.5)),
                  if (x.extrasTotal > 0) Text('dont ${formatMoney(x.extrasTotal, x.currency)} de suppléments', style: const TextStyle(fontSize: 11.5)),
                  Text(formatMoney(x.fare, x.currency), style: const TextStyle(fontWeight: FontWeight.w800)),
                  if (x.surge > 1) const Text('Forte demande', style: TextStyle(fontSize: 11, color: Colors.orange)),
                ]),
              ),
            );
          }).toList(),
        ),
      ),
      if (f.negotiation && _scheduledAt == null) ...[
        const SizedBox(height: 6),
        SegmentedButton<bool>(
          segments: const [ButtonSegment(value: false, label: Text('Prix fixe')), ButtonSegment(value: true, label: Text('Proposer mon prix'))],
          selected: {_offerMode},
          onSelectionChanged: (v) => setState(() { _offerMode = v.first; _offer = q.fare; }),
        ),
        if (_offerMode) ...[
          Row(children: [
            IconButton.filledTonal(onPressed: (_offer ?? q.fare) - 100 >= q.minOffer ? () => setState(() => _offer = (_offer ?? q.fare) - 100) : null, icon: const Icon(Icons.remove)),
            Expanded(child: Text(formatMoney(_offer ?? q.fare, q.currency), textAlign: TextAlign.center, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900))),
            IconButton.filledTonal(onPressed: () => setState(() => _offer = (_offer ?? q.fare) + 100), icon: const Icon(Icons.add)),
          ]),
          Text(
            (_offer ?? q.fare) < q.fare ? 'En dessous du prix conseillé (${formatMoney(q.fare, q.currency)}) : l’attente peut être plus longue' : 'Prix attractif : les chauffeurs répondront vite',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: (_offer ?? q.fare) < q.fare ? Colors.orange.shade800 : Colors.green.shade700),
          ),
        ],
      ],
      const SizedBox(height: 8),
      Wrap(spacing: 6, runSpacing: 4, children: [
        if (f.scheduled) InputChip(avatar: const Icon(Icons.schedule, size: 18), label: Text(_scheduledAt == null ? 'Maintenant' : 'Le ${_scheduledAt!.day}/${_scheduledAt!.month} à ${_scheduledAt!.hour}h${_scheduledAt!.minute.toString().padLeft(2, '0')}'), onPressed: _schedule, onDeleted: _scheduledAt == null ? null : () => setState(() => _scheduledAt = null)),
        if (_service == 'ride') InputChip(avatar: const Icon(Icons.person_add_alt, size: 18), label: Text(_riderName == null ? 'Pour moi' : 'Pour $_riderName'), onPressed: _forSomeone, onDeleted: _riderName == null ? null : () => setState(() => _riderName = _riderPhone = null)),
        if (_service == 'delivery') InputChip(avatar: const Icon(Icons.inventory_2, size: 18), label: Text(_recipientName == null ? 'Destinataire' : 'À $_recipientName${_cod != null ? ' · encaisser ${formatMoney(_cod!, c.currency)}' : ''}'), onPressed: _deliverySheet),
        if (_service == 'delivery' && f.relayPoints) InputChip(avatar: const Icon(Icons.store_mall_directory, size: 18), label: Text(_relayName == null ? 'Point relais' : 'Relais $_relayName'), onPressed: _pickRelay, onDeleted: _relayId == null ? null : () => setState(() { _relayId = null; _relayName = null; })),
        if (_service == 'delivery' && _knownAvailable && _relayId == null) FilterChip(avatar: const Icon(Icons.bookmark_added, size: 18), label: const Text('Adresse mémorisée'), selected: _useKnown, onSelected: (v) { setState(() => _useKnown = v); if (_dropoff != null) _quote(); }),
        for (final o in _offers.where((o) => o['serviceType'] == _service))
          InputChip(avatar: const Icon(Icons.celebration, size: 18), label: Text(_offerCode == o['code'] ? '${o['title']} · $_offerLabel' : o['title'] as String), onPressed: () => _pickOffer(o), onDeleted: _offerCode == o['code'] ? () { setState(() { _offerCode = null; _offerLabel = null; _units = null; }); if (_dropoff != null) _quote(); } : null),
        if (_heavy) InputChip(avatar: Icon(serviceInfo[_service]!.$2, size: 18), label: Text(cargoSummary(_cargo).isEmpty ? 'Chargement' : cargoSummary(_cargo)), onPressed: _editCargo),
        if (_heavy) InputChip(avatar: const Icon(Icons.person_pin_circle_outlined, size: 18), label: Text(_recipientName == null ? 'Contact à l’arrivée' : 'À $_recipientName'), onPressed: _deliverySheet),
        if (!_offerMode) InputChip(avatar: const Icon(Icons.local_offer_outlined, size: 18), label: Text(_promo ?? tr('promo')), onPressed: _askPromo),
      ]),
      const SizedBox(height: 6),
      DropdownButtonFormField<String>(
        value: c.paymentMethods.any((p) => p.method == _payment) ? _payment : null,
        decoration: InputDecoration(labelText: tr('payment_method'), isDense: true),
        items: c.paymentMethods.map((p) => DropdownMenuItem(value: p.method, child: Text(p.label))).toList(),
        onChanged: (v) => setState(() => _payment = v!),
      ),
      const SizedBox(height: 10),
      GradientButton(
        branding: c.branding,
        busy: _busy,
        icon: _service == 'ride' ? Icons.bolt : serviceInfo[_service]!.$2,
        onPressed: _order,
        label: _scheduledAt != null ? 'Réserver' : _offerMode ? 'Proposer ${formatMoney(_offer ?? q.fare, q.currency)}' : _service == 'ride' ? tr('order') : serviceInfo[_service]!.$3,
      ),
    ];
  }
}
