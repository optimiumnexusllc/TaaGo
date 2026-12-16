import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:taago_core/taago_core.dart';

import 'partner_screen.dart';
import 'vitrine_screen.dart' show shopImage;

List<Map<String, dynamic>> _maps(dynamic list) => (list as List<dynamic>).map((e) => Map<String, dynamic>.from(e as Map)).toList();

const _days = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

/// Étapes vues par le commerce
const Map<String, String> _orderLabel = {
  'placed': 'À accepter',
  'accepted': 'En préparation',
  'dispatching': 'Livreur demandé…',
  'dispatched': 'Livreur envoyé',
  'rejected': 'Refusée',
  'cancelled': 'Annulée par le client',
  'expired': 'Expirée (sans réponse)',
  'dispatch_failed': 'Aucun livreur : à relancer',
};

/// Options écrites une par ligne : « Taille* : Petit=0, Grand=500 » (* obligatoire), « +Suppléments : Viande=500 » (+ plusieurs choix)
String optionsToText(List<Map<String, dynamic>> groups) => groups
    .map((g) => '${g['multiple'] == true ? '+' : ''}${g['name']}${g['required'] == true ? '*' : ''} : ${_maps(g['choices']).map((c) => '${c['name']}=${c['price']}').join(', ')}')
    .join(' ; ');

List<Map<String, dynamic>> textToOptions(String text, List<Map<String, dynamic>> previous) {
  final out = <Map<String, dynamic>>[];
  for (final raw in text.split(RegExp(r'[;\n]')).map((l) => l.trim()).where((l) => l.isNotEmpty)) {
    final colon = raw.indexOf(':');
    if (colon < 0) throw FormatException('Option « $raw » : écrivez « Nom : choix=prix, choix=prix »');
    var head = raw.substring(0, colon).trim();
    final multiple = head.startsWith('+');
    if (multiple) head = head.substring(1);
    final required = head.endsWith('*');
    if (required) head = head.substring(0, head.length - 1);
    final name = head.trim();
    final known = previous.where((g) => g['name'] == name).firstOrNull;
    final choices = <Map<String, dynamic>>[];
    for (final c in raw.substring(colon + 1).split(',').map((c) => c.trim()).where((c) => c.isNotEmpty)) {
      final parts = c.split('=');
      final label = parts.first.trim();
      final price = parts.length > 1 ? int.tryParse(parts[1].replaceAll(' ', '')) : 0;
      if (label.isEmpty || price == null || price < 0) throw FormatException('Choix « $c » : écrivez Nom=prix (0 si gratuit)');
      final id = known == null ? null : _maps(known['choices']).where((k) => k['name'] == label).firstOrNull?['id'];
      choices.add({if (id != null) 'id': id, 'name': label, 'price': price});
    }
    out.add({if (known != null) 'id': known['id'], 'name': name, 'required': required, 'multiple': multiple, 'choices': choices});
  }
  return out;
}

/// « Mon commerce » : un restaurant ou une boutique de la vitrine (plusieurs : choix d'abord)
class MyShopScreen extends StatefulWidget {
  final TenantConfig config;
  const MyShopScreen({super.key, required this.config});

  @override
  State<MyShopScreen> createState() => _MyShopScreenState();
}

class _MyShopScreenState extends State<MyShopScreen> {
  List<Map<String, dynamic>>? _shops;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.I.get('/me/shops');
      if (mounted) setState(() { _shops = _maps(r); _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e is ApiException ? e.message : 'Connexion impossible');
    }
  }

  @override
  Widget build(BuildContext context) {
    final shops = _shops;
    if (shops != null && shops.length == 1) return ShopDashboard(config: widget.config, shopId: shops.first['id'] as String);
    return Scaffold(
      appBar: AppBar(title: const Text('Mon commerce')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          if (_error != null) Text(_error!),
          if (shops == null && _error == null) const Center(child: CircularProgressIndicator()),
          if (shops != null && shops.isEmpty) ...[
            const Text('Vous n’avez pas encore de restaurant ni de boutique dans l’app.'),
            const SizedBox(height: 12),
            FilledButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => PartnerScreen(config: widget.config))), child: const Text('Devenir partenaire')),
          ],
          for (final s in shops ?? const <Map<String, dynamic>>[])
            Card(
              child: ListTile(
                leading: shopImage(s['imageUrl'] as String?, size: 48),
                title: Text(s['name'] as String, style: const TextStyle(fontWeight: FontWeight.w800)),
                subtitle: Text('${s['waitingOrders']} commande(s) à accepter'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ShopDashboard(config: widget.config, shopId: s['id'] as String))).then((_) => _load()),
              ),
            ),
        ]),
      ),
    );
  }
}

