import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:taago_core/taago_core.dart';

import 'dealer_screen.dart';

/// « Devenir partenaire » : point relais, vendeur, parc, ligne, scolaire, transporteur, commerçant,
/// vendeur de véhicules. La candidature est examinée par l'équipe ; la décision arrive par notification
/// et SMS. Opérateur de ligne et vendeur : les champs demandés préparent leur ligne ou leur produit.
class PartnerScreen extends StatefulWidget {
  const PartnerScreen({super.key, required this.config});
  final TenantConfig config;

  @override
  State<PartnerScreen> createState() => _PartnerScreenState();
}

class _PartnerScreenState extends State<PartnerScreen> {
  List<dynamic> _kinds = [];
  List<dynamic> _mine = [];
  String? _kind;
  final _name = TextEditingController();
  final _contact = TextEditingController();
  final _address = TextEditingController();
  final _info = TextEditingController();
  // opérateur de ligne : ligne préparée à la validation
  final _origin = TextEditingController();
  final _destination = TextEditingController();
  final _seatPrice = TextEditingController();
  // vendeur du catalogue : premier produit préparé à la validation
  final _product = TextEditingController();
  final _unitPrice = TextEditingController();
  String _category = 'autre';
  // restaurant, boutique : spécialité affichée dans la vitrine
  final _speciality = TextEditingController();
  double? _lat, _lng;
  bool _busy = false;

