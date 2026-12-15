import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// Vendeur de véhicules accepté : ses offres de location-vente (publier, modifier, retirer)
/// et les demandes reçues des chauffeurs (prénom seulement ; l'équipe fait le lien).
class DealerOffersScreen extends StatelessWidget {
  const DealerOffersScreen({super.key, required this.config});
  final TenantConfig config;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Mes offres de véhicules'),
            bottom: const TabBar(tabs: [Tab(text: 'Offres'), Tab(text: 'Demandes')]),
          ),
          body: TabBarView(children: [
            ApiList(
              path: '/me/vehicle-offers',
              empty: 'Aucune offre. Touchez « Nouvelle offre » pour proposer une moto, un tricycle ou une voiture.',
              header: (ctx, data, reload) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: FilledButton.icon(
                  onPressed: () async {
                    final saved = await Navigator.push<bool>(ctx, MaterialPageRoute(builder: (_) => OfferFormScreen(config: config)));
                    if (saved == true) reload();
                  },
                  icon: const Icon(Icons.add),
                  label: const Text('Nouvelle offre'),
                ),
              ),
              item: (ctx, o, reload) => Card(
                child: ListTile(
                  title: Text('${o['label']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text('${formatMoney(o['dailyInstallment'] as int, config.currency)} / jour · total ${formatMoney(o['totalPrice'] as int, config.currency)}'
                      '${o['stock'] != null ? ' · stock ${o['stock']}' : ''}${o['active'] == true ? '' : ' · retirée'}'),
                  trailing: const Icon(Icons.edit),
                  onTap: () async {
                    final saved = await Navigator.push<bool>(ctx, MaterialPageRoute(builder: (_) => OfferFormScreen(config: config, offer: o)));
                    if (saved == true) reload();
                  },
                ),
              ),
            ),
            ApiList(
              path: '/me/vehicle-offer-requests',
              empty: 'Aucune demande pour le moment.',
              item: (ctx, r, reload) => Card(
                child: ListTile(
                  leading: const Icon(Icons.person),
                  title: Text('${r['driverFirstName']} · ${r['label']}'),
                  subtitle: Text('${statusLabel(r['status'] as String)} · ${shortDate(r['createdAt'] as String?)}'),
                ),
              ),
            ),
          ]),
        ),
      );
}

/// Formulaire d'une offre : montants entiers en francs, catégorie parmi celles de la marque
class OfferFormScreen extends StatefulWidget {
  const OfferFormScreen({super.key, required this.config, this.offer});
  final TenantConfig config;
  final Map<String, dynamic>? offer;

  @override
  State<OfferFormScreen> createState() => _OfferFormScreenState();
}

class _OfferFormScreenState extends State<OfferFormScreen> {
  late final _label = TextEditingController(text: widget.offer?['label'] as String?);
  late final _total = TextEditingController(text: widget.offer?['totalPrice']?.toString());
  late final _deposit = TextEditingController(text: widget.offer?['deposit']?.toString());
  late final _daily = TextEditingController(text: widget.offer?['dailyInstallment']?.toString());
  late final _stock = TextEditingController(text: widget.offer?['stock']?.toString());
  late final _desc = TextEditingController(text: widget.offer?['description'] as String?);
  late String? _class = widget.offer?['vehicleClassCode'] as String?;
  late bool _active = widget.offer?['active'] as bool? ?? true;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_label, _total, _deposit, _daily, _stock, _desc]) {
      c.dispose();
    }
    super.dispose();
  }

  List<VehicleClassInfo> get _classes {
    final seen = <String>{};
    return [for (final c in widget.config.cities) ...c.classes].where((v) => seen.add(v.code)).toList();
  }

  int? _int(TextEditingController c) => int.tryParse(c.text.replaceAll(RegExp(r'\s'), ''));

  Future<void> _save() async {
    final total = _int(_total), daily = _int(_daily);
    if (_label.text.trim().length < 2 || _class == null || total == null || daily == null) {
      toast(context, 'Indiquez le véhicule, sa catégorie, le prix total et l’échéance par jour');
      return;
    }
    setState(() => _busy = true);
    final body = {
      'label': _label.text.trim(),
      'vehicleClassCode': _class,
      'totalPrice': total,
      'deposit': _int(_deposit) ?? 0,
      'dailyInstallment': daily,
      'stock': _int(_stock),
      'description': _desc.text.trim(),
      'active': _active,
    };
    try {
      if (widget.offer == null) {
        await Api.I.post('/me/vehicle-offers', body);
      } else {
        await Api.I.patch('/me/vehicle-offers/${widget.offer!['id']}', body);
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final classes = _classes;
    final value = classes.any((c) => c.code == _class) ? _class : null;
    return Scaffold(
      appBar: AppBar(title: Text(widget.offer == null ? 'Nouvelle offre' : 'Modifier l’offre')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _label, decoration: const InputDecoration(labelText: 'Véhicule (marque, modèle, neuf ou occasion)')),
        DropdownButtonFormField<String>(
          value: value,
          items: [for (final c in classes) DropdownMenuItem(value: c.code, child: Text(c.name))],
          onChanged: (v) => setState(() => _class = v),
          decoration: const InputDecoration(labelText: 'Catégorie'),
        ),
        TextField(controller: _total, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Prix total (${widget.config.currency})')),
        TextField(controller: _deposit, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Apport à la remise (0 si aucun)')),
        TextField(controller: _daily, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Échéance par jour')),
        TextField(controller: _stock, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Véhicules disponibles (vide : sans limite)')),
        TextField(controller: _desc, maxLines: 3, decoration: const InputDecoration(labelText: 'Description (garantie, entretien inclus…)')),
        SwitchListTile(value: _active, onChanged: (v) => setState(() => _active = v), title: const Text('Offre visible des chauffeurs')),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _save, child: const Text('Enregistrer')),
      ]),
    );
  }
}
