import 'dart:async';

import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// Services chauffeur de la version 9 : bourse de fret (avec suivi hors réseau), départs de
/// sotrama / taxi collectif et contrôle des billets, transport scolaire, tontine, location-vente,
/// partage des bénéfices.
class MoreScreen extends StatelessWidget {
  final TenantConfig config;
  const MoreScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final f = config.features;
    final tiles = <(bool, IconData, String, String, Widget Function())>[
      (f.freightExchange, Icons.local_shipping, 'Bourse de fret', 'Charges longue distance, retour à vide, suivi', () => FreightBoardScreen(config: config)),
      (f.lines, Icons.airport_shuttle, 'Départs et billets', 'Sotrama, taxi collectif, cars : contrôle des billets', () => DriverDeparturesScreen(config: config)),
      (f.school, Icons.school, 'Transport scolaire', 'Enfants du jour : montée et arrivée notifiées aux parents', () => DriverSchoolScreen(config: config)),
      (f.driverFinance, Icons.groups, 'Tontine', 'Épargnez entre chauffeurs, à tour de rôle', () => TontinesScreen(config: config)),
      (f.driverFinance, Icons.two_wheeler, 'Location-vente', 'Votre véhicule, payé jour après jour', () => LeasesScreen(config: config)),
      (f.driverFinance, Icons.volunteer_activism, 'Partage des bénéfices', 'Votre part en tant que chauffeur associé', () => ProfitSharesScreen(config: config)),
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('Plus de services')),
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
      ]),
    );
  }
}

Widget _card(List<Widget> children) => Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children)));
Text _title(String s) => Text(s, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16));

// ------------------------------------------------------------------ bourse de fret
class FreightBoardScreen extends StatelessWidget {
  final TenantConfig config;
  const FreightBoardScreen({super.key, required this.config});

  static const trucks = {'semi': 'Semi-remorque', 'porteur': 'Camion porteur', 'plateau': 'Plateau', 'citerne': 'Citerne', 'frigo': 'Frigorifique', 'benne': 'Benne'};

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Bourse de fret'), actions: [
        TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => FreightJobsScreen(config: config))), child: const Text('Mes transports')),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.u_turn_left),
        label: const Text('Mon trajet retour'),
        onPressed: () async {
          final v = await askForm(context, 'Je rentre à vide', [
            const Ask('fromCity', 'Depuis'),
            const Ask('toCity', 'Vers'),
            Ask('availableFrom', 'À partir du (AAAA-MM-JJ)', initial: DateTime.now().toIso8601String().substring(0, 10)),
            const Ask('capacityKg', 'Charge utile (kg)', type: TextInputType.number, initial: '30000'),
            const Ask('truckType', 'Camion', choices: trucks),
          ], intro: 'Les charges sur votre trajet retour vous seront proposées en premier.');
          if (v == null || !context.mounted) return;
          final r = await attempt(context, () => Api.I.post('/freight/availability', {...v, 'capacityKg': int.tryParse(v['capacityKg']!) ?? 0}));
          if (r != null && context.mounted) toast(context, '${r['matches']} charge(s) sur votre trajet retour');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/freight/board',
        empty: 'Aucune charge ouverte pour le moment.',
        item: (ctx, l, reload) => _card([
          Row(children: [
            Expanded(child: _title('${l['originCity']} → ${l['destCity']}')),
            if (l['backhaul'] == true) const Chip(label: Text('Retour à vide')),
          ]),
          Text('${l['description']} · ${l['weightKg']} kg · ${trucks[l['truckType']] ?? l['truckType']} · chargement le ${l['pickupDate']}'),
          if (l['budget'] != null) Text('Budget indiqué : ${formatMoney(l['budget'] as int, config.currency)}'),
          if (l['myBid'] != null) Text('Votre offre : ${formatMoney((l['myBid'] as Map)['price'] as int, config.currency)} (${statusLabel((l['myBid'] as Map)['status'] as String)})'),
          FilledButton(
            onPressed: () async {
              final v = await askForm(ctx, 'Votre prix', const [Ask('price', 'Prix du transport', type: TextInputType.number), Ask('message', 'Message (disponibilité, conditions)')]);
              if (v == null || !ctx.mounted) return;
              await attempt(ctx, () => Api.I.post('/freight/loads/${l['id']}/bids', {'price': int.tryParse(v['price']!) ?? 0, if ((v['message'] ?? '').isNotEmpty) 'message': v['message']}), success: 'Offre envoyée');
              reload();
            },
            child: Text(l['myBid'] == null ? 'Faire une offre' : 'Modifier mon offre'),
          ),
        ]),
      ),
    );
  }
}