  static const _statusLabel = {'pending': 'En cours d’examen', 'approved': 'Acceptée', 'rejected': 'Non retenue'};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final k = await Api.I.get('/me/partner-kinds');
      final m = await Api.I.get('/me/partner-applications');
      if (mounted) setState(() { _kinds = k as List<dynamic>; _mine = m as List<dynamic>; });
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  Future<void> _locate() async {
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        if (mounted) toast(context, 'Autorisez la localisation pour situer votre commerce');
        return;
      }
      final p = await Geolocator.getCurrentPosition();
      if (!mounted) return;
      setState(() { _lat = p.latitude; _lng = p.longitude; });
    } catch (_) {
      if (mounted) toast(context, 'Position indisponible : activez la localisation');
    }
  }

  Future<void> _send() async {
    if (_kind == null || _name.text.trim().length < 2) {
      toast(context, 'Choisissez le type et indiquez le nom de votre structure');
      return;
    }
    if (_needsPlace && _lat == null) {
      toast(context, 'Placez-vous dans votre commerce et touchez « Ma position »');
      return;
    }
    setState(() => _busy = true);
    try {
      await Api.I.post('/me/partner-applications', {
        'kind': _kind,
        'businessName': _name.text.trim(),
        if (_contact.text.trim().isNotEmpty) 'contactName': _contact.text.trim(),
        if (_address.text.trim().isNotEmpty) 'address': _address.text.trim(),
        if (_lat != null) 'lat': _lat,
        if (_lng != null) 'lng': _lng,
        'details': {
          if (_info.text.trim().isNotEmpty) 'présentation': _info.text.trim(),
          if (_kind == 'line_operator' && _origin.text.trim().isNotEmpty) 'origin': _origin.text.trim(),
          if (_kind == 'line_operator' && _destination.text.trim().isNotEmpty) 'destination': _destination.text.trim(),
          if (_kind == 'line_operator' && _int(_seatPrice) != null) 'seatPrice': _int(_seatPrice)!,
          if (_kind == 'vendor' && _product.text.trim().isNotEmpty) 'product': _product.text.trim(),
          if (_kind == 'vendor' && _int(_unitPrice) != null) 'unitPrice': _int(_unitPrice)!,
          if (_kind == 'vendor') 'category': _category,
          if (_isShop && _speciality.text.trim().isNotEmpty) 'category': _speciality.text.trim(),
        },
      });
      if (!mounted) return;
      toast(context, 'Candidature envoyée : réponse par SMS');
      for (final c in [_name, _contact, _address, _info, _origin, _destination, _seatPrice, _product, _unitPrice, _speciality]) {
        c.clear();
      }
      setState(() { _kind = null; _lat = null; _lng = null; });
      await _load();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  int? _int(TextEditingController c) => int.tryParse(c.text.replaceAll(RegExp(r'\s'), ''));

  /// Restaurant ou boutique de la vitrine
  bool get _isShop => _kind == 'restaurant' || _kind == 'boutique';

  /// Le livreur ou le client vient sur place : l'emplacement est obligatoire
  bool get _needsPlace => _kind == 'relay_point' || _kind == 'vendor' || _isShop;

  bool get _isDealer => _mine.any((a) => a['kind'] == 'vehicle_dealer' && a['status'] == 'approved');

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Devenir partenaire')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (_isDealer)
          Card(child: ListTile(
            leading: const Icon(Icons.storefront, size: 32),
            title: const Text('Mes offres de véhicules', style: TextStyle(fontWeight: FontWeight.w800)),
            subtitle: const Text('Publiez vos motos, tricycles et voitures en location-vente'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => DealerOffersScreen(config: widget.config))),
          )),
        for (final a in _mine)
          Card(child: ListTile(
            title: Text('${a['businessName']}'),
            subtitle: Text('${_statusLabel[a['status']] ?? a['status']}${a['reviewNote'] != null ? ' · ${a['reviewNote']}' : ''}'),
          )),
        const SizedBox(height: 8),
        const Text('Votre activité', style: TextStyle(fontWeight: FontWeight.w800)),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final k in _kinds)
            ChoiceChip(label: Text(k['label'] as String), selected: _kind == k['kind'], onSelected: (_) => setState(() => _kind = k['kind'] as String)),
        ]),
        const SizedBox(height: 12),
        TextField(controller: _name, decoration: const InputDecoration(labelText: 'Nom de la structure ou du commerce')),
        TextField(controller: _contact, decoration: const InputDecoration(labelText: 'Personne à contacter')),
        TextField(controller: _address, decoration: const InputDecoration(labelText: 'Adresse, quartier, repère')),
        if (_kind == 'line_operator') ...[
          TextField(controller: _origin, decoration: const InputDecoration(labelText: 'Ville ou gare de départ')),
          TextField(controller: _destination, decoration: const InputDecoration(labelText: 'Ville ou gare d’arrivée')),
          TextField(controller: _seatPrice, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Prix de la place (${widget.config.currency})')),
        ],
        if (_kind == 'vendor') ...[
          TextField(controller: _product, decoration: const InputDecoration(labelText: 'Produit vendu (ex. bouteille de gaz 6 kg)')),
          TextField(controller: _unitPrice, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Prix (${widget.config.currency})')),
          DropdownButtonFormField<String>(
            value: _category,
            items: const [
              DropdownMenuItem(value: 'gaz', child: Text('Gaz')),
              DropdownMenuItem(value: 'eau', child: Text('Eau')),
              DropdownMenuItem(value: 'autre', child: Text('Autre')),
            ],
            onChanged: (v) => setState(() => _category = v ?? 'autre'),
            decoration: const InputDecoration(labelText: 'Rayon'),
          ),
        ],
        if (_isShop)
          TextField(controller: _speciality, maxLength: 60, decoration: InputDecoration(labelText: _kind == 'restaurant' ? 'Spécialité (grillades, fast-food, plats du jour…)' : 'Rayon (épicerie, pharmacie, quincaillerie…)')),
        TextField(controller: _info, maxLines: 3, decoration: const InputDecoration(labelText: 'Présentez votre activité (horaires, nombre de véhicules, lignes, écoles…)')),
        const SizedBox(height: 8),
        OutlinedButton.icon(onPressed: _locate, icon: const Icon(Icons.my_location), label: Text(_lat == null ? 'Ma position (obligatoire pour un commerce, un point relais ou un vendeur)' : 'Position enregistrée')),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _send, child: const Text('Envoyer ma candidature')),
      ]),
    );
  }
}
