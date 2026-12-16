import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:taago_core/taago_core.dart';

import 'ride_screen.dart';

/// Étapes d'une commande telles que le client les lit
const Map<String, String> kStageLabel = {
  'waiting': 'En attente du commerce',
  'preparing': 'En préparation',
  'delayed': 'Livraison retardée : recherche d’un livreur',
  'delivering': 'En livraison',
  'delivered': 'Livrée',
  'cancelled': 'Annulée',
};

const Map<String, IconData> _stageIcon = {
  'waiting': Icons.hourglass_top,
  'preparing': Icons.soup_kitchen,
  'delayed': Icons.hourglass_bottom,
  'delivering': Icons.delivery_dining,
  'delivered': Icons.check_circle,
  'cancelled': Icons.cancel,
};

String _errorText(Object e) => e is ApiException ? e.message : 'Connexion impossible. Vérifiez Internet puis réessayez.';

List<Map<String, dynamic>> _maps(dynamic list) => (list as List<dynamic>).map((e) => Map<String, dynamic>.from(e as Map)).toList();

/// Photo légère (réduite à l'affichage pour économiser les données), icône si absente ou cassée
Widget shopImage(String? url, {double size = 64, IconData fallback = Icons.storefront}) {
  final box = SizedBox(width: size, height: size, child: Icon(fallback, size: size * .5, color: Palette.muted));
  if (url == null || !url.startsWith('https://')) return box;
  return ClipRRect(
    borderRadius: BorderRadius.circular(12),
    child: Image.network(url, width: size, height: size, fit: BoxFit.cover, cacheWidth: (size * 2).round(), errorBuilder: (_, __, ___) => box),
  );
}

// ================================================================== vitrine
/// Restaurants (repas livrés) ou boutiques du quartier, les plus proches et ouverts d'abord.
class VitrineScreen extends StatefulWidget {
  final TenantConfig config;
  /// 'restaurant' ou 'boutique'
  final String kind;
  const VitrineScreen({super.key, required this.config, required this.kind});

  @override
  State<VitrineScreen> createState() => _VitrineScreenState();
}

class _VitrineScreenState extends State<VitrineScreen> {
  List<Map<String, dynamic>>? _shops;
  String? _error;
  String _q = '';
  String? _category;
  double? _lat, _lng;
  Timer? _debounce;
  /// Numéro de la dernière demande : une réponse plus ancienne, arrivée en retard, est ignorée
  int _seq = 0;

  bool get _food => widget.kind == 'restaurant';

  @override
  void initState() {
    super.initState();
    _init();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  /// Liste affichée tout de suite, puis triée par distance dès que la position arrive (GPS lent sur entrée de gamme)
  Future<void> _init() async {
    await _load();
    final pos = await currentPosition();
    if (pos == null || !mounted) return;
    _lat = pos.latitude;
    _lng = pos.longitude;
    await _load();
  }

  Future<void> _load() async {
    final params = <String, String>{
      'kind': widget.kind,
      if (_lat != null) 'lat': '$_lat',
      if (_lng != null) 'lng': '$_lng',
      if (_q.trim().isNotEmpty) 'q': _q.trim(),
    };
    final seq = ++_seq;
    try {
      final r = await Api.I.get('/shops?${Uri(queryParameters: params).query}');
      if (mounted && seq == _seq) setState(() { _shops = _maps(r); _error = null; });
    } catch (e) {
      if (mounted && seq == _seq) setState(() => _error = _errorText(e));
    }
  }

  void _search(String v) {
    _q = v;
    _category = null;
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), _load);
  }

  @override
  Widget build(BuildContext context) {
    final shops = _shops;
    final categories = <String>{for (final s in shops ?? const <Map<String, dynamic>>[]) s['category'] as String}.toList()..sort();
    final shown = (shops ?? const <Map<String, dynamic>>[]).where((s) => _category == null || s['category'] == _category).toList();
    return Scaffold(
      appBar: AppBar(title: Text(_food ? 'Repas livrés' : 'Boutiques du quartier'), actions: [
        TextButton.icon(
          onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => MyShopOrdersScreen(config: widget.config))),
          icon: const Icon(Icons.receipt_long),
          label: const Text('Mes commandes'),
        ),
      ]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(12), children: [
          TextField(
            onChanged: _search,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: _food ? 'Un plat, un restaurant (ex. brochettes)' : 'Un article, une boutique'),
          ),
          if (categories.length > 1 || _category != null)
            SizedBox(
              height: 52,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                Padding(padding: const EdgeInsets.only(right: 6, top: 8), child: ChoiceChip(label: const Text('Tout'), selected: _category == null, onSelected: (_) => setState(() => _category = null))),
                for (final c in categories)
                  Padding(padding: const EdgeInsets.only(right: 6, top: 8), child: ChoiceChip(label: Text(c), selected: _category == c, onSelected: (_) => setState(() => _category = c))),
              ]),
            ),
          const SizedBox(height: 8),
          if (_error != null) ...[
            Padding(padding: const EdgeInsets.all(16), child: Text(_error!, textAlign: TextAlign.center)),
            Center(child: OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh), label: const Text('Réessayer'))),
          ] else if (shops == null)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (shown.isEmpty)
            Padding(
              padding: const EdgeInsets.all(24),
              child: Text(_food ? 'Aucun restaurant ne livre encore près de vous. Revenez bientôt !' : 'Aucune boutique près de vous pour le moment.', textAlign: TextAlign.center),
            )
          else
            for (final s in shown) ShopCard(shop: s, food: _food, onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ShopScreen(config: widget.config, shopId: s['id'] as String, name: s['name'] as String)))),
        ]),
      ),
    );
  }
}

