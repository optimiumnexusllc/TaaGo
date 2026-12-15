import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:share_plus/share_plus.dart';
import 'package:taago_core/taago_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// Suivi d'une course : recherche → chauffeur en approche → arrivé (code) → en route → paiement → note.
class RideScreen extends StatefulWidget {
  final TenantConfig config;
  final RideView initial;
  const RideScreen({super.key, required this.config, required this.initial});
  @override
  State<RideScreen> createState() => _RideScreenState();
}

class _RideScreenState extends State<RideScreen> {
  late RideView _ride = widget.initial;
  LatLng? _driverPos;
  StreamSubscription? _sub;
  Timer? _poll;
  Map<String, dynamic>? _payment;
  List<Map<String, dynamic>> _bids = [];
  int _unread = 0;
  final _map = MapController();

  @override
  void initState() {
    super.initState();
    _driverPos = _ride.driverPosition;
    Realtime.I.watchRide(_ride.id);
    _sub = Realtime.I.events.listen((e) {
      final (name, data) = e;
      if (data['rideId'] != _ride.id) return;
      if (name == 'ride:bid') {
        _loadBids();
        return;
      }
      if (name == 'chat:message') {
        if (data['senderRole'] != 'passenger') setState(() => _unread++);
        return;
      }
      if (name == 'safety:check') {
        showSafetyCheck(context, _ride.id);
        return;
      }
      if (name == 'driver:position') {
        setState(() => _driverPos = LatLng((data['lat'] as num).toDouble(), (data['lng'] as num).toDouble()));
      } else if (name == 'ride:update' && data['reason'] == 'driver_cancelled') {
        toast(context, 'Votre chauffeur s’est désisté : nous vous en trouvons un autre.');
        setState(() => _driverPos = null);
        _refresh();
      } else if (name == 'ride:update' || name == 'payment:update') {
        _refresh();
      } else if (name == 'payment:required') {
        setState(() => _payment = data);
        _openPayment();
      }
    });
    // filet de sécurité si le temps réel est coupé (réseau mobile)
    _poll = Timer.periodic(const Duration(seconds: 15), (_) { _refresh(); if (_ride.pricingMode == 'offer' && _ride.status == 'searching') _loadBids(); });
    if (_ride.pricingMode == 'offer') _loadBids();
  }

  @override
  void dispose() {
    _sub?.cancel();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    try {
      final r = RideView(Map<String, dynamic>.from(await Api.I.get('/rides/${_ride.id}')));
      if (!mounted) return;
      setState(() {
        _ride = r;
        _driverPos = r.driverPosition ?? _driverPos;
      });
      if (r.status == 'completed' && r.paymentStatus == 'succeeded') _poll?.cancel();
    } catch (_) {}
  }

  Future<void> _loadBids() async {
    try {
      final l = await Api.I.get('/rides/${_ride.id}/bids') as List;
      if (mounted) setState(() => _bids = l.map((e) => Map<String, dynamic>.from(e)).toList());
    } catch (_) {}
  }

  Future<void> _acceptBid(String bidId) async {
    try {
      final r = await Api.I.post('/rides/${_ride.id}/bids/$bidId/accept');
      setState(() { _ride = RideView(Map<String, dynamic>.from(r)); _bids = []; });
    } catch (e) {
      if (mounted) toast(context, e.toString());
      _loadBids();
    }
  }

