import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:share_plus/share_plus.dart';
import 'package:taago_core/taago_core.dart';

/// Forfaits sans commission, objectifs (primes) et parrainage chauffeur
class GrowthScreen extends StatefulWidget {
  final TenantConfig config;
  const GrowthScreen({super.key, required this.config});
  @override
  State<GrowthScreen> createState() => _GrowthScreenState();
}

class _GrowthScreenState extends State<GrowthScreen> {
  Map<String, dynamic>? _plans, _ref;
  List _inc = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final p = await Api.I.get('/driver/plans');
    final i = await Api.I.get('/driver/incentives');
    final r = await Api.I.get('/me/referral');
    setState(() { _plans = Map<String, dynamic>.from(p); _inc = i as List; _ref = Map<String, dynamic>.from(r); });
  }

  Future<void> _buy(Map p) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Forfait ${p['name']}'),
        content: Text('${formatMoney(p['price'], widget.config.currency)} seront débités de votre portefeuille. Vous gardez 100 % de vos courses pendant la durée du forfait.'),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Acheter'))],
      ),
    );
    if (ok != true) return;
    try {
      await Api.I.post('/driver/plans/${p['id']}/buy');
      if (mounted) toast(context, 'Forfait activé ✔');
      _load();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final cur = widget.config.currency;
    final until = _plans?['subscriptionUntil'] != null ? DateTime.parse(_plans!['subscriptionUntil']).toLocal() : null;
    final active = until != null && until.isAfter(DateTime.now());
    return Scaffold(
      appBar: AppBar(title: const Text('Forfaits & objectifs')),
      body: _plans == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                if (widget.config.features.driverSubscriptions) ...[
                  const Text('Forfait sans commission', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  Text(active ? 'Actif jusqu’au ${DateFormat('dd/MM à HH:mm').format(until)} : vous gardez 100 % de vos courses.' : 'Sans forfait, la commission habituelle s’applique.'),
                  const SizedBox(height: 8),
                  ...(_plans!['plans'] as List).map((p) => Card(
                        child: ListTile(
                          title: Text(p['name'], style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text(p['durationHours'] >= 24 ? '${p['durationHours'] ~/ 24} jour(s) à 0 % de commission' : '${p['durationHours']} h à 0 % de commission'),
                          trailing: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 40)), onPressed: () => _buy(p), child: Text(formatMoney(p['price'], cur))),
                        ),
                      )),
                  const SizedBox(height: 20),
                ],
                const Text('Objectifs en cours', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                if (_inc.isEmpty) const Text('Aucun objectif pour le moment.'),
                ..._inc.map((i) => Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(i['name'], style: const TextStyle(fontWeight: FontWeight.w800)),
                          if (i['description'] != null) Text(i['description']),
                          const SizedBox(height: 8),
                          LinearProgressIndicator(value: ((i['ridesDone'] as int) / (i['ridesTarget'] as int)).clamp(0, 1).toDouble(), minHeight: 8),
                          const SizedBox(height: 6),
                          Text(i['reached'] ? 'Atteint ✔ Prime de ${formatMoney(i['bonus'], cur)} versée' : '${i['ridesDone']}/${i['ridesTarget']} courses · prime ${formatMoney(i['bonus'], cur)} · fin le ${DateFormat('dd/MM').format(DateTime.parse(i['endsAt']).toLocal())}'),
                        ]),
                      ),
                    )),
                const SizedBox(height: 20),
                if (_ref != null) ...[
                  const Text('Parrainer un chauffeur', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  Text(_ref!['rule']),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: () => SharePlus.instance.share(ShareParams(text: 'Rejoins ${widget.config.branding.appName} comme chauffeur ! Mon code de parrainage : ${_ref!['code']}')),
                    icon: const Icon(Icons.share),
                    label: Text('Partager mon code ${_ref!['code']}'),
                  ),
                ],
              ]),
            ),
    );
  }
}
