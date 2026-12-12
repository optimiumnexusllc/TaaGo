import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';
import 'package:taago_core/taago_core.dart';

import 'ride_screen.dart';

/// Services de proximité : vendre sur WhatsApp, gaz et eau, cars et places, colis par car,
/// fret, transport scolaire, convois, point relais, récompenses.
class ServicesScreen extends StatelessWidget {
  final TenantConfig config;
  const ServicesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final f = config.features;
    final tiles = <(bool, IconData, String, String, Widget Function())>[
      (f.saleLinks, Icons.storefront, 'Vendre sur WhatsApp', 'Un lien à partager, vos clients paient à la livraison', () => SaleLinksScreen(config: config)),
      (f.catalog, Icons.local_fire_department, 'Gaz et eau livrés', 'Bonbonnes, packs d’eau, depuis le dépôt le plus proche', () => CatalogScreen(config: config)),
      (f.lines, Icons.directions_bus, 'Cars et places', 'Réservez votre siège : cars, sotrama, taxi collectif', () => LinesScreen(config: config)),
      (f.lines, Icons.inventory, 'Colis par car', 'Envoyez un colis dans une autre ville, retrait en gare', () => BusParcelsScreen(config: config)),
      (f.freightExchange, Icons.local_shipping, 'Fret longue distance', 'Publiez une charge, les transporteurs font leur offre', () => FreightScreen(config: config)),
      (f.school, Icons.school, 'Transport scolaire', 'Vos enfants accompagnés, chaque montée notifiée', () => SchoolScreen(config: config)),
      (f.seasonal, Icons.celebration, 'Convoi', 'Mariage, baptême, délégation : plusieurs véhicules ensemble', () => ConvoyScreen(config: config)),
      (f.relayPoints, Icons.store_mall_directory, 'Mon point relais', 'Pour les commerçants qui reçoivent des colis', () => RelayScreen(config: config)),
      (f.rewards, Icons.card_giftcard, 'Mes récompenses', 'Vos points en crédit téléphonique ou internet', () => RewardsScreen(config: config)),
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('Services')),
      body: ListView(padding: const EdgeInsets.all(12), children: [
        for (final t in tiles.where((t) => t.$1))
          Card(
            child: ListTile(
              leading: Icon(t.$2, size: 32),
              title: Text(t.$3, style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(t.$4),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => t.$5())),
            ),
          ),
        if (f.ussd)
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text('Sans Internet ? Vos proches peuvent commander par SMS (« MOTO départ > arrivée ») ou par le code USSD de ${config.name}.',
                textAlign: TextAlign.center, style: const TextStyle(fontSize: 13)),
          ),
      ]),
    );
  }
}

Widget _card(List<Widget> children, {VoidCallback? onTap}) => Card(
      child: InkWell(
        onTap: onTap,
        child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children)),
      ),
    );

Text _title(String s) => Text(s, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16));

// ------------------------------------------------------------------ vendre sur WhatsApp
class SaleLinksScreen extends StatelessWidget {
  final TenantConfig config;
  const SaleLinksScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Vendre sur WhatsApp'), actions: [
        TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => SaleOrdersScreen(config: config))), child: const Text('Commandes')),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add_link),
        label: const Text('Nouveau lien'),
        onPressed: () async {
          final v = await askForm(context, 'Article à vendre', const [
            Ask('title', 'Nom de l’article'),
            Ask('price', 'Prix', type: TextInputType.number),
            Ask('stock', 'Stock (facultatif)', type: TextInputType.number),
            Ask('deliveryFee', 'Livraison payée par le client', type: TextInputType.number, initial: '1000'),
          ], intro: 'Le colis part de votre position actuelle. Le livreur encaisse le prix auprès du client.');
          if (v == null || !context.mounted) return;
          final pos = await currentPosition();
          if (pos == null) {
            if (context.mounted) toast(context, 'Activez la localisation pour indiquer votre boutique');
            return;
          }
          if (!context.mounted) return;
          await attempt(context, () => Api.I.post('/me/sale-links', {
                'title': v['title'],
                'price': int.tryParse(v['price']!) ?? 0,
                if ((v['stock'] ?? '').isNotEmpty) 'stock': int.tryParse(v['stock']!),
                'deliveryFee': int.tryParse(v['deliveryFee'] ?? '') ?? 0,
                'pickupLat': pos.latitude,
                'pickupLng': pos.longitude,
              }), success: 'Lien créé ✔');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/me/sale-links',
        empty: 'Créez votre premier lien et partagez-le sur WhatsApp ou Facebook.',
        item: (ctx, l, reload) => _card([
          _title(l['title'] as String),
          Text('${formatMoney(l['price'] as int, config.currency)} · ${l['ordersCount']} commande(s)${l['stock'] != null ? ' · stock ${l['stock']}' : ''}'),
          Row(children: [
            FilledButton.icon(onPressed: () => SharePlus.instance.share(ShareParams(text: l['whatsappText'] as String)), icon: const Icon(Icons.share), label: const Text('Partager')),
            const SizedBox(width: 8),
            TextButton(
              onPressed: () async {
                await attempt(ctx, () => Api.I.patch('/me/sale-links/${l['id']}', {'active': !(l['active'] as bool)}));
                reload();
              },
              child: Text(l['active'] == true ? 'Désactiver' : 'Réactiver'),
            ),
          ]),
        ]),
      ),
    );
  }
}

