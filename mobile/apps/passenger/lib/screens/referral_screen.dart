import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';
import 'package:taago_core/taago_core.dart';

class ReferralScreen extends StatelessWidget {
  final TenantConfig config;
  const ReferralScreen({super.key, required this.config});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Parrainer un ami')),
        body: FutureBuilder(
          future: Api.I.get('/me/referral'),
          builder: (ctx, snap) {
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final r = snap.data as Map;
            return ListView(padding: const EdgeInsets.all(20), children: [
              Icon(Icons.card_giftcard, size: 72, color: config.branding.primary),
              const SizedBox(height: 12),
              Text(r['rule'], textAlign: TextAlign.center, style: const TextStyle(fontSize: 16)),
              const SizedBox(height: 20),
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(color: config.branding.secondary.withValues(alpha: .2), borderRadius: BorderRadius.circular(14)),
                child: Text(r['code'], textAlign: TextAlign.center, style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w900, letterSpacing: 6)),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: () => SharePlus.instance.share(ShareParams(text: 'Essaie ${config.branding.appName} pour tes trajets ! Utilise mon code ${r['code']} à l’inscription.')),
                icon: const Icon(Icons.share),
                label: const Text('Partager mon code'),
              ),
              const SizedBox(height: 20),
              ListTile(title: const Text('Amis invités'), trailing: Text('${r['invited']}')),
              ListTile(title: const Text('Récompenses obtenues'), trailing: Text('${r['rewarded']}')),
              ListTile(title: const Text('Mon crédit'), subtitle: const Text('Déduit automatiquement de votre prochaine course'), trailing: Text(formatMoney(r['credit'], r['currency']), style: const TextStyle(fontWeight: FontWeight.w800))),
            ]);
          },
        ),
      );
}
