import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:taago_core/taago_core.dart';
import 'package:url_launcher/url_launcher.dart';

const _labels = {
  'cod_collected': 'Paiement à la livraison encaissé (à reverser)', 'ride_earning': 'Course payée en ligne', 'commission': 'Commission', 'fleet_share': 'Part du parc', 'topup': 'Recharge',
  'payout': 'Retrait', 'bonus': 'Bonus', 'adjustment': 'Ajustement',
};

class WalletScreen extends StatefulWidget {
  final TenantConfig config;
  const WalletScreen({super.key, required this.config});
  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  Map<String, dynamic>? _w, _earn;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final w = await Api.I.get('/driver/wallet');
    final e = await Api.I.get('/driver/earnings?days=7');
    setState(() { _w = Map<String, dynamic>.from(w); _earn = Map<String, dynamic>.from(e); });
  }

  Future<void> _amountDialog(String title, Future<void> Function(int amount, String method) run) async {
    final ctl = TextEditingController();
    final methods = widget.config.paymentMethods.where((m) => m.method != 'cash').toList();
    String method = methods.isNotEmpty ? methods.first.method : 'orange_money';
    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, set) => AlertDialog(
            title: Text(title),
            content: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(controller: ctl, keyboardType: TextInputType.number, decoration: InputDecoration(suffixText: widget.config.currency)),
              if (methods.isNotEmpty)
                DropdownButton<String>(value: method, isExpanded: true, items: methods.map((m) => DropdownMenuItem(value: m.method, child: Text(m.label))).toList(), onChanged: (v) => set(() => method = v!)),
            ]),
            actions: [
              FilledButton(onPressed: () async {
                final a = int.tryParse(ctl.text.replaceAll(' ', ''));
                if (a == null || a <= 0) return;
                Navigator.pop(ctx);
                try { await run(a, method); } catch (e) { if (mounted) toast(context, e.toString()); }
                _load();
              }, child: const Text('Valider')),
            ],
          )),
    );
  }

  @override
  Widget build(BuildContext context) {
    final w = _w;
    final cur = widget.config.currency;
    return Scaffold(
      appBar: AppBar(title: Text(tr('wallet'))),
      body: w == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(18),
                    child: Column(children: [
                      const Text('Solde'),
                      Text(formatMoney(w['balance'], cur), style: TextStyle(fontSize: 34, fontWeight: FontWeight.w900, color: (w['balance'] as int) < 0 ? Colors.red : null)),
                      if (w['canGoOnline'] != true) Text('Rechargez au moins ${formatMoney((w['minBalance'] as int) - (w['balance'] as int), cur)} pour reprendre les courses', style: const TextStyle(color: Colors.red), textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      Row(children: [
                        Expanded(child: FilledButton(onPressed: () => _amountDialog('Recharger', (a, m) async {
                          final p = await Api.I.post('/driver/wallet/topup', {'amount': a, 'method': m});
                          if (p['checkoutUrl'] != null) await launchUrl(Uri.parse(p['checkoutUrl']), mode: LaunchMode.externalApplication);
                        }), child: const Text('Recharger'))),
                        const SizedBox(width: 10),
                        Expanded(child: OutlinedButton(onPressed: (w['balance'] as int) > 0 ? () => _amountDialog('Retirer', (a, _) async {
                          await Api.I.post('/driver/wallet/payout', {'amount': a});
                          if (mounted) toast(context, 'Retrait demandé');
                        }) : null, child: const Text('Retirer'))),
                      ]),
                    ]),
                  ),
                ),
                if (_earn != null)
                  Card(
                    child: ListTile(
                      title: Text('${tr('earnings')} (7 jours)'),
                      subtitle: Text('${_earn!['totalRides']} courses · ${formatMoney(_earn!['totalFares'], cur)} encaissés'),
                      trailing: Text(formatMoney(_earn!['totalEarnings'], cur), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
                    ),
                  ),
                const SizedBox(height: 8),
                const Text('Mouvements', style: TextStyle(fontWeight: FontWeight.w800)),
                const Text('Appuyez sur un mouvement pour le contester.', style: TextStyle(fontSize: 12)),
                ...(w['transactions'] as List).map((t) => ListTile(
                      dense: true,
                      onTap: () => openDispute(context, walletTransactionId: t['id'], rideId: t['rideId'], driver: true),
                      title: Text(_labels[t['type']] ?? t['type']),
                      subtitle: Text(DateFormat('dd/MM HH:mm').format(DateTime.parse(t['createdAt']).toLocal()) + (t['note'] != null ? ' · ${t['note']}' : '')),
                      trailing: Text(formatMoney(t['amount'], cur), style: TextStyle(color: (t['amount'] as int) < 0 ? Colors.red : Colors.green, fontWeight: FontWeight.w700)),
                    )),
              ]),
            ),
    );
  }
}
