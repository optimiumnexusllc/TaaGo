import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'api.dart';

/// Écran « Mettez à jour l'application », affiché par-dessus l'app dès que l'API refuse
/// sa version (réponse 426). À placer dans `MaterialApp.builder` :
///   builder: (context, child) => UpdateRequiredGate(child: child!)
/// La session n'est pas fermée : après la mise à jour, l'utilisateur retrouve son compte.
class UpdateRequiredGate extends StatelessWidget {
  final Widget child;
  const UpdateRequiredGate({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: Api.updateRequired,
      builder: (context, required, _) => required ? const _UpdateRequiredScreen() : child,
    );
  }
}

class _UpdateRequiredScreen extends StatelessWidget {
  const _UpdateRequiredScreen();

  String? get _storeUrl {
    final b = Api.I.config?.branding;
    return Api.clientApp == 'driver' ? b?.driverAppUrl : b?.passengerAppUrl;
  }

  @override
  Widget build(BuildContext context) {
    final url = _storeUrl;
    final theme = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Icon(Icons.system_update, size: 72, color: theme.colorScheme.primary, semanticLabel: 'Mise à jour'),
              const SizedBox(height: 20),
              Text('Mettez à jour l\'application', textAlign: TextAlign.center, style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
              const SizedBox(height: 12),
              Text(
                'Cette version n\'est plus acceptée. Installez la dernière version pour continuer : votre compte et vos courses sont conservés.',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyLarge,
              ),
              const SizedBox(height: 28),
              if (url != null)
                SizedBox(
                  height: 52,
                  child: FilledButton.icon(
                    icon: const Icon(Icons.download),
                    label: const Text('Mettre à jour'),
                    onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
                  ),
                )
              else
                Text('Ouvrez Google Play ou l\'App Store pour mettre l\'application à jour.', textAlign: TextAlign.center, style: theme.textTheme.bodyMedium),
              const SizedBox(height: 12),
              TextButton(
                // après une mise à jour du serveur qui assouplit la règle, on peut réessayer sans réinstaller
                onPressed: () => Api.updateRequired.value = false,
                child: const Text('Réessayer'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
