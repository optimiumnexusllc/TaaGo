import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:taago_core/taago_core.dart';

/// Paiement à la livraison : solde commerçant (montants encaissés par les livreurs) et reversements.
class MerchantScreen extends StatefulWidget {
  final TenantConfig config;
  const MerchantScreen({super.key, required this.config});
  @override
  State<MerchantScreen> createState() => _MerchantScreenState();
}

class _MerchantScreenState extends State<MerchantScreen> {
  Map<String, dynamic>? _data;
  String? _error;

  static const _labels = {'cod': 'Encaissé à la livraison', 'fee': 'Frais', 'payout': 'Demande de reversement', 'payout_reversal': 'Reversement refusé (restitué)', 'adjustment': 'Ajustement'};
  static const _status = {'pending': 'Vérification par l’équipe', 'processing': 'Envoi en cours', 'paid': 'Envoyé', 'rejected': 'Refusé'};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await Api.I.get('/me/merchant');
      if (mounted) setState(() { _data = Map<String, dynamic>.from(d); _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _payout() async {
    final c = widget.config;
    final balance = _data!['balance'] as int;
    final methods = c.paymentMethods.where((m) => m.method != 'cash').toList();
    if (methods.isEmpty) return toast(context, 'Aucun moyen de reversement disponible');
    final amountCtl = TextEditingController(text: '$balance');
    final phoneCtl = TextEditingController();
    String method = methods.first.method;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, set) => AlertDialog(
        title: const Text('Recevoir mon argent'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: amountCtl, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Montant (${c.currency})', helperText: 'Minimum 1 000')),
          DropdownButtonFormField<String>(value: method, decoration: const InputDecoration(labelText: 'Vers'),
              items: methods.map((m) => DropdownMenuItem(value: m.method, child: Text(m.label))).toList(), onChanged: (v) => set(() => method = v!)),
          TextField(controller: phoneCtl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Numéro mobile money')),
        ]),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Demander'))],
      )),
    );
    if (ok != true) return;
    try {
      await Api.I.post('/me/merchant/payouts', {'amount': int.tryParse(amountCtl.text.replaceAll(RegExp(r'\D'), '')) ?? 0, 'method': method, 'phone': phoneCtl.text.trim()});
      if (mounted) toast(context, 'Demande envoyée ✔ L’argent part automatiquement sur votre mobile money ; vous serez notifié.');
      _load();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    final df = DateFormat('dd/MM HH:mm');
    return Scaffold(
      appBar: AppBar(title: const Text('Paiement à la livraison')),
      body: _error != null
          ? Center(child: Text(_error!))
          : d == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(16), children: [
                    Card(child: Padding(padding: const EdgeInsets.all(18), child: Column(children: [
                      const Text('Mon solde commerçant'),
                      Text(formatMoney(d['balance'] as int, d['currency']), style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900)),
                      const SizedBox(height: 6),
                      Text('Vos clients paient le livreur à la remise du colis. Frais : ${(d['feeBps'] as int) / 100} % (minimum ${formatMoney(d['feeMin'] as int, d['currency'])}).', textAlign: TextAlign.center, style: const TextStyle(fontSize: 12)),
                      const SizedBox(height: 10),
                      FilledButton.icon(onPressed: (d['balance'] as int) >= 1000 ? _payout : null, icon: const Icon(Icons.send_to_mobile), label: const Text('Recevoir sur mon mobile money')),
                    ]))),
                    if ((d['payouts'] as List).isNotEmpty) ...[
                      const Padding(padding: EdgeInsets.fromLTRB(4, 16, 4, 4), child: Text('Reversements', style: TextStyle(fontWeight: FontWeight.w800))),
                      for (final p in d['payouts'] as List)
                        ListTile(dense: true, leading: Icon(p['status'] == 'paid' ? Icons.check_circle : p['status'] == 'rejected' ? Icons.cancel : Icons.hourglass_top),
                            title: Text('${formatMoney(p['amount'] as int, d['currency'])} → ${p['phone']}'),
                            subtitle: Text('${_status[p['status']] ?? p['status']}${p['reference'] != null ? ' · ${p['reference']}' : ''}'),
                            trailing: Text(df.format(DateTime.parse(p['createdAt']).toLocal()))),
                    ],
                    const Padding(padding: EdgeInsets.fromLTRB(4, 16, 4, 4), child: Text('Mouvements', style: TextStyle(fontWeight: FontWeight.w800))),
                    if ((d['transactions'] as List).isEmpty) const Text('Aucun mouvement. Ajoutez un montant à encaisser lors de votre prochain envoi de colis.'),
                    for (final t in d['transactions'] as List)
                      ListTile(dense: true, title: Text(_labels[t['type']] ?? t['type']), subtitle: Text('${t['note'] ?? ''}\n${df.format(DateTime.parse(t['createdAt']).toLocal())}'),
                          trailing: Text('${(t['amount'] as int) > 0 ? '+' : ''}${formatMoney(t['amount'] as int, d['currency'])}',
                              style: TextStyle(fontWeight: FontWeight.w700, color: (t['amount'] as int) > 0 ? Colors.green.shade700 : null))),
                  ]),
                ),
    );
  }
}