  Future<void> _raise() async {
    final next = (_ride.raw['offeredFare'] as int) + 200;
    try {
      final r = await Api.I.post('/rides/${_ride.id}/raise', {'offeredFare': next});
      setState(() => _ride = RideView(Map<String, dynamic>.from(r)));
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  void _openChat() {
    setState(() => _unread = 0);
    Navigator.push(context, MaterialPageRoute(builder: (_) => RideChat(rideId: _ride.id, myRole: 'passenger', quickReplies: const ['Je suis là', 'J’arrive', 'Où êtes-vous ?', 'Merci'])));
  }

  Future<void> _tip(int amount) async {
    final methods = widget.config.paymentMethods;
    final method = methods.any((m) => m.method == _ride.paymentMethod) ? _ride.paymentMethod : methods.first.method;
    try {
      final r = await Api.I.post('/rides/${_ride.id}/tip', {'amount': amount, 'method': method});
      if (r is Map && r['checkoutUrl'] != null) await launchUrl(Uri.parse(r['checkoutUrl']), mode: LaunchMode.externalApplication);
      if (mounted) toast(context, method == 'cash' ? 'Merci ! Remettez le pourboire au chauffeur.' : 'Merci pour votre pourboire !');
      setState(() => _tipped = true);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  Future<void> _retryPayment() async {
    try {
      final p = await Api.I.post('/rides/${_ride.id}/pay', {});
      if (!mounted) return;
      setState(() => _payment = Map<String, dynamic>.from(p as Map));
      await _openPayment();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  Future<void> _openPayment() async {
    final url = _payment?['checkoutUrl'] as String?;
    if (url != null) await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }

  Future<void> _cancel() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Annuler la course ?'),
        content: Text(_ride.status == 'arrived' ? 'Le chauffeur est déjà là : des frais d’annulation peuvent s’appliquer.' : 'Vous pourrez commander à nouveau.'),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Non')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Oui, annuler'))],
      ),
    );
    if (ok != true) return;
    try {
      await Api.I.post('/rides/${_ride.id}/cancel', {'reason': 'Annulée par le passager'});
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  Future<void> _sos() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Déclencher une alerte SOS ?'),
        content: const Text('Notre équipe sécurité et votre contact d’urgence seront prévenus avec votre position. En cas de danger immédiat, appelez aussi la police.'),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')), FilledButton(style: FilledButton.styleFrom(backgroundColor: Colors.red), onPressed: () => Navigator.pop(ctx, true), child: const Text('ALERTER'))],
      ),
    );
    if (ok != true) return;
    double? lat, lng;
    try {
      final p = await Geolocator.getCurrentPosition(timeLimit: const Duration(seconds: 5));
      lat = p.latitude;
      lng = p.longitude;
    } catch (_) {}
    await Api.I.post('/rides/${_ride.id}/sos', {if (lat != null) 'lat': lat, if (lng != null) 'lng': lng});
    if (mounted) toast(context, 'Alerte envoyée. Notre équipe vous contacte.');
  }

  void _share() {
    final url = '${Env.apiUrl}/t/${_ride.shareToken}';
    SharePlus.instance.share(ShareParams(text: 'Suivez mon trajet ${widget.config.branding.appName} en direct : $url'));
  }

  @override
  Widget build(BuildContext context) {
    final b = widget.config.branding;
    final focus = _driverPos ?? _ride.pickup;
    return PopScope(
      canPop: !_ride.isActive,
      child: Scaffold(
        appBar: AppBar(
          title: Text(tr(_ride.status.startsWith('cancelled') ? 'cancel' : _ride.status)),
          automaticallyImplyLeading: !_ride.isActive,
          actions: [
            if (['accepted', 'arrived', 'in_progress'].contains(_ride.status))
              TextButton(onPressed: _sos, child: const Text('SOS', style: TextStyle(color: Palette.danger, fontWeight: FontWeight.w900))),
          ],
        ),
        body: Column(children: [
          Expanded(
            child: BrandMap(
              controller: _map,
              center: focus,
              markers: [
                pin(_ride.pickup, b.primary, Icons.my_location, size: 32),
                pin(_ride.dropoff, Colors.red.shade700, Icons.location_on),
                if (_driverPos != null) vehicleMarker(_driverPos!, b.primary, icon: vehicleIcon(_ride.raw['vehicleClassCode'])),
              ],
            ),
          ),
          Container(
            decoration: const BoxDecoration(color: Palette.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(28)), border: Border(top: BorderSide(color: Palette.line))),
            padding: const EdgeInsets.all(18),
            child: SafeArea(
              top: false,
              child: AnimatedSize(
                duration: const Duration(milliseconds: 400),
                curve: Curves.easeOutCubic,
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 450),
                  transitionBuilder: (c, a) => FadeTransition(opacity: a, child: SlideTransition(position: Tween(begin: const Offset(0, .12), end: Offset.zero).animate(a), child: c)),
                  child: KeyedSubtree(key: ValueKey('${_ride.status}-${_bids.length}-${_ride.paymentStatus}'), child: _panel()),
                ),
              ),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _panel() {
    final cur = _ride.currency;
    switch (_ride.status) {
      case 'searching' when _ride.pricingMode == 'offer':
        return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Votre prix : ${formatMoney(_ride.raw['offeredFare'] as int, cur)}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800), textAlign: TextAlign.center),
          Text(_bids.isEmpty ? 'Les chauffeurs proches examinent votre demande…' : 'Choisissez votre chauffeur', textAlign: TextAlign.center),
          const SizedBox(height: 8),
          if (_bids.isEmpty) Center(child: PulseRadar(color: widget.config.branding.primary, size: 110)),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 260),
            child: ListView(shrinkWrap: true, children: _bids.map((b) {
              final d = b['driver'] as Map;
              return FadeSlideIn(delayMs: 80 * _bids.indexOf(b), child: Card(
                child: ListTile(
                  leading: CircleAvatar(backgroundColor: widget.config.branding.primary.withValues(alpha: .18), child: Text('${b['etaMinutes']}′', style: const TextStyle(fontWeight: FontWeight.w800))),
                  title: Text('${d['firstName'] ?? 'Chauffeur'} · ★ ${(d['rating'] as num?)?.toStringAsFixed(1) ?? '5.0'} · ${d['completedRides'] ?? 0} courses'),
                  subtitle: Text('${d['vehicle']}\nArrive dans ~${b['etaMinutes']} min'),
                  isThreeLine: true,
                  trailing: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 40)), onPressed: () => _acceptBid(b['id']), child: Text(formatMoney(b['amount'] as int, cur))),
                ),
              ));
            }).toList()),
          ),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: _raise, child: const Text('+200 FCFA'))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: _cancel, child: Text(tr('cancel')))),
          ]),
        ]);
      case 'searching':
        return Column(mainAxisSize: MainAxisSize.min, children: [
          PulseRadar(color: widget.config.branding.primary, size: 130),
          const SizedBox(height: 8),
          Text(tr('searching'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          Text('${formatMoney(_ride.fare, cur)} · ${_ride.pickupAddress} → ${_ride.dropoffAddress}', textAlign: TextAlign.center),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: _cancel, child: Text(tr('cancel'))),
        ]);
      case 'no_driver':
        return Column(mainAxisSize: MainAxisSize.min, children: [
          Text(tr('no_driver'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          FilledButton(onPressed: () async { await Api.I.post('/rides/${_ride.id}/retry'); _refresh(); }, child: Text(tr('retry'))),
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Retour')),
        ]);
      case 'accepted':
      case 'arrived':
      case 'in_progress':
        final d = _ride.driver ?? {};
        final v = (d['vehicle'] ?? {}) as Map;
        return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(tr(_ride.status), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
          // heure d'arrivée annoncée, chauffeur qui termine une course tout près, attente au départ
          if (_ride.status == 'accepted' && _ride.pickupEtaAt != null)
            Text('Arrivée prévue vers ${hourMinute(_ride.pickupEtaAt!)}${_ride.chained ? ' · votre chauffeur termine une course tout près' : ''}', style: const TextStyle(color: Palette.muted)),
          if (_ride.status == 'arrived' && _ride.waitingLabel() != null) Text('⏱ ${_ride.waitingLabel()}', style: const TextStyle(fontWeight: FontWeight.w600)),
          if (_ride.waitingFee > 0) Text('Attente au départ : ${formatMoney(_ride.waitingFee, _ride.currency)}, ajoutée au prix', style: const TextStyle(color: Palette.muted)),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: CircleAvatar(backgroundImage: d['avatarUrl'] != null ? NetworkImage(d['avatarUrl']) : null, child: d['avatarUrl'] == null ? const Icon(Icons.person) : null),
            title: Text('${d['firstName'] ?? 'Chauffeur'} · ★ ${(d['rating'] as num?)?.toStringAsFixed(1) ?? '5.0'}'),
            subtitle: Text('${v['make'] ?? ''} ${v['model'] ?? ''} ${v['color'] ?? ''}\n${v['plate'] ?? ''}'),
            isThreeLine: true,
            trailing: CallButton(rideId: _ride.id, target: 'driver', masked: _ride.raw['maskedCalls'] == true, directPhone: d['phone']),
          ),
          if (_ride.status != 'in_progress')
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(gradient: LinearGradient(colors: [widget.config.branding.primary.withValues(alpha: .18), widget.config.branding.secondary.withValues(alpha: .12)]), borderRadius: BorderRadius.circular(16), border: Border.all(color: widget.config.branding.primary.withValues(alpha: .4))),
              child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                Text(tr('pin')),
                Text(_ride.startPin ?? '', style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: 6)),
              ]),
            ),
          const SizedBox(height: 8),
          if (_ride.serviceType != 'ride' && _ride.deliveryCode != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                _ride.serviceType == 'delivery'
                    ? 'Code de remise du colis : ${_ride.deliveryCode} (envoyé au destinataire par SMS)'
                    : 'Code de livraison : ${_ride.deliveryCode} — à donner au chauffeur une fois tout déchargé',
                textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700)),
            ),
          if (_ride.raw['codAmount'] != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                _ride.raw['codCollectedAt'] != null
                    ? '💵 ${formatMoney(_ride.raw['codAmount'] as int, _ride.currency)} encaissés : crédités sur votre solde commerçant'
                    : '💵 Le livreur encaissera ${formatMoney(_ride.raw['codAmount'] as int, _ride.currency)} auprès du destinataire',
                textAlign: TextAlign.center),
            ),
          if (_ride.raw['cargo'] != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('${serviceInfo[_ride.serviceType]?.$1 ?? ''} : ${_ride.raw['cargo']['description']}\n${cargoSummary(Map<String, dynamic>.from(_ride.raw['cargo']))}', textAlign: TextAlign.center),
            ),
          if ((_ride.raw['proofPhotos'] as List?)?.isNotEmpty ?? false)
            SizedBox(
              height: 86,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final p in _ride.raw['proofPhotos'] as List)
                  Padding(
                    padding: const EdgeInsets.all(4),
                    child: Column(children: [
                      ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(p['url'], width: 84, height: 60, fit: BoxFit.cover)),
                      Text(p['stage'] == 'pickup' ? 'Chargement' : 'Livraison', style: const TextStyle(fontSize: 11)),
                    ]),
                  ),
              ]),
            ),
          if (widget.config.features.chat)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: OutlinedButton.icon(onPressed: _openChat, icon: Badge(isLabelVisible: _unread > 0, label: Text('$_unread'), child: const Icon(Icons.chat_bubble_outline)), label: const Text('Écrire au chauffeur')),
            ),
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: _share, icon: const Icon(Icons.share), label: Text(tr('share')))),
            if (_ride.status != 'in_progress') ...[const SizedBox(width: 8), Expanded(child: OutlinedButton(onPressed: _cancel, child: Text(tr('cancel'))))],
          ]),
        ]);
      case 'completed':
        return _completed();
      default:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          Text('Course annulée${_ride.raw['cancelReason'] != null ? ' : ${_ride.raw['cancelReason']}' : ''}'),
          const SizedBox(height: 12),
          FilledButton(onPressed: () => Navigator.pop(context), child: const Text('OK')),
        ]);
    }
  }

  int _stars = 5;
  bool _rated = false;
  bool _tipped = false;
  Widget _completed() {
    final paid = _ride.paymentStatus == 'succeeded';
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('completed'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800), textAlign: TextAlign.center),
      Text(formatMoney(_ride.fare, _ride.currency), style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w900), textAlign: TextAlign.center),
      if (_ride.paymentMethod == 'cash') const Text('À régler en espèces au chauffeur', textAlign: TextAlign.center),
      if (_ride.paymentMethod != 'cash' && !paid) ...[
        const SizedBox(height: 8),
        FilledButton(onPressed: _payment != null ? _openPayment : _refresh, child: Text(_payment != null ? tr('pay') : 'Vérifier le paiement')),
        // paiement refusé ou expiré : nouvelle demande (indispensable quand les espèces ne sont pas acceptées)
        TextButton(onPressed: _retryPayment, child: const Text('Relancer le paiement')),
        // repli en espèces seulement si la marque les accepte (désactivées par défaut au Niger)
        if (widget.config.paymentMethods.any((m) => m.method == 'cash'))
          const Text('Si le paiement échoue, vous pouvez payer le chauffeur en espèces.', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: Colors.black54))
        else
          const Text('Si le paiement échoue, réessayez ou choisissez un autre portefeuille mobile.', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: Colors.black54)),
      ],
      if (paid && _ride.paymentMethod != 'cash') const Text('Paiement reçu ✔', textAlign: TextAlign.center, style: TextStyle(color: Colors.green)),
      if (widget.config.features.tips && !_tipped && (_ride.raw['tip'] ?? 0) == 0) ...[
        const SizedBox(height: 8),
        const Text('Laisser un pourboire ? (100 % pour le chauffeur)', textAlign: TextAlign.center),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [200, 500, 1000].map((a) => Padding(padding: const EdgeInsets.all(4), child: OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40)), onPressed: () => _tip(a), child: Text(formatMoney(a, _ride.currency))))).toList()),
      ],
      const Divider(height: 24),
      if (!_rated) ...[
        Text(tr('rate'), textAlign: TextAlign.center),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: List.generate(5, (i) => IconButton(onPressed: () => setState(() => _stars = i + 1), icon: Icon(i < _stars ? Icons.star : Icons.star_border, color: Colors.amber, size: 34)))),
        FilledButton(onPressed: () async {
          try { await Api.I.post('/rides/${_ride.id}/rate', {'rating': _stars}); } catch (_) {}
          setState(() => _rated = true);
        }, child: const Text('Envoyer')),
      ] else
        FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Terminer')),
    ]);
  }
}
