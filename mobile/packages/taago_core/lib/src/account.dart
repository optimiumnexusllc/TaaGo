import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'api.dart';
import 'realtime.dart';
import 'theme.dart';
import 'trust.dart';
import 'widgets.dart';

/// Actions de compte communes aux deux apps (exigées par Apple et Google).
class AccountActions extends StatelessWidget {
  /// true dans l'app chauffeur (motifs de contestation propres aux chauffeurs)
  final bool driver;
  const AccountActions({super.key, this.driver = false});

  Future<void> _logoutEverywhere(BuildContext context) async {
    try {
      await Api.I.post('/auth/logout');
    } catch (_) {}
    Realtime.I.disconnect();
    await Api.I.logout();
    if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
  }

  Future<void> _delete(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Supprimer votre compte ?'),
        content: const Text('Vos données personnelles seront effacées définitivement. L’historique de vos courses est conservé de façon anonyme pour nos obligations légales.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: Palette.danger, foregroundColor: Colors.white), onPressed: () => Navigator.pop(ctx, true), child: const Text('Supprimer')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.I.delete('/auth/me');
      Realtime.I.disconnect();
      await Api.I.logout();
      if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    } catch (e) {
      if (context.mounted) toast(context, e.toString());
    }
  }

  /// Droit d'accès : toutes les données détenues sur la personne, en JSON lisible
  Future<void> _export(BuildContext context) async {
    try {
      final data = await Api.I.get('/me/export');
      final json = const JsonEncoder.withIndent('  ').convert(data);
      if (!context.mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Mes données'),
          content: Text('${(data['rides'] as List).length} courses, ${(data['payments'] as List).length} paiements, '
              '${(data['messages'] as List).length} messages, ${(data['disputes'] as List).length} contestations.\n\n'
              'Copiez l’export complet pour le conserver ou l’envoyer.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Fermer')),
            FilledButton(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: json));
                if (ctx.mounted) Navigator.pop(ctx);
                if (context.mounted) toast(context, 'Export copié ✔');
              },
              child: const Text('Copier l’export'),
            ),
          ],
        ),
      );
    } catch (e) {
      if (context.mounted) toast(context, e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final cfg = Api.I.config;
    final legal = [
      if (cfg?.legalName != null) 'Opéré par ${cfg!.legalName}',
      if (cfg?.operatorLicenseRef != null) 'Autorisation n° ${cfg!.operatorLicenseRef}',
      if (cfg?.dataRegion != null) 'Données hébergées : ${cfg!.dataRegion}',
    ];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Divider(height: 32),
        ListTile(leading: const Icon(Icons.download_rounded), title: const Text('Télécharger mes données'), onTap: () => _export(context)),
        ListTile(leading: const Icon(Icons.gavel_rounded), title: const Text('Contester une course ou des frais'), onTap: () => openDispute(context, driver: driver)),
        ListTile(leading: const Icon(Icons.devices), title: const Text('Se déconnecter de tous les appareils'), onTap: () => _logoutEverywhere(context)),
        ListTile(
          leading: const Icon(Icons.delete_forever, color: Palette.danger),
          title: const Text('Supprimer mon compte', style: TextStyle(color: Palette.danger)),
          onTap: () => _delete(context),
        ),
        if (legal.isNotEmpty) Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 0), child: Text(legal.join(' · '), style: const TextStyle(fontSize: 11.5, color: Palette.muted))),
      ]);
  }
}