class SaleOrdersScreen extends StatelessWidget {
  final TenantConfig config;
  const SaleOrdersScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Commandes reçues')),
        body: ApiList(
          path: '/me/sale-orders',
          empty: 'Aucune commande pour l’instant.',
          header: (ctx, data, reload) => FutureBuilder<dynamic>(
            future: Api.I.get('/me/merchant/advance'),
            builder: (c, s) {
              if (!s.hasData) return const SizedBox.shrink();
              final a = Map<String, dynamic>.from(s.data as Map);
              if (a['eligible'] != true) return const SizedBox.shrink();
              return Card(
                child: ListTile(
                  leading: const Icon(Icons.bolt),
                  title: Text('Avance disponible : ${formatMoney(a['max'] as int, config.currency)}'),
                  subtitle: Text('Sur vos colis en route. Frais ${(a['feeBps'] as int) / 100} %, remboursée automatiquement à l’encaissement.'),
                  trailing: FilledButton(
                    onPressed: () async {
                      await attempt(c, () => Api.I.post('/me/merchant/advance', {}), success: 'Avance créditée sur votre solde ✔');
                      reload();
                    },
                    child: const Text('Recevoir'),
                  ),
                ),
              );
            },
          ),
          item: (ctx, o, reload) => _card([
            _title('${o['buyerName']} · ${o['quantity']} article(s)'),
            Text('${o['buyerPhone']} · à encaisser ${formatMoney(o['codAmount'] as int, config.currency)}'),
            if (o['landmark'] != null) Text('Repère : ${o['landmark']}'),
            Text('${statusLabel(o['status'] as String)} · ${shortDate(o['createdAt'] as String?)}'),
            if (o['status'] == 'pending')
              Row(children: [
                FilledButton(
                  onPressed: () async {
                    await attempt(ctx, () => Api.I.post('/me/sale-orders/${o['id']}/dispatch'), success: 'Un livreur arrive chercher le colis');
                    reload();
                  },
                  child: const Text('Envoyer un livreur'),
                ),
                TextButton(
                  onPressed: () async {
                    await attempt(ctx, () => Api.I.post('/me/sale-orders/${o['id']}/cancel'));
                    reload();
                  },
                  child: const Text('Annuler'),
                ),
              ]),
          ]),
        ),
      );
}

// ------------------------------------------------------------------ gaz et eau
class CatalogScreen extends StatelessWidget {
  final TenantConfig config;
  const CatalogScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Gaz et eau livrés')),
        body: ApiList(
          path: '/catalog',
          empty: 'Le catalogue arrive bientôt dans votre ville.',
          item: (ctx, i, reload) => _card([
            _title(i['name'] as String),
            Text('${formatMoney(i['unitPrice'] as int, config.currency)} · ${i['vendorName'] ?? ''}'),
            if (i['requiresEmptyReturn'] == true) const Text('♻️ Préparez votre bouteille vide : le livreur la récupère.'),
          ], onTap: () async {
            final v = await askForm(ctx, i['name'] as String, const [
              Ask('quantity', 'Quantité', type: TextInputType.number, initial: '1'),
              Ask('landmark', 'Repère pour le livreur'),
            ], intro: 'Livré à votre position actuelle. Vous payez l’article et la course au livreur.');
            if (v == null || !ctx.mounted) return;
            final pos = await currentPosition();
            if (pos == null || !ctx.mounted) return;
            final r = await attempt(ctx, () => Api.I.post('/catalog/orders', {
                  'itemId': i['id'],
                  'quantity': int.tryParse(v['quantity']!) ?? 1,
                  'dropoffLat': pos.latitude,
                  'dropoffLng': pos.longitude,
                  if ((v['landmark'] ?? '').isNotEmpty) 'dropoffLandmark': v['landmark'],
                }));
            if (r != null && ctx.mounted) {
              Navigator.push(ctx, MaterialPageRoute(builder: (_) => RideScreen(config: config, initial: RideView(Map<String, dynamic>.from(r['ride'] as Map)))));
            }
          }),
        ),
      );
}