/// Transports attribués : démarrage, positions envoyées en différé hors réseau, passages, livraison.
class FreightJobsScreen extends StatefulWidget {
  final TenantConfig config;
  const FreightJobsScreen({super.key, required this.config});
  @override
  State<FreightJobsScreen> createState() => _FreightJobsScreenState();
}

class _FreightJobsScreenState extends State<FreightJobsScreen> {
  final _list = GlobalKey<ApiListState>();
  Timer? _timer;
  int _pending = 0;
  final Set<String> _inTransit = {};

  @override
  void initState() {
    super.initState();
    _sync();
    // une position par minute tant que l'écran est ouvert ; gardée en mémoire sans réseau
    _timer = Timer.periodic(const Duration(minutes: 1), (_) => _sample());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _sample() async {
    if (_inTransit.isEmpty) return _sync();
    final pos = await currentPosition();
    if (pos != null) {
      for (final id in _inTransit) {
        await TrackBuffer.add(id, pos.latitude, pos.longitude);
      }
    }
    await _sync();
  }

  Future<void> _sync() async {
    await TrackBuffer.flush();
    final n = await TrackBuffer.pending();
    if (mounted) setState(() => _pending = n);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mes transports')),
        body: Column(children: [
          if (_pending > 0)
            MaterialBanner(
              content: Text('$_pending position(s) en attente de réseau : elles partiront automatiquement.'),
              actions: [TextButton(onPressed: _sync, child: const Text('Réessayer'))],
            ),
          Expanded(
            child: ApiList(
              key: _list,
              path: '/freight/jobs',
              empty: 'Aucun transport attribué.',
              item: (ctx, l, reload) {
                if (l['status'] == 'in_transit') {
                  _inTransit.add(l['id'] as String);
                } else {
                  _inTransit.remove(l['id']);
                }
                return _card([
                  _title('${l['originCity']} → ${l['destCity']}'),
                  Text('${l['description']} · ${l['weightKg']} kg · ${formatMoney((l['agreedPrice'] ?? 0) as int, widget.config.currency)} · ${statusLabel(l['status'] as String)}'),
                  Wrap(spacing: 8, children: [
                    if (l['status'] == 'assigned')
                      FilledButton(
                        onPressed: () async {
                          await attempt(ctx, () => Api.I.post('/freight/loads/${l['id']}/start'), success: 'Bonne route ! Le suivi démarre.');
                          reload();
                          _sample();
                        },
                        child: const Text('Démarrer'),
                      ),
                    if (l['status'] == 'in_transit') ...[
                      OutlinedButton.icon(
                        icon: const Icon(Icons.flag),
                        label: const Text('Point de passage'),
                        onPressed: () async {
                          final v = await askForm(ctx, 'Point de passage', const [Ask('label', 'Lieu (frontière, péage, poste…)')]);
                          if (v == null) return;
                          final pos = await currentPosition();
                          if (pos == null) return;
                          await TrackBuffer.add(l['id'] as String, pos.latitude, pos.longitude, kind: 'checkpoint', label: v['label']);
                          await _sync();
                          if (ctx.mounted) toast(ctx, 'Passage enregistré');
                        },
                      ),
                      OutlinedButton.icon(
                        icon: const Icon(Icons.report_problem),
                        label: const Text('Incident'),
                        onPressed: () async {
                          final v = await askForm(ctx, 'Incident', const [Ask('label', 'Que se passe-t-il ? (panne, contrôle, attente)')]);
                          if (v == null) return;
                          final pos = await currentPosition();
                          if (pos == null) return;
                          await TrackBuffer.add(l['id'] as String, pos.latitude, pos.longitude, kind: 'incident', label: v['label']);
                          await _sync();
                        },
                      ),
                      FilledButton(
                        onPressed: () async {
                          final v = await askForm(ctx, 'Livraison', const [Ask('code', 'Code du destinataire (6 chiffres)', type: TextInputType.number)]);
                          if (v == null || !ctx.mounted) return;
                          await _sync();
                          if (!ctx.mounted) return;
                          await attempt(ctx, () => Api.I.post('/freight/loads/${l['id']}/deliver', {'code': v['code']}), success: 'Marchandise livrée ✔');
                          reload();
                        },
                        child: const Text('Livrer'),
                      ),
                    ],
                  ]),
                ]);
              },
            ),
          ),
        ]),
      );
}

// ------------------------------------------------------------------ départs et billets
class DriverDeparturesScreen extends StatelessWidget {
  final TenantConfig config;
  const DriverDeparturesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Départs et billets')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.campaign),
        label: const Text('Annoncer un départ'),
        onPressed: () async {
          final lines = await attempt(context, () => Api.I.get('/lines?kind=urban'));
          if (lines == null || !context.mounted) return;
          final choices = {for (final l in lines as List) (l as Map)['id'] as String: l['name'] as String};
          if (choices.isEmpty) return toast(context, 'Aucune ligne urbaine configurée');
          final v = await askForm(context, 'Nouveau départ', [
            Ask('lineId', 'Ligne', choices: choices),
            const Ask('seats', 'Places disponibles', type: TextInputType.number, initial: '4'),
            const Ask('inMinutes', 'Départ dans (minutes)', type: TextInputType.number, initial: '10'),
          ], intro: 'Les passagers réservent leur place depuis l’app ; vous contrôlez leur code à la montée.');
          if (v == null || !context.mounted) return;
          await attempt(context, () => Api.I.post('/driver/departures', {'lineId': v['lineId'], 'seats': int.tryParse(v['seats']!) ?? 4, 'inMinutes': int.tryParse(v['inMinutes']!) ?? 10}), success: 'Départ annoncé');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/driver/departures',
        empty: 'Aucun départ en cours.',
        item: (ctx, d, reload) => _card([
          _title('Départ ${shortDate(d['departsAt'] as String?)}'),
          Text('${d['seatsSold']}/${d['seats']} places vendues · ${statusLabel(d['status'] as String)}'),
          for (final p in (d['passengers'] as List).cast<Map>()) Text('• Place(s) ${(p['seatNumbers'] as List).join(', ')} · ${statusLabel(p['status'] as String)}${p['paid'] == true ? ' · payé en ligne' : ''}'),
          Wrap(spacing: 8, children: [
            FilledButton.icon(
              icon: const Icon(Icons.qr_code),
              label: const Text('Contrôler un billet'),
              onPressed: () async {
                final v = await askForm(ctx, 'Billet', const [Ask('code', 'Code du billet')]);
                if (v == null || !ctx.mounted) return;
                final r = await attempt(ctx, () => Api.I.post('/driver/departures/${d['id']}/board', {'code': v['code']}));
                if (r != null && ctx.mounted) {
                  final collect = r['collect'] as int;
                  toast(ctx, collect > 0 ? 'Bienvenue ! Encaissez ${formatMoney(collect, config.currency)}' : 'Bienvenue ! Billet déjà payé');
                }
                reload();
              },
            ),
            if (d['status'] != 'departed')
              OutlinedButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/departures/${d['id']}/status', {'status': 'departed'}));
                  reload();
                },
                child: const Text('Parti'),
              ),
            if (d['status'] == 'departed')
              OutlinedButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/departures/${d['id']}/status', {'status': 'arrived'}), success: 'Arrivée enregistrée : les destinataires des colis sont prévenus');
                  reload();
                },
                child: const Text('Arrivé'),
              ),
          ]),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ transport scolaire
class DriverSchoolScreen extends StatelessWidget {
  final TenantConfig config;
  const DriverSchoolScreen({super.key, required this.config});