/// Carte d'un commerce dans la vitrine : photo, spécialité, distance, ouvert ou fermé
class ShopCard extends StatelessWidget {
  final Map<String, dynamic> shop;
  final bool food;
  final VoidCallback onTap;
  const ShopCard({super.key, required this.shop, required this.food, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final open = shop['openNow'] == true;
    final km = shop['distanceKm'];
    final facts = [
      shop['category'] as String,
      if (km != null) '$km km',
      if (food) '${shop['prepMinutes']} min de préparation',
    ].join(' · ');
    return Card(
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            Opacity(opacity: open ? 1 : .5, child: shopImage(shop['imageUrl'] as String?, fallback: food ? Icons.restaurant : Icons.storefront)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(shop['name'] as String, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                Text(facts, style: const TextStyle(color: Palette.muted, fontSize: 13)),
                const SizedBox(height: 4),
                open
                    ? const Text('● Ouvert', style: TextStyle(color: Colors.green, fontWeight: FontWeight.w700))
                    : Text('Fermé${shop['opensAt'] != null ? ' · ouvre ${shop['opensAt']}' : ''}', style: const TextStyle(color: Palette.muted, fontWeight: FontWeight.w700)),
              ]),
            ),
            const Icon(Icons.chevron_right),
          ]),
        ),
      ),
    );
  }
}

// ================================================================== panier
/// Une ligne du panier : article, quantité, choix par groupe d'options
class CartLine {
  final Map<String, dynamic> product;
  int quantity;
  final Map<String, Set<String>> choices;
  CartLine(this.product, this.quantity, this.choices);

  List<Map<String, dynamic>> get _groups => _maps(product['options'] ?? const []);

  int get unitPrice {
    var total = product['price'] as int;
    for (final g in _groups) {
      for (final c in _maps(g['choices'])) {
        if (choices[g['id']]?.contains(c['id']) ?? false) total += c['price'] as int;
      }
    }
    return total;
  }

  String get optionsLabel => [
        for (final g in _groups)
          for (final c in _maps(g['choices']))
            if (choices[g['id']]?.contains(c['id']) ?? false) c['name'] as String,
      ].join(', ');

  Map<String, dynamic> toJson() => {
        'productId': product['id'],
        'quantity': quantity,
        'options': [
          for (final e in choices.entries)
            if (e.value.isNotEmpty) {'groupId': e.key, 'choiceIds': e.value.toList()},
        ],
      };
}

// ================================================================== menu d'un commerce
class ShopScreen extends StatefulWidget {
  final TenantConfig config;
  final String shopId;
  final String name;
  const ShopScreen({super.key, required this.config, required this.shopId, required this.name});

  @override
  State<ShopScreen> createState() => _ShopScreenState();
}