// ------------------------------------------------------------------ cars et places
class LinesScreen extends StatelessWidget {
  final TenantConfig config;
  const LinesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Cars et places'), actions: [
          TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => TicketsScreen(config: config))), child: const Text('Mes billets')),
        ]),
        body: ApiList(
          path: '/lines',
          item: (ctx, l, reload) => _card([
            _title(l['name'] as String),
            Text('${l['kind'] == 'urban' ? 'Ville' : 'Interurbain'} · ${formatMoney(l['seatPrice'] as int, config.currency)} la place${(l['operatorName'] as String? ?? '').isNotEmpty ? ' · ${l['operatorName']}' : ''}'),
          ], onTap: () => Navigator.push(ctx, MaterialPageRoute(builder: (_) => DeparturesScreen(config: config, line: l)))),
        ),
      );
}

class DeparturesScreen extends StatelessWidget {
  final TenantConfig config;
  final Map<String, dynamic> line;
  const DeparturesScreen({super.key, required this.config, required this.line});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(line['name'] as String)),
        body: ApiList(
          path: '/lines/${line['id']}/departures',
          empty: 'Aucun départ annoncé pour le moment. Revenez un peu plus tard.',
          item: (ctx, d, reload) => _card([
            _title('Départ ${shortDate(d['departsAt'] as String?)}'),
            Text('${d['seatsLeft']} place(s) libre(s)${d['vehiclePlate'] != null ? ' · ${d['vehiclePlate']}' : ''}'),
          ], onTap: () async {
            final methods = {for (final m in config.paymentMethods) m.method: m.label};
            final v = await askForm(ctx, 'Réserver', [
              const Ask('seats', 'Nombre de places', type: TextInputType.number, initial: '1'),
              Ask('method', 'Paiement', choices: methods),
            ]);
            if (v == null || !ctx.mounted) return;
            final r = await attempt(ctx, () => Api.I.post('/seats', {'departureId': d['id'], 'seats': int.tryParse(v['seats']!) ?? 1, 'paymentMethod': v['method']}));
            if (r == null || !ctx.mounted) return;
            final b = Map<String, dynamic>.from(r['booking'] as Map);
            if (r['payment'] != null) await openPayment(ctx, r['payment']);
            if (!ctx.mounted) return;
            await showDialog<void>(
              context: ctx,
              builder: (c) => AlertDialog(
                title: const Text('Votre billet'),
                content: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(b['ticketCode'] as String, style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w900, letterSpacing: 4)),
                  Text('Place(s) ${(b['seatNumbers'] as List).join(', ')} · ${formatMoney(b['amount'] as int, config.currency)}'),
                  const SizedBox(height: 8),
                  const Text('Montrez ce code au chauffeur à la montée. Il vous a aussi été envoyé par SMS.', textAlign: TextAlign.center),
                ]),
                actions: [FilledButton(onPressed: () => Navigator.pop(c), child: const Text('OK'))],
              ),
            );
            reload();
          }),
        ),
      );
}

class TicketsScreen extends StatelessWidget {
  final TenantConfig config;
  const TicketsScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mes billets')),
        body: ApiList(
          path: '/seats',
          empty: 'Aucun billet.',
          item: (ctx, b, reload) => _card([
            Text(b['ticketCode'] as String, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: 3)),
            Text('${(b['line'] as Map?)?['name'] ?? ''} · ${shortDate((b['departure'] as Map?)?['departsAt'] as String?)}'),
            Text('Place(s) ${(b['seatNumbers'] as List).join(', ')} · ${statusLabel(b['status'] as String)}${b['paymentStatus'] == 'paid' ? ' · payé' : ''}'),
            if (b['status'] == 'booked')
              TextButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/seats/${b['id']}/cancel'), success: 'Billet annulé');
                  reload();
                },
                child: const Text('Annuler'),
              ),
          ]),
        ),
      );
}