  static const actions = {'boarded': 'Monté(e)', 'at_school': 'À l’école', 'boarded_return': 'Monté(e) au retour', 'at_home': 'À la maison', 'absent': 'Absent(e)'};

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Transport scolaire')),
        body: ApiList(
          path: '/driver/school',
          empty: 'Aucune ligne scolaire ne vous est confiée.',
          item: (ctx, r, reload) => _card([
            _title('${r['name']} · ${r['schoolName']}'),
            Text('Aller ${r['morningTime']} · retour ${r['afternoonTime']}'),
            const Divider(),
            for (final c in (r['children'] as List).cast<Map>())
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${c['childName']}${c['childClass'] != null ? ' (${c['childClass']})' : ''}'),
                subtitle: Text((c['today'] as List).isEmpty ? (c['pickupAddress'] as String? ?? 'Point de ramassage') : (c['today'] as List).map((e) => actions[e] ?? e).join(' · ')),
                trailing: PopupMenuButton<String>(
                  icon: const Icon(Icons.how_to_reg),
                  itemBuilder: (_) => [for (final a in actions.entries) PopupMenuItem(value: a.key, child: Text(a.value))],
                  onSelected: (type) async {
                    final pos = await currentPosition();
                    if (!ctx.mounted) return;
                    await attempt(ctx, () => Api.I.post('/driver/school/events', {'subscriptionId': c['id'], 'type': type, if (pos != null) 'lat': pos.latitude, if (pos != null) 'lng': pos.longitude}), success: 'Parents prévenus');
                    reload();
                  },
                ),
              ),
          ]),
        ),
      );
}

