import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:taago_core/taago_core.dart';

const _docs = {
  'id_card': 'Pièce d’identité',
  'driving_license': 'Permis de conduire',
  'vehicle_registration': 'Carte grise',
  'insurance': 'Assurance',
  'photo': 'Photo de profil',
};

/// Inscription chauffeur : profil, véhicule, catégories, documents. Le dossier est
/// ensuite validé par l'équipe depuis le back-office.
class OnboardingScreen extends StatefulWidget {
  final TenantConfig config;
  final Map<String, dynamic> driver;
  final Future<void> Function() onChanged;
  const OnboardingScreen({super.key, required this.config, required this.driver, required this.onChanged});
  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  late final Map<String, TextEditingController> _f = {
    'firstName': TextEditingController(text: widget.driver['user']?['firstName']),
    'lastName': TextEditingController(text: widget.driver['user']?['lastName']),
    'vehicleMake': TextEditingController(text: widget.driver['vehicleMake']),
    'vehicleModel': TextEditingController(text: widget.driver['vehicleModel']),
    'vehicleColor': TextEditingController(text: widget.driver['vehicleColor']),
    'vehiclePlate': TextEditingController(text: widget.driver['vehiclePlate']),
    'licenseNumber': TextEditingController(text: widget.driver['licenseNumber']),
    'payoutPhone': TextEditingController(text: widget.driver['payoutPhone']),
    'licenseCategory': TextEditingController(text: widget.driver['licenseCategory']),
  };
  late final TextEditingController _cc = TextEditingController(text: widget.driver['vehicleEngineCc']?.toString());
  late String? _licenseExpiry = widget.driver['licenseExpiry'];
  late String? _insuranceExpiry = widget.driver['insuranceExpiry'];

  Future<void> _pickDate(String? current, void Function(String) set) async {
    final now = DateTime.now();
    final first = now.subtract(const Duration(days: 30));
    final last = DateTime(now.year + 15);
    // date déjà passée (permis expiré) ou illisible : on propose dans un an, sinon le calendrier refuse de s'ouvrir
    final known = current == null ? null : DateTime.tryParse(current);
    final initial = known != null && !known.isBefore(first) && !known.isAfter(last) ? known : now.add(const Duration(days: 365));
    final d = await showDatePicker(context: context, firstDate: first, lastDate: last, initialDate: initial);
    if (d != null) setState(() => set(d.toIso8601String().substring(0, 10)));
  }
  late final Set<String> _classes = Set<String>.from(widget.driver['vehicleClassCodes'] ?? []);
  late String? _cityId = widget.driver['cityId'] ?? (widget.config.cities.isEmpty ? null : widget.config.cities.first.id);
  bool _busy = false;

  List<dynamic> get _documents => widget.driver['documents'] ?? [];

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await Api.I.patch('/driver/me', {
        for (final e in _f.entries) if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(),
        'cityId': _cityId,
        if (_licenseExpiry != null) 'licenseExpiry': _licenseExpiry,
        if (_insuranceExpiry != null) 'insuranceExpiry': _insuranceExpiry,
        'vehicleClassCodes': _classes.toList(),
        if (int.tryParse(_cc.text.trim()) != null) 'vehicleEngineCc': int.parse(_cc.text.trim()),
        if (widget.config.paymentMethods.any((p) => p.method != 'cash'))
          'payoutMethod': widget.config.paymentMethods.firstWhere((p) => p.method != 'cash').method,
      });
      await widget.onChanged();
      if (mounted) toast(context, 'Informations enregistrées');
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Map<String, dynamic>? _checklist;

  @override
  void initState() {
    super.initState();
    _loadChecklist();
  }

  @override
  void didUpdateWidget(covariant OnboardingScreen old) {
    super.didUpdateWidget(old);
    _loadChecklist();
  }

  /// « Ce qu'il manque » : calculé par le serveur, identique à ce que voit l'équipe
  Future<void> _loadChecklist() async {
    try {
      final c = await Api.I.get('/driver/me/checklist');
      if (mounted) setState(() => _checklist = Map<String, dynamic>.from(c as Map));
    } catch (_) {}
  }

