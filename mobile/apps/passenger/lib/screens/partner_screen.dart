import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:taago_core/taago_core.dart';

/// « Devenir partenaire » : point relais, vendeur, parc, ligne, scolaire, transporteur, commerçant.
/// La candidature est examinée par l'équipe ; la décision arrive par notification et SMS.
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
        if (mounted) toast(context, 'Autorisez la localisation pour situer votre point relais');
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
    if (_kind == 'relay_point' && _lat == null) {
      toast(context, 'Point relais : placez-vous dans votre commerce et touchez « Ma position »');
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
        if (_info.text.trim().isNotEmpty) 'details': {'présentation': _info.text.trim()},
      });
      if (mounted) toast(context, 'Candidature envoyée : réponse par SMS');
      _name.clear(); _contact.clear(); _address.clear(); _info.clear();
      setState(() { _kind = null; _lat = null; _lng = null; });
      await _load();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Devenir partenaire')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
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
        TextField(controller: _info, maxLines: 3, decoration: const InputDecoration(labelText: 'Présentez votre activité (horaires, nombre de véhicules, lignes, écoles…)')),
        const SizedBox(height: 8),
        OutlinedButton.icon(onPressed: _locate, icon: const Icon(Icons.my_location), label: Text(_lat == null ? 'Ma position (obligatoire pour un point relais)' : 'Position enregistrée')),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _send, child: const Text('Envoyer ma candidature')),
      ]),
    );
  }
}