class _ShopScreenState extends State<ShopScreen> {
  Map<String, dynamic>? _shop;
  String? _error;
  final List<CartLine> _cart = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = Map<String, dynamic>.from(await Api.I.get('/shops/${widget.shopId}'));
      if (mounted) setState(() { _shop = r; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = _errorText(e));
    }
  }

  int get _total => _cart.fold(0, (s, l) => s + l.unitPrice * l.quantity);
  int get _count => _cart.fold(0, (s, l) => s + l.quantity);

  Future<void> _add(Map<String, dynamic> p) async {
    final groups = _maps(p['options'] ?? const []);
    if (groups.isEmpty) {
      setState(() {
        final same = _cart.where((l) => l.product['id'] == p['id'] && l.choices.isEmpty);
        if (same.isNotEmpty) {
          same.first.quantity++;
        } else {
          _cart.add(CartLine(p, 1, {}));
        }
      });
      toast(context, '${p['name']} ajouté');
      return;
    }
    final line = await showModalBottomSheet<CartLine>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => OptionsSheet(product: p, currency: widget.config.currency),
    );
    if (line != null && mounted) setState(() => _cart.add(line));
  }

  @override
  Widget build(BuildContext context) {
    final s = _shop;
    final c = widget.config;
    return Scaffold(
      appBar: AppBar(title: Text(widget.name)),
      bottomNavigationBar: _cart.isEmpty
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
                  icon: const Icon(Icons.shopping_bag),
                  label: Text('Voir le panier ($_count) · ${formatMoney(_total, c.currency)}'),
                  onPressed: s == null
                      ? null
                      : () async {
                          final done = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => CheckoutScreen(config: c, shop: s, cart: _cart)));
                          if (!mounted) return;
                          setState(() {});
                          if (done == true) {
                            setState(_cart.clear);
                            Navigator.push(context, MaterialPageRoute(builder: (_) => MyShopOrdersScreen(config: c)));
                          }
                        },
                ),
              ),
            ),
      body: _error != null
          ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
              Padding(padding: const EdgeInsets.all(16), child: Text(_error!, textAlign: TextAlign.center)),
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh), label: const Text('Réessayer')),
            ]))
          : s == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(12), children: [
                    if (s['description'] != null) Text(s['description'] as String),
                    if (s['address'] != null) Text('📍 ${s['address']}', style: const TextStyle(color: Palette.muted)),
                    if (s['openNow'] != true)
                      Card(
                        color: Colors.orange.shade50,
                        child: ListTile(
                          leading: const Icon(Icons.schedule),
                          title: const Text('Fermé pour le moment'),
                          subtitle: Text(s['opensAt'] != null ? 'Réouverture ${s['opensAt']}. Vous pouvez regarder le menu.' : 'Vous pouvez regarder le menu.'),
                        ),
                      ),
                    if ((s['minOrder'] as int? ?? 0) > 0) Text('Commande minimum : ${formatMoney(s['minOrder'] as int, c.currency)}', style: const TextStyle(color: Palette.muted)),
                    for (final section in _maps(s['sections'])) ...[
                      Padding(padding: const EdgeInsets.fromLTRB(4, 16, 4, 6), child: Text(section['name'] as String, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18))),
                      for (final p in _maps(section['products']))
                        Card(
                          child: ListTile(
                            minVerticalPadding: 12,
                            leading: shopImage(p['imageUrl'] as String?, size: 56, fallback: s['kind'] == 'restaurant' ? Icons.fastfood : Icons.shopping_basket),
                            title: Text(p['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                            subtitle: Text(
                              [formatMoney(p['price'] as int, c.currency), if (p['description'] != null) p['description'] as String].join('\n'),
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                            ),
                            trailing: IconButton.filledTonal(
                              tooltip: 'Ajouter ${p['name']}',
                              icon: const Icon(Icons.add),
                              onPressed: s['openNow'] == true ? () => _add(p) : null,
                            ),
                            onTap: s['openNow'] == true ? () => _add(p) : null,
                          ),
                        ),
                    ],
                  ]),
                ),
    );
  }
}

/// Choix des options d'un plat (taille, suppléments) et de la quantité
class OptionsSheet extends StatefulWidget {
  final Map<String, dynamic> product;
  final String currency;
  const OptionsSheet({super.key, required this.product, required this.currency});

  @override
  State<OptionsSheet> createState() => OptionsSheetState();
}

class OptionsSheetState extends State<OptionsSheet> {
  final Map<String, Set<String>> _choices = {};
  int _qty = 1;

  List<Map<String, dynamic>> get _groups => _maps(widget.product['options'] ?? const []);