/// Tableau de bord d'un commerce : commandes reçues, menu, réglages
class ShopDashboard extends StatefulWidget {
  final TenantConfig config;
  final String shopId;
  const ShopDashboard({super.key, required this.config, required this.shopId});

  @override
  State<ShopDashboard> createState() => _ShopDashboardState();
}

class _ShopDashboardState extends State<ShopDashboard> {
  Map<String, dynamic>? _shop;
  List<Map<String, dynamic>> _orders = [];
  List<Map<String, dynamic>> _products = [];
  String? _error;
  bool _loaded = false;
  StreamSubscription<(String, Map<String, dynamic>)>? _sub;
  Timer? _poll;

  String get _id => widget.shopId;
  String get _cur => widget.config.currency;

  @override
  void initState() {
    super.initState();
    _loadAll();
    // nouvelle commande, annulation, livreur envoyé : l'écran suit ; relecture régulière si le temps réel décroche
    _sub = Realtime.I.events.listen((e) {
      if (e.$1 != 'shop:order') return;
      // nouvelle commande : vibration et son, même écran ouvert (8 minutes pour répondre)
      if (e.$2['status'] == 'placed') {
        HapticFeedback.heavyImpact();
        SystemSound.play(SystemSoundType.alert);
      }
      _loadOrders();
    });
    // relecture de secours si le temps réel décroche, espacée pour économiser les données
    _poll = Timer.periodic(const Duration(seconds: 90), (_) => _loadOrders());
  }