// ------------------------------------------------------------------ colis par car
class BusParcelsScreen extends StatelessWidget {
  final TenantConfig config;
  const BusParcelsScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Colis par car')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add),
        label: const Text('Envoyer'),
        onPressed: () async {
          final lines = await attempt(context, () => Api.I.get('/lines?kind=intercity'));
          if (lines == null || !context.mounted) return;
          final choices = {for (final l in lines as List) (l as Map)['id'] as String: l['name'] as String};
          if (choices.isEmpty) return toast(context, 'Aucune ligne disponible');
          final v = await askForm(context, 'Envoyer un colis', [
            Ask('lineId', 'Ligne', choices: choices),
            const Ask('recipientName', 'Nom du destinataire'),
            const Ask('recipientPhone', 'Téléphone du destinataire', type: TextInputType.phone),
            const Ask('description', 'Contenu'),
            const Ask('weightKg', 'Poids (kg)', type: TextInputType.number, initial: '1'),
          ], intro: 'Déposez le colis au guichet de la gare de départ. Le destinataire reçoit un code de retrait par SMS à l’arrivée.');
          if (v == null || !context.mounted) return;
          final r = await attempt(context, () => Api.I.post('/bus-parcels', {...v, 'weightKg': double.tryParse(v['weightKg']!.replaceAll(',', '.')) ?? 1}));
          if (r != null && context.mounted) toast(context, 'Colis enregistré : ${r['trackingCode']} · ${formatMoney(r['fee'] as int, config.currency)} à régler au dépôt');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/bus-parcels',
        empty: 'Aucun colis envoyé.',
        item: (ctx, p, reload) => _card([
          _title('${p['trackingCode']} · ${p['description']}'),
          Text('Pour ${p['recipientName']} · ${formatMoney(p['fee'] as int, config.currency)}'),
          Text(statusLabel(p['status'] as String)),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ fret longue distance
class FreightScreen extends StatelessWidget {
  final TenantConfig config;
  const FreightScreen({super.key, required this.config});

  static const trucks = {'semi': 'Semi-remorque', 'porteur': 'Camion porteur', 'plateau': 'Plateau', 'citerne': 'Citerne', 'frigo': 'Frigorifique', 'benne': 'Benne'};

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Fret longue distance')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add),
        label: const Text('Publier une charge'),
        onPressed: () async {
          final tomorrow = DateTime.now().add(const Duration(days: 1)).toIso8601String().substring(0, 10);
          final v = await askForm(context, 'Nouvelle charge', [
            const Ask('originCity', 'Ville de chargement'),
            const Ask('destCity', 'Ville de livraison'),
            const Ask('description', 'Marchandise'),
            const Ask('weightKg', 'Poids (kg)', type: TextInputType.number),
            const Ask('truckType', 'Camion', choices: trucks),
            Ask('pickupDate', 'Date de chargement (AAAA-MM-JJ)', initial: tomorrow),
            const Ask('budget', 'Budget (facultatif)', type: TextInputType.number),
          ]);
          if (v == null || !context.mounted) return;
          await attempt(context, () => Api.I.post('/freight/loads', {
                'originCity': v['originCity'],
                'destCity': v['destCity'],
                'description': v['description'],
                'weightKg': int.tryParse(v['weightKg']!) ?? 0,
                'truckType': v['truckType'],
                'pickupDate': v['pickupDate'],
                if ((v['budget'] ?? '').isNotEmpty) 'budget': int.tryParse(v['budget']!),
              }), success: 'Charge publiée : les transporteurs vont faire leurs offres');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/freight/loads/mine',
        empty: 'Publiez une charge : les camionneurs qui rentrent à vide sur ce trajet la voient en premier.',
        item: (ctx, l, reload) => _card([
          _title('${l['originCity']} → ${l['destCity']}'),
          Text('${l['description']} · ${l['weightKg']} kg · ${trucks[l['truckType']] ?? l['truckType']} · ${statusLabel(l['status'] as String)}'),
          if (l['agreedPrice'] != null) Text('Prix convenu : ${formatMoney(l['agreedPrice'] as int, config.currency)} · code de livraison ${l['deliveryCode']}'),
          for (final b in (l['bids'] as List).cast<Map>())
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text('${formatMoney(b['price'] as int, config.currency)} · ${(b['driver'] as Map)['name']} ${(b['driver'] as Map)['vehicle']}'),
              subtitle: Text('${b['message'] ?? ''} ${statusLabel(b['status'] as String)}'),
              trailing: l['status'] == 'open' && b['status'] == 'pending'
                  ? FilledButton(
                      onPressed: () async {
                        await attempt(ctx, () => Api.I.post('/freight/loads/${l['id']}/bids/${b['id']}/accept'), success: 'Transporteur retenu ✔');
                        reload();
                      },
                      child: const Text('Choisir'),
                    )
                  : null,
            ),
          Row(children: [
            if (['in_transit', 'delivered'].contains(l['status']))
              TextButton(onPressed: () => Navigator.push(ctx, MaterialPageRoute(builder: (_) => FreightTimelineScreen(loadId: l['id'] as String))), child: const Text('Suivre')),
            TextButton(onPressed: () => SharePlus.instance.share(ShareParams(text: 'Suivi de la marchandise ${l['originCity']} → ${l['destCity']} : ${l['trackUrl']}')), child: const Text('Partager le suivi')),
            if (['open', 'assigned'].contains(l['status']))
              TextButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/freight/loads/${l['id']}/cancel'));
                  reload();
                },
                child: const Text('Annuler'),
              ),
          ]),
        ]),
      ),
    );
  }
}