  @override
  void initState() {
    super.initState();
    // choix unique obligatoire : le premier (souvent gratuit) est déjà coché
    for (final g in _groups) {
      final choices = _maps(g['choices']);
      if (g['required'] == true && g['multiple'] != true && choices.isNotEmpty) _choices[g['id'] as String] = {choices.first['id'] as String};
    }
  }

  bool get _complete => _groups.every((g) => g['required'] != true || (_choices[g['id']]?.isNotEmpty ?? false));

  @override
  Widget build(BuildContext context) {
    final line = CartLine(widget.product, _qty, _choices);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            Text(widget.product['name'] as String, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 20)),
            for (final g in _groups) ...[
              const SizedBox(height: 12),
              Text('${g['name']}${g['required'] == true ? ' (obligatoire)' : ''}${g['multiple'] == true ? ' · plusieurs choix' : ''}', style: const TextStyle(fontWeight: FontWeight.w800)),
              for (final ch in _maps(g['choices']))
                g['multiple'] == true
                    ? CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        // case à gauche, supplément à droite : même disposition que les choix uniques
                        controlAffinity: ListTileControlAffinity.leading,
                        value: _choices[g['id']]?.contains(ch['id']) ?? false,
                        title: Text(ch['name'] as String),
                        secondary: (ch['price'] as int) > 0 ? Text('+ ${formatMoney(ch['price'] as int, widget.currency)}') : null,
                        onChanged: (v) => setState(() {
                          final set = _choices.putIfAbsent(g['id'] as String, () => <String>{});
                          if (v == true) {
                            set.add(ch['id'] as String);
                          } else {
                            set.remove(ch['id']);
                          }
                        }),
                      )
                    : ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: Icon(_choices[g['id']]?.contains(ch['id']) ?? false ? Icons.radio_button_checked : Icons.radio_button_unchecked),
                        title: Text(ch['name'] as String),
                        trailing: (ch['price'] as int) > 0 ? Text('+ ${formatMoney(ch['price'] as int, widget.currency)}') : null,
                        selected: _choices[g['id']]?.contains(ch['id']) ?? false,
                        // choix unique facultatif : un second appui le décoche
                        onTap: () => setState(() {
                          final picked = _choices[g['id']]?.contains(ch['id']) ?? false;
                          _choices[g['id'] as String] = picked && g['required'] != true ? <String>{} : {ch['id'] as String};
                        }),
                      ),
            ],
            const SizedBox(height: 12),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              IconButton.outlined(tooltip: 'Un de moins', onPressed: _qty > 1 ? () => setState(() => _qty--) : null, icon: const Icon(Icons.remove)),
              Padding(padding: const EdgeInsets.symmetric(horizontal: 20), child: Text('$_qty', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900))),
              IconButton.outlined(tooltip: 'Un de plus', onPressed: _qty < 20 ? () => setState(() => _qty++) : null, icon: const Icon(Icons.add)),
            ]),
            const SizedBox(height: 12),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
              onPressed: _complete ? () => Navigator.pop(context, CartLine(widget.product, _qty, {for (final e in _choices.entries) e.key: {...e.value}})) : null,
              child: Text(_complete ? 'Ajouter · ${formatMoney(line.unitPrice * _qty, widget.currency)}' : 'Choisissez les options obligatoires'),
            ),
          ]),
        ),
      ),
    );
  }
}