  Future<void> _upload(String type) async {
    final img = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600);
    if (img == null) return;
    setState(() => _busy = true);
    try {
      final req = http.MultipartRequest('POST', Uri.parse('${Env.apiUrl}/api/v1/driver/documents/upload'))
        ..headers.addAll({'Authorization': 'Bearer ${Api.I.accessToken}', 'X-Tenant': Env.tenantSlug})
        ..fields['type'] = type
        ..files.add(await http.MultipartFile.fromPath('file', img.path));
      final res = await http.Response.fromStream(await req.send());
      if (res.statusCode >= 300) throw ApiException(res.statusCode, jsonDecode(res.body)['message'].toString());
      await widget.onChanged();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final status = widget.driver['status'];
    final cities = widget.config.cities;
    final city = cities.isEmpty ? null : cities.firstWhere((c) => c.id == _cityId, orElse: () => cities.first);
    return Scaffold(
      appBar: AppBar(title: const Text('Mon dossier chauffeur'), actions: [IconButton(onPressed: () => Api.I.logout(), icon: const Icon(Icons.logout))]),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(
          color: status == 'rejected' ? Colors.red.shade50 : Colors.amber.shade50,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Text(status == 'rejected'
                ? 'Dossier refusé : ${widget.driver['rejectionReason'] ?? ''}. Corrigez puis enregistrez.'
                : status == 'suspended'
                    ? 'Compte suspendu${widget.driver['rejectionReason'] != null ? ' : ${widget.driver['rejectionReason']}' : ''}. Contactez le support.'
                    : status == 'approved'
                        ? 'Dossier validé. Mettez à jour votre permis, votre assurance ou une pièce ici quand ils changent.'
                        : 'Complétez votre dossier. Notre équipe le vérifie sous 48 h.'),
          ),
        ),
        if (_checklist != null) ...[
          const SizedBox(height: 8),
          LinearProgressIndicator(value: ((_checklist!['percent'] as num?) ?? 0) / 100),
          const SizedBox(height: 6),
          Text(_checklist!['readyForReview'] == true ? 'Dossier complet : notre équipe l’examine.' : 'Il vous reste :', style: const TextStyle(fontWeight: FontWeight.w700)),
          for (final s in (_checklist!['steps'] as List).where((s) => s['done'] != true && s['owner'] == 'driver'))
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.radio_button_unchecked, color: Colors.orange),
              title: Text(s['label'] as String),
              subtitle: s['hint'] != null ? Text(s['hint'] as String) : null,
            ),
        ],
        const SizedBox(height: 12),
        for (final k in ['firstName', 'lastName']) Padding(padding: const EdgeInsets.only(bottom: 10), child: TextField(controller: _f[k], decoration: InputDecoration(labelText: k == 'firstName' ? 'Prénom' : 'Nom'))),
        DropdownButtonFormField<String>(
          value: _cityId,
          decoration: const InputDecoration(labelText: 'Ville'),
          items: widget.config.cities.map((c) => DropdownMenuItem(value: c.id, child: Text(c.name))).toList(),
          onChanged: (v) => setState(() => _cityId = v),
        ),
        const SizedBox(height: 16),
        const Text('Véhicule', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        Wrap(spacing: 8, children: (city?.classes ?? const []).map((v) => FilterChip(label: Text(v.name), selected: _classes.contains(v.code), onSelected: (s) => setState(() => s ? _classes.add(v.code) : _classes.remove(v.code)))).toList()),
        const SizedBox(height: 8),
        for (final k in ['vehicleMake', 'vehicleModel', 'vehicleColor', 'vehiclePlate', 'licenseNumber'])
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: TextField(controller: _f[k], decoration: InputDecoration(labelText: const {'vehicleMake': 'Marque', 'vehicleModel': 'Modèle', 'vehicleColor': 'Couleur', 'vehiclePlate': 'Immatriculation', 'licenseNumber': 'N° de permis'}[k])),
          ),
        if (_classes.any((x) => x == 'moto' || x.startsWith('moto_')))
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: TextField(controller: _cc, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Cylindrée de la moto (cm³)', helperText: 'Moins de 125 cm³ : courses possibles hors agglomération')),
          ),
        TextField(controller: _f['licenseCategory'], decoration: const InputDecoration(labelText: 'Catégorie de permis (A, B…)')),
        const SizedBox(height: 10),
        ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.badge_outlined), title: const Text('Expiration du permis'), subtitle: Text(_licenseExpiry ?? 'À renseigner'), onTap: () => _pickDate(_licenseExpiry, (v) => _licenseExpiry = v)),
        ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.verified_user_outlined), title: const Text('Expiration de l’assurance'), subtitle: Text(_insuranceExpiry ?? 'À renseigner'), onTap: () => _pickDate(_insuranceExpiry, (v) => _insuranceExpiry = v)),
        if (widget.driver['licenseVerification'] == 'verified') const Text('✔ Permis vérifié auprès de l’autorité', style: TextStyle(color: Colors.green, fontWeight: FontWeight.w600)),
        const SizedBox(height: 10),
        TextField(controller: _f['payoutPhone'], keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Numéro mobile money pour vos retraits')),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _save, child: const Text('Enregistrer')),
        const SizedBox(height: 20),
        const Text('Documents (photo nette, sans reflet)', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        for (final e in _docs.entries)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(e.value),
            subtitle: Text(_documents.where((d) => d['type'] == e.key).map((d) => {'pending': 'En vérification', 'approved': 'Validé ✔', 'rejected': 'Refusé : à reprendre'}[d['status']] ?? '').firstOrNull ?? 'À fournir'),
            trailing: OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40)), onPressed: _busy ? null : () => _upload(e.key), child: const Text('Photo')),
          ),
        const SizedBox(height: 12),
        TextButton(onPressed: widget.onChanged, child: const Text('Actualiser le statut')),
      ]),
    );
  }
}