class FreightTimelineScreen extends StatelessWidget {
  final String loadId;
  const FreightTimelineScreen({super.key, required this.loadId});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Suivi du camion')),
        body: FutureBuilder<dynamic>(
          future: Api.I.get('/freight/loads/$loadId/timeline'),
          builder: (ctx, snap) {
            if (snap.hasError) return Center(child: Text(snap.error.toString()));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final t = Map<String, dynamic>.from(snap.data as Map);
            return ListView(padding: const EdgeInsets.all(16), children: [
              _title('${t['originCity']} → ${t['destCity']}'),
              Text('${statusLabel(t['status'] as String)} · ${t['distanceKm']} km parcourus · dernière position ${shortDate(t['lastSeenAt'] as String?)}'),
              if ((t['bufferedPoints'] as int) > 0) Text('${t['bufferedPoints']} position(s) reçue(s) en différé après une zone sans réseau'),
              const SizedBox(height: 12),
              const Text('Points de passage', style: TextStyle(fontWeight: FontWeight.w700)),
              for (final c in (t['checkpoints'] as List).cast<Map>()) ListTile(dense: true, leading: const Icon(Icons.flag), title: Text('${c['label'] ?? c['kind']}'), subtitle: Text(shortDate(c['at'] as String?))),
              const SizedBox(height: 12),
              const Text('Zones sans suivi', style: TextStyle(fontWeight: FontWeight.w700)),
              for (final g in (t['gaps'] as List).cast<Map>()) ListTile(dense: true, leading: const Icon(Icons.signal_cellular_connected_no_internet_0_bar), title: Text('${g['minutes']} min sans réseau, ${g['km']} km'), subtitle: Text('${shortDate(g['from'] as String?)} → ${shortDate(g['to'] as String?)}')),
            ]);
          },
        ),
      );
}

// ------------------------------------------------------------------ transport scolaire
class SchoolScreen extends StatelessWidget {
  final TenantConfig config;
  const SchoolScreen({super.key, required this.config});

