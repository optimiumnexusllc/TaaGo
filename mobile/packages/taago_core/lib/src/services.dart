import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'widgets.dart';

/// Outils communs aux écrans des services de proximité (version 9).

/// Liste chargée depuis l'API, avec « tirer pour actualiser ».
class ApiList extends StatefulWidget {
  final String path;
  final Widget Function(BuildContext context, Map<String, dynamic> item, VoidCallback reload) item;
  final String empty;
  final Widget Function(BuildContext context, dynamic data, VoidCallback reload)? header;
  final List<dynamic> Function(dynamic data)? extract;
  const ApiList({super.key, required this.path, required this.item, this.empty = 'Rien pour le moment.', this.header, this.extract});

  @override
  State<ApiList> createState() => ApiListState();
}

class ApiListState extends State<ApiList> {
  late Future<dynamic> _future;

  @override
  void initState() {
    super.initState();
    _future = Api.I.get(widget.path);
  }

  void reload() => setState(() => _future = Api.I.get(widget.path));

  @override
  Widget build(BuildContext context) => FutureBuilder<dynamic>(
        future: _future,
        builder: (ctx, snap) {
          if (snap.hasError) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(snap.error.toString(), textAlign: TextAlign.center)));
          if (!snap.hasData) return const Center(child: CircularProgressIndicator());
          final raw = widget.extract != null ? widget.extract!(snap.data) : (snap.data as List<dynamic>);
          final list = raw.map((e) => Map<String, dynamic>.from(e as Map)).toList();
          return RefreshIndicator(
            onRefresh: () async => reload(),
            child: ListView(padding: const EdgeInsets.all(12), children: [
              if (widget.header != null) widget.header!(ctx, snap.data, reload),
              if (list.isEmpty) Padding(padding: const EdgeInsets.all(24), child: Text(widget.empty, textAlign: TextAlign.center)),
              for (final m in list) widget.item(ctx, m, reload),
            ]),
          );
        },
      );
}

/// Champ d'un formulaire rapide (texte, nombre, téléphone ou liste de choix)
class Ask {
  final String key;
  final String label;
  final TextInputType type;
  final String? initial;
  /// Choix possibles : valeur → libellé
  final Map<String, String>? choices;
  const Ask(this.key, this.label, {this.type = TextInputType.text, this.initial, this.choices});
}

/// Formulaire dans une boîte de dialogue ; renvoie les valeurs saisies, ou null si annulé.
Future<Map<String, String>?> askForm(BuildContext context, String title, List<Ask> fields, {String ok = 'Valider', String? intro}) {
  final ctl = {for (final f in fields) f.key: TextEditingController(text: f.initial ?? (f.choices?.keys.first ?? ''))};
  return showDialog<Map<String, String>>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (intro != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(intro, style: const TextStyle(fontSize: 13))),
          for (final f in fields)
            if (f.choices != null)
              DropdownButtonFormField<String>(
                value: ctl[f.key]!.text.isEmpty ? null : ctl[f.key]!.text,
                decoration: InputDecoration(labelText: f.label),
                items: f.choices!.entries.map((e) => DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))).toList(),
                onChanged: (v) => ctl[f.key]!.text = v ?? '',
              )
            else
              TextField(controller: ctl[f.key], keyboardType: f.type, decoration: InputDecoration(labelText: f.label)),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Annuler')),
        FilledButton(onPressed: () => Navigator.pop(ctx, {for (final e in ctl.entries) e.key: e.value.text.trim()}), child: Text(ok)),
      ],
    ),
  );
}

/// Appel API avec message d'erreur lisible ; renvoie null en cas d'échec.
Future<T?> attempt<T>(BuildContext context, Future<T> Function() f, {String? success}) async {
  try {
    final r = await f();
    if (success != null && context.mounted) toast(context, success);
    return r;
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.message);
  } catch (e) {
    if (context.mounted) toast(context, e.toString());
  }
  return null;
}

/// Position actuelle (null si refusée ou indisponible)
Future<Position?> currentPosition() async {
  try {
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return null;
    return await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)));
  } catch (_) {
    return null;
  }
}