// ================================================================== validation de la commande
class CheckoutScreen extends StatefulWidget {
  final TenantConfig config;
  final Map<String, dynamic> shop;
  final List<CartLine> cart;
  const CheckoutScreen({super.key, required this.config, required this.shop, required this.cart});

  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  final _address = TextEditingController();
  final _landmark = TextEditingController();
  final _note = TextEditingController();
  double? _lat, _lng;
  bool _locating = true;
  Map<String, dynamic>? _quote;
  String? _error;
  String? _method;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final methods = widget.config.paymentMethods;
    _method = methods.isEmpty ? null : methods.first.method;
    _locate();
  }

  @override
  void dispose() {
    _address.dispose();
    _landmark.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _locate() async {
    setState(() => _locating = true);
    final pos = await currentPosition();
    if (!mounted) return;
    setState(() {
      _locating = false;
      _lat = pos?.latitude;
      _lng = pos?.longitude;
    });
    if (pos != null) await _refreshQuote();
  }

  Map<String, dynamic> get _body => {
        'shopId': widget.shop['id'],
        'items': [for (final l in widget.cart) l.toJson()],
        'dropoffLat': _lat,
        'dropoffLng': _lng,
      };

  Future<void> _refreshQuote() async {
    try {
      final q = Map<String, dynamic>.from(await Api.I.post('/shop-orders/quote', _body));
      if (mounted) setState(() { _quote = q; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = _errorText(e));
    }
  }

  Future<void> _order() async {
    setState(() => _busy = true);
    try {
      await Api.I.post('/shop-orders', {
        ..._body,
        if (_address.text.trim().isNotEmpty) 'dropoffAddress': _address.text.trim(),
        if (_landmark.text.trim().isNotEmpty) 'dropoffLandmark': _landmark.text.trim(),
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        if (_method != null) 'paymentMethod': _method,
      });
      if (!mounted) return;
      toast(context, 'Commande envoyée ✔ Le commerce vous répond en quelques minutes.');
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) toast(context, _errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.config;
    final q = _quote;
    final methods = c.paymentMethods;
    return Scaffold(
      appBar: AppBar(title: const Text('Mon panier')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(widget.shop['name'] as String, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
        for (final l in widget.cart)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${l.quantity} × ${l.product['name']}'),
            subtitle: l.optionsLabel.isEmpty ? null : Text(l.optionsLabel),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(formatMoney(l.unitPrice * l.quantity, c.currency)),
              IconButton(
                tooltip: 'Retirer',
                icon: const Icon(Icons.delete_outline),
                onPressed: () {
                  setState(() => widget.cart.remove(l));
                  if (widget.cart.isEmpty) {
                    Navigator.pop(context, false);
                  } else if (_lat != null) {
                    _refreshQuote();
                  }
                },
              ),
            ]),
          ),
        const Divider(),
        const Text('Livraison', style: TextStyle(fontWeight: FontWeight.w800)),
        if (_locating) const Padding(padding: EdgeInsets.all(8), child: Text('Recherche de votre position…')),
        if (!_locating && _lat == null)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.location_off),
            title: const Text('Position indisponible'),
            subtitle: const Text('Activez la localisation : le livreur vient à l’endroit où vous êtes.'),
            trailing: OutlinedButton(onPressed: _locate, child: const Text('Réessayer')),
          ),
        if (_lat != null) const Text('📍 Livré à votre position actuelle', style: TextStyle(color: Palette.muted)),
        TextField(controller: _address, decoration: const InputDecoration(labelText: 'Quartier (montré au commerce)')),
        TextField(controller: _landmark, decoration: const InputDecoration(labelText: 'Repère pour le livreur (ex. portail vert)')),
        TextField(controller: _note, decoration: const InputDecoration(labelText: 'Consigne pour la cuisine (ex. sans piment)')),
        if (methods.isNotEmpty)
          DropdownButtonFormField<String>(
            value: methods.any((m) => m.method == _method) ? _method : methods.first.method,
            decoration: const InputDecoration(labelText: 'Paiement de la course'),
            items: [for (final m in methods) DropdownMenuItem(value: m.method, child: Text(m.label))],
            onChanged: (v) => setState(() => _method = v),
          ),
        const SizedBox(height: 16),
        if (_error != null)
          Row(children: [
            Expanded(child: Text(_error!, style: TextStyle(color: Colors.red.shade700))),
            if (_lat != null) TextButton(onPressed: _refreshQuote, child: const Text('Réessayer')),
          ]),
        if (q != null) ...[
          _row('Articles', formatMoney(q['goodsAmount'] as int, c.currency)),
          _row('Course (estimation, recalculée au départ du livreur)', formatMoney(q['deliveryEstimate'] as int, c.currency)),
          _row('Total', formatMoney(q['total'] as int, c.currency), bold: true),
          const SizedBox(height: 6),
          const Text('Vous payez les articles au livreur à la remise (espèces ou mobile money selon votre ville), et la course avec le moyen choisi. Rien n’est payé si le commerce refuse.',
              style: TextStyle(fontSize: 13, color: Palette.muted)),
          if (q['belowMinimum'] == true) Text('Commande minimum : ${formatMoney(q['minOrder'] as int, c.currency)}', style: TextStyle(color: Colors.red.shade700)),
        ],
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
          onPressed: _busy || q == null || _lat == null || q['belowMinimum'] == true || q['openNow'] != true ? null : _order,
          child: Text(q != null && q['openNow'] != true ? 'Commerce fermé' : 'Commander'),
        ),
      ]),
    );
  }

  Widget _row(String label, String value, {bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(children: [
          Expanded(child: Text(label, style: TextStyle(fontWeight: bold ? FontWeight.w900 : FontWeight.w500))),
          Text(value, style: TextStyle(fontWeight: bold ? FontWeight.w900 : FontWeight.w600)),
        ]),
      );
}

