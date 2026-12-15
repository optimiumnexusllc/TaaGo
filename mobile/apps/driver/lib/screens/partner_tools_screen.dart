import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// « Mon parc » : le chauffeur saisit le code donné par le gérant de son parc pour s'y rattacher,
/// ou le quitte. Un seul parc à la fois ; essais de code limités côté serveur.
class MyFleetScreen extends StatefulWidget {
  const MyFleetScreen({super.key});

  @override
  State<MyFleetScreen> createState() => _MyFleetScreenState();
}

class _MyFleetScreenState extends State<MyFleetScreen> {
  final _code = TextEditingController();
  Map<String, dynamic>? _fleet;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final f = await Api.I.get('/driver/me/fleet');
      if (mounted) setState(() => _fleet = f is Map ? Map<String, dynamic>.from(f) : null);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _join() async {
    final code = _code.text.trim();
    if (code.length < 6) {
      toast(context, 'Le code a 6 caractères : demandez-le au gérant de votre parc');
      return;
    }
    setState(() => _busy = true);
    try {
      final f = await Api.I.post('/driver/me/fleet', {'code': code});
      if (!mounted) return;
      setState(() => _fleet = Map<String, dynamic>.from(f as Map));
      _code.clear();
      toast(context, 'Vous êtes rattaché au parc « ${_fleet!['name']} »');
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _leave() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Quitter le parc ?'),
        content: Text('Vous ne serez plus rattaché à « ${_fleet?['name']} ». Vos courses passées restent comptées.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Quitter')),
        ],
      ),
    );
    if (yes != true) return;
    setState(() => _busy = true);
    try {
      await Api.I.delete('/driver/me/fleet');
      if (mounted) setState(() => _fleet = null);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Mon parc')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (_error != null) ...[
                Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                TextButton.icon(onPressed: _load, icon: const Icon(Icons.refresh), label: const Text('Réessayer')),
              ],
              if (_fleet != null) ...[
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.garage, size: 36),
                    title: Text('${_fleet!['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: const Text('Votre parc. Une part de vos gains lui revient, selon l’accord passé avec le gérant.'),
                  ),
                ),
                const SizedBox(height: 12),
                OutlinedButton.icon(onPressed: _busy ? null : _leave, icon: const Icon(Icons.logout), label: const Text('Quitter ce parc')),
              ] else ...[
                const Text('Vous travaillez pour un parc ? Saisissez le code que vous a donné son gérant.', style: TextStyle(fontSize: 16)),
                const SizedBox(height: 12),
                TextField(
                  controller: _code,
                  textCapitalization: TextCapitalization.characters,
                  maxLength: 8,
                  style: const TextStyle(fontSize: 24, letterSpacing: 4, fontWeight: FontWeight.w800),
                  decoration: const InputDecoration(labelText: 'Code du parc', hintText: 'K7P3QX', prefixIcon: Icon(Icons.vpn_key)),
                ),
                const SizedBox(height: 8),
                FilledButton.icon(onPressed: _busy ? null : _join, icon: const Icon(Icons.group_add), label: const Text('Rejoindre le parc')),
              ],
            ]),
    );
  }
}

/// Location-vente proposée par les vendeurs de véhicules partenaires : le chauffeur choisit une offre
/// et envoie une demande ; l'équipe vérifie son dossier et signe le contrat aux montants affichés.
class VehicleOffersScreen extends StatelessWidget {
  final TenantConfig config;
  const VehicleOffersScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Acheter un véhicule'),
            bottom: const TabBar(tabs: [Tab(text: 'Offres'), Tab(text: 'Mes demandes')]),
          ),
          body: TabBarView(children: [
            ApiList(
              path: '/driver/vehicle-offers',
              empty: 'Aucune offre pour le moment. Revenez bientôt.',
              item: (ctx, o, reload) => Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${o['label']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                    Text('Vendu par ${o['dealerName']}'),
                    const SizedBox(height: 6),
                    Text('${formatMoney(o['dailyInstallment'] as int, config.currency)} par jour', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
                    Text('Prix total ${formatMoney(o['totalPrice'] as int, config.currency)} · apport ${formatMoney(o['deposit'] as int, config.currency)}'),
                    if (o['description'] != null) Text('${o['description']}'),
                    if (o['stock'] == 0) const Text('Plus disponible pour le moment'),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: o['stock'] == 0 ? null : () async {
                        try {
                          await Api.I.post('/driver/vehicle-offers/${o['id']}/request', {});
                          if (ctx.mounted) toast(ctx, 'Demande envoyée : l’équipe vous contacte');
                        } catch (e) {
                          if (ctx.mounted) toast(ctx, e.toString());
                        }
                      },
                      child: const Text('Je suis intéressé'),
                    ),
                  ]),
                ),
              ),
            ),
            ApiList(
              path: '/driver/vehicle-requests',
              empty: 'Aucune demande.',
              item: (ctx, r, reload) => Card(
                child: ListTile(
                  leading: const Icon(Icons.two_wheeler),
                  title: Text('${(r['offer'] as Map?)?['label'] ?? 'Offre retirée'}'),
                  subtitle: Text('${formatMoney(r['dailyInstallment'] as int, config.currency)} par jour · ${statusLabel(r['status'] as String)}${r['status'] == 'declined' && r['decisionNote'] != null ? ' · ${r['decisionNote']}' : ''}'),
                ),
              ),
            ),
          ]),
        ),
      );
}
