import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'api.dart';
import 'env.dart';
import 'widgets.dart';

/// Services proposés : libellé, icône, texte du bouton de commande
const serviceInfo = <String, (String, IconData, String)>{
  'ride': ('Course', Icons.local_taxi, 'Commander'),
  'delivery': ('Colis', Icons.inventory_2, 'Envoyer le colis'),
  'moving': ('Déménagement', Icons.chair_alt, 'Réserver le déménagement'),
  'freight': ('Fret', Icons.local_shipping, 'Réserver le camion'),
};

const cargoTypes = <String, String>{
  'general': 'Marchandises diverses',
  'fragile': 'Fragile',
  'palettes': 'Palettes',
  'materiaux': 'Matériaux de construction',
  'vehicule': 'Véhicule',
  'conteneur': 'Conteneur',
  'refrigere': 'Réfrigéré',
};

/// Résumé d'un chargement sur une ligne (« 12 m³ · 2 déménageurs · 3e étage »)
String cargoSummary(Map<String, dynamic>? c) {
  if (c == null) return '';
  final parts = <String>[
    if (c['weightKg'] != null) '${c['weightKg']} kg',
    if (c['volumeM3'] != null) '${c['volumeM3']} m³',
    if ((c['helpers'] ?? 0) > 0) '${c['helpers']} déménageur${c['helpers'] > 1 ? 's' : ''}',
    if ((c['floorsPickup'] ?? 0) > 0) 'départ ${c['floorsPickup']}e${c['elevatorPickup'] == true ? ' (ascenseur)' : ''}',
    if ((c['floorsDropoff'] ?? 0) > 0) 'arrivée ${c['floorsDropoff']}e${c['elevatorDropoff'] == true ? ' (ascenseur)' : ''}',
    if (c['cargoType'] != null && c['cargoType'] != 'general') cargoTypes[c['cargoType']] ?? c['cargoType'],
  ];
  return parts.join(' · ');
}