// ------------------------------------------------------------------ tontine
class TontinesScreen extends StatelessWidget {
  final TenantConfig config;
  const TontinesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) {
    final key = GlobalKey<ApiListState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Tontine des chauffeurs')),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add),
        label: const Text('Créer'),
        onPressed: () async {
          final v = await askForm(context, 'Nouvelle tontine', const [
            Ask('name', 'Nom'),
            Ask('contribution', 'Cotisation par tour', type: TextInputType.number, initial: '5000'),
            Ask('periodDays', 'Un tour tous les (jours)', type: TextInputType.number, initial: '7'),
            Ask('maxMembers', 'Nombre de membres', type: TextInputType.number, initial: '10'),
          ], intro: 'Les cotisations sont prélevées sur le portefeuille ; l’ordre de passage est tiré au sort au démarrage.');
          if (v == null || !context.mounted) return;
          await attempt(context, () => Api.I.post('/driver/tontines', {
                'name': v['name'],
                'contribution': int.tryParse(v['contribution']!) ?? 0,
                'periodDays': int.tryParse(v['periodDays']!) ?? 7,
                'maxMembers': int.tryParse(v['maxMembers']!) ?? 10,
              }), success: 'Tontine créée : invitez vos collègues à la rejoindre');
          key.currentState?.reload();
        },
      ),
      body: ApiList(
        key: key,
        path: '/driver/tontines',
        empty: 'Aucune tontine ouverte. Créez la vôtre !',
        item: (ctx, t, reload) => _card([
          _title(t['name'] as String),
          Text('${formatMoney(t['contribution'] as int, config.currency)} tous les ${t['periodDays']} j · ${t['members']}/${t['maxMembers']} membres · cagnotte ${formatMoney(t['pot'] as int, config.currency)}'),
          Text('${statusLabel(t['status'] as String)}${t['myPosition'] != null ? ' · votre tour : n°${t['myPosition']}' : ''}${t['myReceivedAt'] != null ? ' (reçu)' : ''}'),
          Wrap(spacing: 8, children: [
            if (t['joined'] != true && t['status'] == 'forming')
              FilledButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/driver/tontines/${t['id']}/join'), success: 'Vous avez rejoint la tontine');
                  reload();
                },
                child: const Text('Rejoindre'),
              ),
            if (t['joined'] == true && t['status'] == 'forming')
              OutlinedButton(
                onPressed: () async {
                  await attempt(ctx, () => Api.I.post('/driver/tontines/${t['id']}/start'), success: 'Ordre tiré au sort, premier tour versé');
                  reload();
                },
                child: const Text('Démarrer (créateur)'),
              ),
          ]),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ location-vente
class LeasesScreen extends StatelessWidget {
  final TenantConfig config;
  const LeasesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Location-vente')),
        body: ApiList(
          path: '/driver/leases',
          empty: 'Aucun contrat. Renseignez-vous auprès de l’équipe pour acquérir une moto ou un tricycle.',
          item: (ctx, l, reload) {
            final total = (l['totalPrice'] as int) - (l['deposit'] as int);
            final paid = l['paidAmount'] as int;
            return _card([
              _title('${l['vehicleLabel']}${l['plate'] != null ? ' · ${l['plate']}' : ''}'),
              Text('${formatMoney(paid, config.currency)} payés sur ${formatMoney(total, config.currency)} · ${formatMoney(l['dailyInstallment'] as int, config.currency)} par jour'),
              const SizedBox(height: 6),
              LinearProgressIndicator(value: total <= 0 ? 1 : (paid / total).clamp(0, 1).toDouble()),
              const SizedBox(height: 6),
              Text(l['status'] == 'defaulted'
                  ? '⚠️ ${l['overdueDays']} jour(s) de retard : rechargez votre portefeuille pour reprendre les courses'
                  : statusLabel(l['status'] as String)),
            ]);
          },
        ),
      );
}

// ------------------------------------------------------------------ partage des bénéfices
class ProfitSharesScreen extends StatelessWidget {
  final TenantConfig config;
  const ProfitSharesScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Partage des bénéfices')),
        body: ApiList(
          path: '/driver/profit-shares',
          empty: 'Aucune distribution pour le moment. Les chauffeurs les plus actifs et les mieux notés reçoivent une part des bénéfices.',
          item: (ctx, s, reload) => _card([
            _title(s['period'] as String),
            Text('Enveloppe ${formatMoney(s['pool'] as int, config.currency)} · ${s['beneficiaries']} chauffeurs'),
            Text('Votre part : ${formatMoney(s['mine'] as int, config.currency)}', style: const TextStyle(fontWeight: FontWeight.w700)),
          ]),
        ),
      );
}
