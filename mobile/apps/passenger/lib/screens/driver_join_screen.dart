import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// « Travaillez comme chauffeur » : ce qu'il faut, puis l'app chauffeur (ouverte si elle est
/// installée, sinon téléchargée). Le même numéro sert dans les deux apps.
class DriverJoinView extends StatelessWidget {
  final Branding branding;
  final String phone;
  final VoidCallback onOpenApp;
  final VoidCallback onSupport;
  const DriverJoinView({super.key, required this.branding, required this.phone, required this.onOpenApp, required this.onSupport});

  static const _steps = [
    (Icons.download, 'Installez l’app chauffeur', 'Elle reçoit les courses, guide jusqu’au client et suit vos gains.'),
    (Icons.phone_android, 'Connectez-vous avec le même numéro', 'Votre compte client reste actif : vous pourrez toujours commander.'),
    (Icons.assignment_ind, 'Complétez « Mon dossier »', 'Pièce d’identité, permis, carte grise, assurance et photo.'),
    (Icons.verified_user, 'L’équipe vérifie votre dossier', 'Vous êtes prévenu par SMS dès qu’il est validé, puis vous passez en ligne.'),
  ];

  static const _needs = [
    'Un permis valide de la bonne catégorie (C ou CE pour les camions)',
    'Un véhicule assuré et en bon état',
    'Un téléphone Android avec GPS et internet',
  ];

  @override
  Widget build(BuildContext context) {
    final accent = branding.primary;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 32), children: [
      Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(gradient: brandGradient(branding), borderRadius: BorderRadius.circular(24)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.drive_eta, color: Colors.black, size: 36),
          const SizedBox(height: 10),
          Text('Gagnez de l’argent avec ${branding.appName}', style: const TextStyle(color: Colors.black, fontSize: 22, fontWeight: FontWeight.w900)),
          const SizedBox(height: 4),
          const Text('Taxi, moto, livraison de colis ou camion : travaillez quand vous voulez.', style: TextStyle(color: Colors.black87)),
        ]),
      ),
      const SizedBox(height: 20),
      const Text('Comment ça marche', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
      const SizedBox(height: 8),
      for (var i = 0; i < _steps.length; i++)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: CircleAvatar(backgroundColor: accent.withValues(alpha: .18), child: Text('${i + 1}', style: TextStyle(color: accent, fontWeight: FontWeight.w900))),
          title: Text(_steps[i].$2, style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(_steps[i].$3, style: const TextStyle(color: Palette.muted)),
        ),
      const SizedBox(height: 12),
      const Text('Ce qu’il vous faut', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
      const SizedBox(height: 6),
      for (final n in _needs)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.check_circle, color: accent, size: 20),
            const SizedBox(width: 8),
            Expanded(child: Text(n)),
          ]),
        ),
      const SizedBox(height: 24),
      GradientButton(branding: branding, icon: Icons.open_in_new, label: 'Ouvrir l’app chauffeur', onPressed: onOpenApp),
      const SizedBox(height: 8),
      if (phone.isNotEmpty) Text('Connectez-vous avec le $phone', textAlign: TextAlign.center, style: const TextStyle(color: Palette.muted)),
      TextButton.icon(onPressed: onSupport, icon: const Icon(Icons.support_agent), label: const Text('Une question ? Écrivez au support')),
    ]);
  }
}

class DriverJoinScreen extends StatelessWidget {
  final TenantConfig config;
  final String phone;
  const DriverJoinScreen({super.key, required this.config, required this.phone});

  /// App chauffeur installée : on l'ouvre ; sinon la page de téléchargement de la marque ; sinon le support
  Future<void> _openApp(BuildContext context) async {
    try {
      if (await launchUrl(Uri.parse('${Env.driverScheme}://open'), mode: LaunchMode.externalApplication)) return;
    } catch (_) {/* app chauffeur absente */}
    final url = config.branding.driverAppUrl;
    if (url != null && url.startsWith('https://')) {
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
      return;
    }
    if (context.mounted) toast(context, 'Demandez le lien de l’app chauffeur au support');
    await openWhatsapp(config.supportWhatsapp ?? config.supportPhone);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Travaillez comme chauffeur')),
        body: DriverJoinView(
          branding: config.branding,
          phone: phone,
          onOpenApp: () => _openApp(context),
          onSupport: () => openWhatsapp(config.supportWhatsapp ?? config.supportPhone),
        ),
      );
}