/// Formulaire du chargement (déménagement, fret). Renvoie null si annulé.
Future<Map<String, dynamic>?> showCargoSheet(BuildContext context, String service, [Map<String, dynamic>? initial]) {
  final moving = service == 'moving';
  final c = {...?initial};
  final desc = TextEditingController(text: c['description'] ?? '');
  final weight = TextEditingController(text: c['weightKg']?.toString() ?? '');
  final volume = TextEditingController(text: c['volumeM3']?.toString() ?? '');
  final value = TextEditingController(text: c['declaredValue']?.toString() ?? '');
  int helpers = c['helpers'] ?? (moving ? 2 : 0);
  int floorsP = c['floorsPickup'] ?? 0, floorsD = c['floorsDropoff'] ?? 0;
  bool elevP = c['elevatorPickup'] ?? false, elevD = c['elevatorDropoff'] ?? false;
  String type = c['cargoType'] ?? 'general';
  String? error;

  Widget stepper(String label, int v, int max, void Function(int) set) => Row(children: [
        Expanded(child: Text(label)),
        IconButton(onPressed: v > 0 ? () => set(v - 1) : null, icon: const Icon(Icons.remove_circle_outline)),
        Text('$v', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        IconButton(onPressed: v < max ? () => set(v + 1) : null, icon: const Icon(Icons.add_circle_outline)),
      ]);

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, set) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(ctx).viewInsets.bottom + 20),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(moving ? 'Votre déménagement' : 'Votre chargement', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text(moving ? 'Ces informations déterminent le véhicule et le prix.' : 'Le poids permet de proposer le bon camion.'),
            const SizedBox(height: 12),
            TextField(controller: desc, maxLines: 2, maxLength: 300,
                decoration: InputDecoration(labelText: 'Que faut-il transporter ?', hintText: moving ? 'Ex. : lit, armoire, frigo, 15 cartons' : 'Ex. : 400 sacs de ciment')),
            if (!moving)
              DropdownButtonFormField<String>(
                value: type,
                decoration: const InputDecoration(labelText: 'Type de marchandise'),
                items: [for (final e in cargoTypes.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => set(() => type = v!),
              ),
            Row(children: [
              Expanded(child: TextField(controller: weight, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: moving ? 'Poids (kg, facultatif)' : 'Poids (kg)'))),
              const SizedBox(width: 12),
              Expanded(child: TextField(controller: volume, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Volume (m³, facultatif)'))),
            ]),
            if (moving) ...[
              const SizedBox(height: 8),
              stepper('Déménageurs', helpers, 4, (v) => set(() => helpers = v)),
              stepper('Étage au départ', floorsP, 30, (v) => set(() => floorsP = v)),
              if (floorsP > 0) SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Ascenseur au départ'), value: elevP, onChanged: (v) => set(() => elevP = v)),
              stepper('Étage à l’arrivée', floorsD, 30, (v) => set(() => floorsD = v)),
              if (floorsD > 0) SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Ascenseur à l’arrivée'), value: elevD, onChanged: (v) => set(() => elevD = v)),
            ],
            TextField(controller: value, keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Valeur à assurer (facultatif)', helperText: 'Assurance facturée en pourcentage de cette valeur')),
            if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: TextStyle(color: Theme.of(ctx).colorScheme.error))),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: () {
                final kg = int.tryParse(weight.text.trim());
                final m3 = double.tryParse(volume.text.trim().replaceAll(',', '.'));
                final val = int.tryParse(value.text.trim().replaceAll(' ', ''));
                if (desc.text.trim().length < 3) return set(() => error = 'Décrivez ce qu’il faut transporter');
                if (!moving && kg == null) return set(() => error = 'Indiquez le poids approximatif');
                Navigator.pop(ctx, {
                  'description': desc.text.trim(),
                  if (!moving) 'cargoType': type,
                  if (kg != null) 'weightKg': kg,
                  if (m3 != null) 'volumeM3': m3,
                  if (moving) ...{'helpers': helpers, 'floorsPickup': floorsP, 'elevatorPickup': elevP, 'floorsDropoff': floorsD, 'elevatorDropoff': elevD},
                  if (val != null && val > 0) 'declaredValue': val,
                });
              },
              child: const Text('Voir les véhicules et les prix'),
            ),
          ]),
        ),
      ),
    ),
  );
}

/// Photo preuve (chargement au départ, livraison à l'arrivée), appareil photo uniquement
Future<bool> captureProof(BuildContext context, String rideId, String stage) async {
  final img = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600);
  if (img == null) return false;
  try {
    final req = http.MultipartRequest('POST', Uri.parse('${Env.apiUrl}/api/v1/rides/$rideId/proof'))
      ..headers.addAll({'Authorization': 'Bearer ${Api.I.accessToken}', 'X-Tenant': Env.tenantSlug})
      ..fields['stage'] = stage
      ..files.add(await http.MultipartFile.fromPath('file', img.path));
    final res = await http.Response.fromStream(await req.send());
    if (res.statusCode >= 300) {
      final body = res.body.isEmpty ? null : jsonDecode(utf8.decode(res.bodyBytes));
      if (context.mounted) toast(context, body is Map ? body['message'].toString() : 'Envoi impossible');
      return false;
    }
    if (context.mounted) toast(context, stage == 'pickup' ? 'Photo du chargement enregistrée ✔' : 'Photo de livraison enregistrée ✔');
    return true;
  } catch (_) {
    if (context.mounted) toast(context, 'Réseau indisponible, réessayez');
    return false;
  }
}

/// Icône du véhicule selon sa catégorie (carte, listes)
IconData vehicleIcon(String? code) => switch (code) {
      'moto' => Icons.two_wheeler,
      'tricycle' => Icons.electric_rickshaw,
      'fourgon' => Icons.airport_shuttle,
      final c? when c.startsWith('camion') || c.startsWith('porteur') || c.startsWith('semi') => Icons.local_shipping,
      _ => Icons.local_taxi,
    };