  static const events = {'boarded': 'monté(e)', 'at_school': 'arrivé(e) à l’école', 'boarded_return': 'monté(e) au retour', 'at_home': 'arrivé(e) à la maison', 'absent': 'absent(e)'};

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Transport scolaire')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add),
        label: const Text('Inscrire un enfant'),
        onPressed: () async {
          final routes = await attempt(context, () => Api.I.get('/school/routes'));
          if (routes == null || !context.mounted) return;
          final choices = {
            for (final r in routes as List)
              (r as Map)['id'] as String: '${r['schoolName']} · ${r['morningTime']} · ${formatMoney(r['monthlyPrice'] as int, config.currency)}/mois · ${r['seatsLeft']} place(s)',
          };
          if (choices.isEmpty) return toast(context, 'Aucune ligne scolaire dans votre ville pour le moment');
          final v = await askForm(context, 'Inscription', [
            Ask('routeId', 'Ligne', choices: choices),
            const Ask('childName', 'Prénom et nom de l’enfant'),
            const Ask('childClass', 'Classe'),
            const Ask('guardianPhone', 'Autre parent prévenu par SMS (facultatif)', type: TextInputType.phone),
          ], intro: 'Le point de ramassage est votre position actuelle.');
          if (v == null || !context.mounted) return;
          final pos = await currentPosition();
          if (pos == null || !context.mounted) return;
          await attempt(context, () => Api.I.post('/school/subscriptions', {
                'routeId': v['routeId'],
                'childName': v['childName'],
                if ((v['childClass'] ?? '').isNotEmpty) 'childClass': v['childClass'],
                if ((v['guardianPhone'] ?? '').isNotEmpty) 'guardianPhone': v['guardianPhone'],
                'pickupLat': pos.latitude,
                'pickupLng': pos.longitude,
              }), success: 'Inscription enregistrée : payez le mois pour l’activer');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/school/subscriptions',
        empty: 'Inscrivez votre enfant : vous serez prévenu à chaque montée et descente.',
        item: (ctx, s, reload) => _card([
          _title('${s['childName']}${s['childClass'] != null ? ' (${s['childClass']})' : ''}'),
          Text('${(s['route'] as Map?)?['schoolName'] ?? ''} · ${statusLabel(s['status'] as String)}${s['paidUntil'] != null ? ' · payé jusqu’au ${s['paidUntil']}' : ''}'),
          for (final e in (s['events'] as List).take(3).cast<Map>()) Text('• ${shortDate(e['at'] as String?)} : ${events[e['type']] ?? e['type']}', style: const TextStyle(fontSize: 13)),
          if (s['status'] != 'cancelled')
            FilledButton(
              onPressed: () async {
                final methods = {for (final m in config.paymentMethods.where((m) => m.method != 'cash')) m.method: m.label};
                if (methods.isEmpty) return toast(ctx, 'Paiement mobile indisponible');
                final v = await askForm(ctx, 'Payer le mois', [Ask('method', 'Moyen de paiement', choices: methods)]);
                if (v == null || !ctx.mounted) return;
                final p = await attempt(ctx, () => Api.I.post('/school/subscriptions/${s['id']}/pay', {'method': v['method']}));
                if (p != null && ctx.mounted) await openPayment(ctx, p);
                reload();
              },
              child: const Text('Payer le mois'),
            ),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ convois
class ConvoyScreen extends StatelessWidget {
  final TenantConfig config;
  const ConvoyScreen({super.key, required this.config});

  static const types = {'mariage': 'Mariage', 'bapteme': 'Baptême', 'funerailles': 'Funérailles', 'delegation': 'Délégation', 'autre': 'Autre'};

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Convois')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add),
        label: const Text('Réserver un convoi'),
        onPressed: () async {
          final pos = await currentPosition();
          if (!context.mounted) return;
          if (pos == null) return toast(context, 'Activez la localisation : le convoi part de votre position');
          final lms = await attempt(context, () => Api.I.get('/landmarks'));
          if (lms == null || !context.mounted) return;
          final places = {for (final l in lms as List) (l as Map)['id'] as String: l['name'] as String};
          final v = await askForm(context, 'Convoi', [
            const Ask('title', 'Nom de l’événement'),
            const Ask('eventType', 'Type', choices: types),
            Ask('to', 'Destination', choices: places),
            const Ask('vehicles', 'Nombre de véhicules (2 à 30)', type: TextInputType.number, initial: '3'),
          ], intro: 'Remise de groupe : 5 % dès 3 véhicules, 10 % dès 6.');
          if (v == null || !context.mounted) return;
          final dest = (lms as List).cast<Map>().firstWhere((l) => l['id'] == v['to']);
          final now = DateTime.now();
          final d = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 7)), initialDate: now.add(const Duration(days: 1)));
          if (d == null || !context.mounted) return;
          final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 15, minute: 0));
          if (t == null || !context.mounted) return;
          final q = await attempt(context, () => Api.I.post('/rides/quote', {'pickupLat': pos.latitude, 'pickupLng': pos.longitude, 'dropoffLat': dest['lat'], 'dropoffLng': dest['lng']}));
          if (q == null || !context.mounted) return;
          final classes = {for (final x in (q['quotes'] as List).cast<Map>()) x['vehicleClassCode'] as String: '${x['name']} · ${formatMoney(x['fare'] as int, config.currency)}'};
          final c = await askForm(context, 'Véhicules', [Ask('cls', 'Catégorie', choices: classes)]);
          if (c == null || !context.mounted) return;
          await attempt(context, () => Api.I.post('/convoys', {
                'title': v['title'],
                'eventType': v['eventType'],
                'vehicleClassCode': c['cls'],
                'vehicles': int.tryParse(v['vehicles']!) ?? 3,
                'scheduledAt': DateTime(d.year, d.month, d.day, t.hour, t.minute).toUtc().toIso8601String(),
                'pickupLat': pos.latitude,
                'pickupLng': pos.longitude,
                'dropoffLat': dest['lat'],
                'dropoffLng': dest['lng'],
                'dropoffAddress': dest['name'],
              }), success: 'Convoi réservé ✔');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/convoys',
        empty: 'Mariage, baptême, délégation : réservez tous les véhicules en une fois.',
        item: (ctx, c, reload) => _card([
          _title(c['title'] as String),
          Text('${types[c['eventType']] ?? ''} · ${c['vehicles']} véhicules · ${shortDate(c['scheduledAt'] as String?)} · ${statusLabel(c['status'] as String)}'),
          if (c['status'] == 'booked')
            TextButton(
              onPressed: () async {
                await attempt(ctx, () => Api.I.post('/convoys/${c['id']}/cancel'), success: 'Convoi annulé');
                reload();
              },
              child: const Text('Annuler le convoi'),
            ),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ point relais
class RelayScreen extends StatelessWidget {
  final TenantConfig config;
  const RelayScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mon point relais')),
        body: ApiList(
          path: '/me/relay',
          extract: (d) => (d as Map)['parcels'] as List,
          empty: 'Aucun colis en attente. Pour devenir point relais, contactez l’équipe.',
          header: (ctx, d, reload) => Padding(
            padding: const EdgeInsets.all(8),
            child: Text(((d as Map)['points'] as List).isEmpty ? 'Vous n’êtes pas encore point relais.' : 'Remettez chaque colis contre le code de retrait reçu par SMS par le destinataire. Vous êtes rémunéré à chaque remise.'),
          ),
          item: (ctx, p, reload) => _card([
            _title('${p['recipientName'] ?? 'Destinataire'} · ${p['description'] ?? ''}'),
            Text('${p['recipientPhone']} · ${statusLabel(p['status'] as String)}'),
            if (p['status'] == 'at_relay')
              FilledButton(
                onPressed: () async {
                  final v = await askForm(ctx, 'Remise du colis', const [Ask('code', 'Code de retrait (6 chiffres)', type: TextInputType.number)]);
                  if (v == null || !ctx.mounted) return;
                  await attempt(ctx, () => Api.I.post('/me/relay/${p['rideId']}/handover', {'code': v['code']}), success: 'Colis remis ✔');
                  reload();
                },
                child: const Text('Remettre au destinataire'),
              ),
          ]),
        ),
      );
}

// ------------------------------------------------------------------ récompenses
class RewardsScreen extends StatelessWidget {
  final TenantConfig config;
  const RewardsScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mes récompenses')),
        body: ApiList(
          path: '/me/rewards',
          extract: (d) => (d as Map)['items'] as List,
          header: (ctx, d, reload) {
            final m = Map<String, dynamic>.from(d as Map);
            return Card(
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Column(children: [
                  Text('${m['points']} points', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900)),
                  Text('${m['earnRate']} points gagnés pour 1 000 dépensés'),
                  for (final h in (m['history'] as List).take(3).cast<Map>()) Text('${h['label']} · ${statusLabel(h['status'] as String)}', style: const TextStyle(fontSize: 13)),
                ]),
              ),
            );
          },
          item: (ctx, i, reload) => _card([
            _title(i['label'] as String),
            Text('${i['pointsCost']} points · ${i['operator']}'),
          ], onTap: () async {
            final v = await askForm(ctx, i['label'] as String, const [Ask('phone', 'Numéro à créditer (vide = le vôtre)', type: TextInputType.phone)]);
            if (v == null || !ctx.mounted) return;
            await attempt(ctx, () => Api.I.post('/me/rewards/${i['id']}/redeem', {if ((v['phone'] ?? '').isNotEmpty) 'phone': v['phone']}), success: 'Demande envoyée : crédit sous 24 h');
            reload();
          }),
        ),
      );
}