/// Ouvre la page de paiement mobile money renvoyée par l'API, ou affiche les instructions.
Future<void> openPayment(BuildContext context, dynamic payment) async {
  if (payment == null) return;
  final p = Map<String, dynamic>.from(payment as Map);
  final url = p['checkoutUrl'] as String?;
  if (url != null && url.isNotEmpty) {
    await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  } else if (context.mounted) {
    final raw = p['raw'] is Map ? Map<String, dynamic>.from(p['raw'] as Map) : const <String, dynamic>{};
    toast(context, (raw['instructions'] as String?) ?? 'Validez le paiement sur votre téléphone');
  }
}

/// Date courte lisible (« 12/12 à 14h05 »)
String shortDate(String? iso) {
  if (iso == null) return '';
  final d = DateTime.tryParse(iso)?.toLocal();
  if (d == null) return iso;
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(d.day)}/${two(d.month)} à ${d.hour}h${two(d.minute)}';
}

/// Libellés des statuts des nouveaux services
const statusLabels = <String, String>{
  'open': 'Ouverte', 'assigned': 'Attribuée', 'in_transit': 'En route', 'delivered': 'Livrée', 'cancelled': 'Annulée',
  'pending': 'En attente', 'dispatched': 'Livreur en route', 'active': 'Actif', 'suspended': 'Suspendu', 'booked': 'Réservé',
  'boarded': 'À bord', 'no_show': 'Absent', 'registered': 'Enregistré', 'deposited': 'Déposé en gare', 'loaded': 'Chargé',
  'arrived': 'Arrivé', 'collected': 'Retiré', 'scheduled': 'Programmé', 'boarding': 'Embarquement', 'departed': 'Parti',
  'forming': 'En constitution', 'completed': 'Terminé', 'defaulted': 'En retard', 'sent': 'Envoyé', 'rejected': 'Refusé',
  'processing': 'Envoi en cours', 'at_relay': 'Au relais', 'awaiting': 'En route vers le relais', 'paid': 'Payé', 'accepted': 'Acceptée', 'withdrawn': 'Retirée',
  'contracted': 'Contrat signé', 'declined': 'Non retenue',
};
String statusLabel(String? s) => statusLabels[s] ?? (s ?? '');

/// Positions de camion mises de côté quand le réseau manque, envoyées dès qu'il revient.
class TrackBuffer {
  static const _key = 'freight_track_buffer';

  static Future<void> add(String loadId, double lat, double lng, {String kind = 'position', String? label}) async {
    final p = await SharedPreferences.getInstance();
    final list = p.getStringList(_key) ?? <String>[];
    list.add(jsonEncode({'loadId': loadId, 'lat': lat, 'lng': lng, 'at': DateTime.now().toUtc().toIso8601String(), 'kind': kind, if (label != null) 'label': label}));
    // au plus 5 000 points (environ 3 jours à une position par minute)
    await p.setStringList(_key, list.length > 5000 ? list.sublist(list.length - 5000) : list);
  }

  static Future<int> pending() async => ((await SharedPreferences.getInstance()).getStringList(_key) ?? const <String>[]).length;

  /// Envoi par lots de 500 ; ce qui ne part pas (pas de réseau) reste en mémoire.
  static Future<int> flush() async {
    final p = await SharedPreferences.getInstance();
    final all = (p.getStringList(_key) ?? const <String>[]).map((s) => Map<String, dynamic>.from(jsonDecode(s) as Map)).toList();
    if (all.isEmpty) return 0;
    final byLoad = <String, List<Map<String, dynamic>>>{};
    for (final m in all) {
      byLoad.putIfAbsent(m['loadId'] as String, () => <Map<String, dynamic>>[]).add(m);
    }
    var sent = 0;
    final keep = <Map<String, dynamic>>[];
    for (final entry in byLoad.entries) {
      for (var i = 0; i < entry.value.length; i += 500) {
        final end = i + 500 > entry.value.length ? entry.value.length : i + 500;
        final chunk = entry.value.sublist(i, end);
        try {
          await Api.I.post('/freight/loads/${entry.key}/track', {
            'points': chunk.map((m) => {'lat': m['lat'], 'lng': m['lng'], 'at': m['at'], 'kind': m['kind'], if (m['label'] != null) 'label': m['label']}).toList(),
          });
          sent += chunk.length;
        } on ApiException catch (e) {
          // refus définitif (transport terminé, accès retiré) : ces points sont abandonnés
          if (e.status == 0 || e.status >= 500) keep.addAll(chunk);
        } catch (_) {
          keep.addAll(chunk);
        }
      }
    }
    await p.setStringList(_key, keep.map(jsonEncode).toList());
    return sent;
  }
}