// ================================================================== mes commandes
class MyShopOrdersScreen extends StatefulWidget {
  final TenantConfig config;
  const MyShopOrdersScreen({super.key, required this.config});

  @override
  State<MyShopOrdersScreen> createState() => _MyShopOrdersScreenState();
}

class _MyShopOrdersScreenState extends State<MyShopOrdersScreen> {
  List<Map<String, dynamic>>? _orders;
  String? _error;
  StreamSubscription<(String, Map<String, dynamic>)>? _sub;

  @override
  void initState() {
    super.initState();
    _load();
    // le commerce accepte, refuse, la course part : la liste suit sans tirer pour actualiser
    _sub = Realtime.I.events.listen((e) {
      if (e.$1 == 'shop:order' || e.$1 == 'ride:update') _load();
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.I.get('/me/shop-orders');
      if (mounted) setState(() { _orders = _maps(r); _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = _errorText(e));
    }
  }

  Future<void> _cancel(Map<String, dynamic> o) async {
    final r = await attempt(context, () => Api.I.post('/me/shop-orders/${o['id']}/cancel'), success: 'Commande annulée');
    if (r != null) _load();
  }

  Future<void> _track(Map<String, dynamic> o) async {
    final r = await attempt(context, () => Api.I.get('/rides/${o['rideId']}'));
    if (r != null && mounted) {
      Navigator.push(context, MaterialPageRoute(builder: (_) => RideScreen(config: widget.config, initial: RideView(Map<String, dynamic>.from(r as Map)))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.config;
    final hm = DateFormat('HH:mm');
    final orders = _orders;
    return Scaffold(
      appBar: AppBar(title: const Text('Mes commandes')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(12), children: [
          if (_error != null) Padding(padding: const EdgeInsets.all(16), child: Text(_error!, textAlign: TextAlign.center)),
          if (orders == null && _error == null) const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
          if (orders != null && orders.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Text('Aucune commande pour le moment.', textAlign: TextAlign.center)),
          for (final o in orders ?? const <Map<String, dynamic>>[])
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Icon(_stageIcon[o['stage']] ?? Icons.receipt, size: 28),
                    const SizedBox(width: 10),
                    Expanded(child: Text('${o['shopName']} · #${o['number']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                  ]),
                  const SizedBox(height: 4),
                  Text(kStageLabel[o['stage']] ?? '${o['stage']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                  if (o['stage'] == 'preparing' && o['readyAt'] != null) Text('Prêt vers ${hm.format(DateTime.parse(o['readyAt'] as String).toLocal())}'),
                  if (o['reason'] != null && o['stage'] == 'cancelled') Text('${o['reason']}', style: const TextStyle(color: Palette.muted)),
                  const SizedBox(height: 4),
                  for (final i in _maps(o['items']))
                    Text('${i['quantity']} × ${i['name']}${(i['options'] as List).isEmpty ? '' : ' (${(i['options'] as List).join(', ')})'}', style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 4),
                  Text('Articles ${formatMoney(o['goodsAmount'] as int, c.currency)} · course ${formatMoney((o['fare'] ?? o['deliveryEstimate']) as int, c.currency)}', style: const TextStyle(color: Palette.muted)),
                  if (o['status'] == 'placed' || o['status'] == 'dispatch_failed' || (o['rideId'] != null && o['stage'] == 'delivering'))
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Wrap(spacing: 8, children: [
                        if (o['status'] == 'placed' || o['status'] == 'dispatch_failed') OutlinedButton(onPressed: () => _cancel(o), child: const Text('Annuler')),
                        if (o['rideId'] != null && o['stage'] == 'delivering') FilledButton.icon(onPressed: () => _track(o), icon: const Icon(Icons.map), label: const Text('Suivre la livraison')),
                      ]),
                    ),
                ]),
              ),
            ),
        ]),
      ),
    );
  }
}