  @override
  void dispose() {
    _sub?.cancel();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _loadAll() async {
    await _loadShop();
    await _loadOrders();
    await _loadProducts();
  }

  Future<void> _loadShop() async {
    try {
      final all = _maps(await Api.I.get('/me/shops'));
      if (mounted) setState(() { _shop = all.where((s) => s['id'] == _id).firstOrNull; _error = null; _loaded = true; });
    } catch (e) {
      if (mounted) setState(() => _error = e is ApiException ? e.message : 'Connexion impossible');
    }
  }

  Future<void> _loadOrders() async {
    try {
      final r = _maps(await Api.I.get('/me/shops/$_id/orders'));
      if (mounted) setState(() => _orders = r);
    } catch (_) {/* nouvel essai au prochain passage */}
  }

  Future<void> _loadProducts() async {
    try {
      final r = _maps(await Api.I.get('/me/shops/$_id/products'));
      if (mounted) setState(() => _products = r);
    } catch (_) {/* nouvel essai au prochain passage */}
  }

  // ------------------------------------------------------------ ouverture
  Future<void> _togglePause() async {
    final s = _shop!;
    final paused = s['pausedUntil'] != null && DateTime.parse(s['pausedUntil'] as String).isAfter(DateTime.now());
    if (paused) {
      await attempt(context, () => Api.I.post('/me/shops/$_id/pause', {'minutes': 0}), success: 'Vous recevez de nouveau des commandes');
      return _loadShop();
    }
    final minutes = await showDialog<int>(
      context: context,
      builder: (ctx) => SimpleDialog(title: const Text('Fermer pendant…'), children: [
        for (final m in const [30, 60, 120, 240, 720])
          SimpleDialogOption(onPressed: () => Navigator.pop(ctx, m), child: Padding(padding: const EdgeInsets.all(8), child: Text(m < 60 ? '$m minutes' : '${m ~/ 60} heure(s)'))),
      ]),
    );
    if (minutes == null || !mounted) return;
    await attempt(context, () => Api.I.post('/me/shops/$_id/pause', {'minutes': minutes}), success: 'Fermé : plus de nouvelles commandes');
    await _loadShop();
  }

  // ------------------------------------------------------------ commandes
  Future<void> _accept(Map<String, dynamic> o) async {
    final base = (_shop?['prepMinutes'] as int?) ?? 20;
    final options = <int>{0, 5, 10, 15, 20, 30, 45, 60, base}.toList()..sort();
    final prep = await showDialog<int>(
      context: context,
      builder: (ctx) => SimpleDialog(title: Text('Commande #${o['number']} prête dans…'), children: [
        for (final m in options)
          SimpleDialogOption(
            onPressed: () => Navigator.pop(ctx, m),
            child: Padding(padding: const EdgeInsets.all(8), child: Text(m == 0 ? 'Déjà prête' : '$m minutes', style: TextStyle(fontWeight: m == base ? FontWeight.w900 : FontWeight.w500))),
          ),
      ]),
    );
    if (prep == null || !mounted) return;
    await attempt(context, () => Api.I.post('/me/shops/orders/${o['id']}/accept', {'prepMinutes': prep}), success: 'Acceptée : le livreur arrivera quand ce sera prêt');
    await _loadOrders();
  }

  Future<void> _reject(Map<String, dynamic> o) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(title: const Text('Pourquoi refuser ?'), children: [
        for (final r in const ['Un article est épuisé', 'Trop de commandes en ce moment', 'Nous fermons bientôt', 'Adresse trop loin'])
          SimpleDialogOption(onPressed: () => Navigator.pop(ctx, r), child: Padding(padding: const EdgeInsets.all(8), child: Text(r))),
      ]),
    );
    if (reason == null || !mounted) return;
    await attempt(context, () => Api.I.post('/me/shops/orders/${o['id']}/reject', {'reason': reason}), success: 'Commande refusée : le client est prévenu');
    await _loadOrders();
  }

  Future<void> _ready(Map<String, dynamic> o) async {
    final r = await attempt(context, () => Api.I.post('/me/shops/orders/${o['id']}/ready'));
    if (r != null && mounted) toast(context, (r as Map)['outcome'] == 'dispatched' ? 'Un livreur arrive' : 'Recherche d’un livreur : nouvel essai dans un instant');
    await _loadOrders();
  }

  // ------------------------------------------------------------ menu
  Future<void> _editProduct([Map<String, dynamic>? p]) async {
    final previous = p == null ? <Map<String, dynamic>>[] : _maps(p['options'] ?? const []);
    final v = await askForm(context, p == null ? 'Nouvel article' : 'Modifier « ${p['name']} »', [
      Ask('name', 'Nom', initial: p?['name'] as String?),
      Ask('price', 'Prix ($_cur)', type: TextInputType.number, initial: p == null ? null : '${p['price']}'),
      Ask('section', 'Rubrique (Plats, Boissons…)', initial: (p?['section'] as String?) ?? 'Menu'),
      Ask('description', 'Description (facultatif)', initial: p?['description'] as String?),
      Ask('stock', 'Stock (vide = non suivi)', type: TextInputType.number, initial: p?['stock'] == null ? '' : '${p!['stock']}'),
      Ask('options', 'Options (facultatif)', initial: optionsToText(previous)),
    ], intro: 'Options séparées par « ; ». * = obligatoire, + devant le nom = plusieurs choix. Ex. : Taille* : Petit=0, Grand=500 ; +Suppléments : Viande=500');
    if (v == null || !mounted) return;
    final price = int.tryParse(v['price']!.replaceAll(' ', ''));
    if (v['name']!.isEmpty || price == null) return toast(context, 'Indiquez le nom et le prix');
    final List<Map<String, dynamic>> options;
    try {
      options = textToOptions(v['options']!, previous);
    } on FormatException catch (e) {
      return toast(context, e.message);
    }
    final body = {
      'name': v['name'],
      'price': price,
      'section': v['section']!.isEmpty ? 'Menu' : v['section'],
      'description': v['description'],
      'stock': v['stock']!.isEmpty ? null : int.tryParse(v['stock']!),
      'options': options,
    };
    await attempt(context, () => p == null ? Api.I.post('/me/shops/$_id/products', body) : Api.I.patch('/me/shops/products/${p['id']}', body), success: 'Menu enregistré');
    await _loadProducts();
  }

  Future<void> _toggleAvailable(Map<String, dynamic> p, bool v) async {
    await attempt(context, () => Api.I.patch('/me/shops/products/${p['id']}', {'available': v}));
    await _loadProducts();
  }

  Future<void> _deleteProduct(Map<String, dynamic> p) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Supprimer « ${p['name']} » ?'),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Non')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Supprimer'))],
      ),
    );
    if (ok != true || !mounted) return;
    await attempt(context, () => Api.I.delete('/me/shops/products/${p['id']}'));
    await _loadProducts();
  }

  // ------------------------------------------------------------ réglages
  Future<void> _editSettings() async {
    final s = _shop!;
    final hours = Map<String, dynamic>.from(s['openingHours'] as Map? ?? {});
    final openDays = hours.entries.where((e) => (e.value as List).isNotEmpty).toList();
    final ranges = openDays.isEmpty ? '' : (openDays.first.value as List).map((r) => '${(r as List)[0]}-${r[1]}').join(', ');
    final closed = <int>{if (openDays.isNotEmpty) for (var d = 0; d < 7; d++) if (((hours['$d'] as List?) ?? const []).isEmpty) d};
    final v = await showDialog<Map<String, dynamic>>(context: context, builder: (ctx) => _SettingsDialog(shop: s, ranges: ranges, closed: closed, currency: _cur));
    if (v == null || !mounted) return;
    await attempt(context, () => Api.I.patch('/me/shops/$_id', v), success: 'Réglages enregistrés');
    await _loadShop();
  }

  @override
  Widget build(BuildContext context) {
    final s = _shop;
    final hm = DateFormat('HH:mm');
    final pending = _orders.where((o) => o['status'] == 'placed' || o['status'] == 'accepted' || o['status'] == 'dispatch_failed').toList();
    final past = _orders.where((o) => !pending.contains(o)).take(30).toList();
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: Text((s?['name'] as String?) ?? 'Mon commerce'),
          bottom: TabBar(tabs: [
            Tab(text: pending.isEmpty ? 'Commandes' : 'Commandes (${pending.length})'),
            const Tab(text: 'Menu'),
            const Tab(text: 'Réglages'),
          ]),
        ),
        body: _error != null || (s == null && _loaded)
            ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
                Padding(padding: const EdgeInsets.all(16), child: Text(_error ?? 'Commerce introuvable', textAlign: TextAlign.center)),
                OutlinedButton.icon(onPressed: _loadAll, icon: const Icon(Icons.refresh), label: const Text('Réessayer')),
              ]))
            : s == null
                ? const Center(child: CircularProgressIndicator())
                : TabBarView(children: [
                    // ---------------------------------------------------- commandes
                    RefreshIndicator(
                      onRefresh: _loadAll,
                      child: ListView(padding: const EdgeInsets.all(12), children: [
                        if (s['status'] == 'draft')
                          Card(color: Colors.orange.shade50, child: const ListTile(leading: Icon(Icons.info_outline), title: Text('En attente d’activation'), subtitle: Text('Ajoutez votre menu (onglet Menu) : l’équipe vérifie puis vous ouvre dans l’app.'))),
                        if (s['status'] == 'suspended')
                          Card(color: Colors.red.shade50, child: const ListTile(leading: Icon(Icons.block), title: Text('Commerce suspendu'), subtitle: Text('Contactez l’équipe pour en savoir plus.'))),
                        if (s['status'] == 'active') _openSwitch(s),
                        if (pending.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Text('Aucune commande en cours. Les nouvelles commandes arrivent ici, avec une notification et un SMS.', textAlign: TextAlign.center)),
                        for (final o in pending) _orderCard(o, hm, active: true),
                        if (past.isNotEmpty) const Padding(padding: EdgeInsets.fromLTRB(4, 16, 4, 4), child: Text('Historique', style: TextStyle(fontWeight: FontWeight.w800))),
                        for (final o in past) _orderCard(o, hm, active: false),
                      ]),
                    ),
                    // ---------------------------------------------------- menu
                    RefreshIndicator(
                      onRefresh: _loadProducts,
                      child: ListView(padding: const EdgeInsets.all(12), children: [
                        FilledButton.icon(onPressed: () => _editProduct(), icon: const Icon(Icons.add), label: const Text('Ajouter un article')),
                        if (_products.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Text('Menu vide : ajoutez vos plats ou produits.', textAlign: TextAlign.center)),
                        for (final p in _products)
                          Card(
                            child: ListTile(
                              title: Text('${p['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                              subtitle: Text([
                                '${p['section']} · ${formatMoney(p['price'] as int, _cur)}',
                                if (p['stock'] != null) 'Stock : ${p['stock']}',
                                if ((p['options'] as List? ?? const []).isNotEmpty) 'Options : ${_maps(p['options']).map((g) => g['name']).join(', ')}',
                              ].join('\n')),
                              isThreeLine: true,
                              onTap: () => _editProduct(p),
                              onLongPress: () => _deleteProduct(p),
                              trailing: Switch(value: p['available'] == true, onChanged: (v) => _toggleAvailable(p, v)),
                            ),
                          ),
                        if (_products.isNotEmpty) const Padding(padding: EdgeInsets.all(8), child: Text('Interrupteur : disponible ou épuisé. Appui long : supprimer.', style: TextStyle(fontSize: 12, color: Palette.muted))),
                      ]),
                    ),
                    // ---------------------------------------------------- réglages
                    ListView(padding: const EdgeInsets.all(12), children: [
                      ListTile(leading: const Icon(Icons.timer), title: const Text('Préparation habituelle'), subtitle: Text('${s['prepMinutes']} minutes')),
                      ListTile(leading: const Icon(Icons.shopping_basket), title: const Text('Commande minimum'), subtitle: Text(formatMoney(s['minOrder'] as int, _cur))),
                      ListTile(leading: const Icon(Icons.schedule), title: const Text('Horaires'), subtitle: Text(_hoursText(s['openingHours']))),
                      ListTile(leading: const Icon(Icons.place), title: const Text('Repère pour le livreur'), subtitle: Text((s['landmark'] as String?) ?? '—')),
                      const SizedBox(height: 8),
                      FilledButton.icon(onPressed: _editSettings, icon: const Icon(Icons.edit), label: const Text('Modifier')),
                      const SizedBox(height: 12),
                      const Text('Les montants des articles sont encaissés par le livreur et crédités sur votre solde « Paiement à la livraison » (Mon compte), frais déduits.', style: TextStyle(fontSize: 13, color: Palette.muted)),
                    ]),
                  ]),
      ),
    );
  }

  /// Ouvert, en pause (« Fermé maintenant », à rouvrir) ou fermé selon les horaires (à changer dans Réglages)
  Widget _openSwitch(Map<String, dynamic> s) {
    final paused = s['pausedUntil'] != null && DateTime.parse(s['pausedUntil'] as String).isAfter(DateTime.now());
    final open = s['openNow'] == true;
    final String subtitle;
    if (open) {
      subtitle = 'Touchez pour fermer un moment';
    } else if (paused) {
      subtitle = 'Fermé maintenant${s['opensAt'] != null ? ' jusqu’${s['opensAt']}' : ''} : touchez pour rouvrir';
    } else {
      subtitle = 'Fermé selon vos horaires (onglet Réglages)${s['opensAt'] != null ? ' · ouvre ${s['opensAt']}' : ''}';
    }
    return Card(
      child: SwitchListTile(
        value: open,
        onChanged: open || paused ? (_) => _togglePause() : null,
        title: Text(open ? 'Ouvert : vous recevez des commandes' : 'Fermé'),
        subtitle: Text(subtitle),
      ),
    );
  }

  String _hoursText(dynamic raw) {
    final h = Map<String, dynamic>.from(raw as Map? ?? {});
    final open = [for (var d = 0; d < 7; d++) if (((h['$d'] as List?) ?? const []).isNotEmpty) d];
    if (open.isEmpty) return 'Toujours ouvert (fermez avec l’interrupteur)';
    final ranges = (h['${open.first}'] as List).map((r) => '${(r as List)[0]}–${r[1]}').join(', ');
    final closed = [for (var d = 0; d < 7; d++) if (!open.contains(d)) _days[d]];
    return '$ranges${closed.isEmpty ? ', tous les jours' : ' · fermé : ${closed.join(', ')}'}';
  }

  Widget _orderCard(Map<String, dynamic> o, DateFormat hm, {required bool active}) {
    final status = o['status'] as String;
    return Card(
      color: status == 'placed' ? Colors.amber.shade50 : null,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text('#${o['number']} · ${o['customerName']}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17))),
            Text(formatMoney(o['goodsAmount'] as int, _cur), style: const TextStyle(fontWeight: FontWeight.w800)),
          ]),
          Text(_orderLabel[status] ?? status, style: const TextStyle(fontWeight: FontWeight.w700)),
          if (status == 'placed' && o['expiresAt'] != null) Text('Répondez avant ${hm.format(DateTime.parse(o['expiresAt'] as String).toLocal())}', style: TextStyle(color: Colors.red.shade700)),
          if (status == 'accepted' && o['dispatchAt'] != null) Text('Livreur demandé à ${hm.format(DateTime.parse(o['dispatchAt'] as String).toLocal())}'),
          const SizedBox(height: 6),
          for (final i in _maps(o['items']))
            Text('${i['quantity']} × ${i['name']}${(i['options'] as List).isEmpty ? '' : ' — ${(i['options'] as List).join(', ')}'}'),
          if (o['note'] != null) Text('📝 ${o['note']}', style: const TextStyle(fontWeight: FontWeight.w600)),
          if (o['dropoffArea'] != null) Text('📍 ${o['dropoffArea']}', style: const TextStyle(color: Palette.muted)),
          if (o['pickupCode'] != null)
            Container(
              margin: const EdgeInsets.only(top: 8),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: Colors.green.shade50, borderRadius: BorderRadius.circular(12)),
              child: Text('Code à donner au livreur : ${o['pickupCode']}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
            ),
          if (active)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(spacing: 8, runSpacing: 8, children: [
                if (status == 'placed') FilledButton.icon(onPressed: () => _accept(o), icon: const Icon(Icons.check), label: const Text('Accepter')),
                if (status == 'placed' || status == 'accepted') OutlinedButton(onPressed: () => _reject(o), child: const Text('Refuser')),
                if (status == 'accepted') FilledButton.icon(onPressed: () => _ready(o), icon: const Icon(Icons.delivery_dining), label: const Text('C’est prêt')),
                if (status == 'dispatch_failed') FilledButton.icon(onPressed: () => _ready(o), icon: const Icon(Icons.refresh), label: const Text('Relancer la livraison')),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// Réglages du commerce : préparation, minimum, horaires, description, repère
class _SettingsDialog extends StatefulWidget {
  final Map<String, dynamic> shop;
  final String ranges;
  final Set<int> closed;
  final String currency;
  const _SettingsDialog({required this.shop, required this.ranges, required this.closed, required this.currency});

  @override
  State<_SettingsDialog> createState() => _SettingsDialogState();
}

/// Heure au format 24 h : 08:00 ou 23:59 passent, 8:00 ou 24:00 non
final _hhmm = RegExp(r'^([01]\d|2[0-3]):[0-5]\d$');

class _SettingsDialogState extends State<_SettingsDialog> {
  late final _prep = TextEditingController(text: '${widget.shop['prepMinutes']}');
  late final _min = TextEditingController(text: '${widget.shop['minOrder']}');
  late final _ranges = TextEditingController(text: widget.ranges);
  late final _desc = TextEditingController(text: (widget.shop['description'] as String?) ?? '');
  late final _landmark = TextEditingController(text: (widget.shop['landmark'] as String?) ?? '');
  late final Set<int> _closed = {...widget.closed};
  String? _error;

  @override
  void dispose() {
    for (final c in [_prep, _min, _ranges, _desc, _landmark]) {
      c.dispose();
    }
    super.dispose();
  }

  void _save() {
    final ranges = <List<String>>[];
    for (final r in _ranges.text.split(',').map((x) => x.trim()).where((x) => x.isNotEmpty)) {
      final parts = r.split('-').map((x) => x.trim()).toList();
      if (parts.length != 2 || !parts.every(_hhmm.hasMatch)) return setState(() => _error = 'Plage « $r » : écrivez 08:00-14:00');
      ranges.add(parts);
    }
    if (ranges.isEmpty && _closed.isNotEmpty) return setState(() => _error = 'Indiquez vos horaires pour fermer certains jours');
    final hours = ranges.isEmpty ? <String, dynamic>{} : {for (var d = 0; d < 7; d++) '$d': _closed.contains(d) ? <List<String>>[] : ranges};
    Navigator.pop(context, {
      'prepMinutes': int.tryParse(_prep.text) ?? widget.shop['prepMinutes'],
      'minOrder': int.tryParse(_min.text.replaceAll(' ', '')) ?? 0,
      'openingHours': hours,
      'description': _desc.text.trim(),
      'landmark': _landmark.text.trim(),
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Réglages'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(controller: _prep, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Préparation habituelle (minutes)')),
            TextField(controller: _min, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Commande minimum (${widget.currency})')),
            TextField(controller: _ranges, decoration: const InputDecoration(labelText: 'Horaires chaque jour', hintText: '08:00-14:00, 18:00-23:30 (vide = toujours ouvert)')),
            const SizedBox(height: 8),
            const Text('Jours de fermeture'),
            Wrap(spacing: 4, children: [
              for (var d = 0; d < 7; d++)
                FilterChip(label: Text(_days[d]), selected: _closed.contains(d), onSelected: (v) => setState(() => v ? _closed.add(d) : _closed.remove(d))),
            ]),
            TextField(controller: _desc, decoration: const InputDecoration(labelText: 'Description')),
            TextField(controller: _landmark, decoration: const InputDecoration(labelText: 'Repère pour le livreur')),
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: Colors.red.shade700))),
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Annuler')), FilledButton(onPressed: _save, child: const Text('Enregistrer'))],
      );
}
