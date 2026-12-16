import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';
import 'driver_join_screen.dart';
import 'history_screen.dart';
import 'merchant_screen.dart';
import 'my_shop_screen.dart';
import 'vitrine_screen.dart';
import 'partner_screen.dart';
import 'profile_screen.dart';
import 'referral_screen.dart';
import 'services_screen.dart';

/// Fiabilité du client (« Top ! Peu d'annulations »), telle que renvoyée par GET /rides/reliability
class ReliabilityInfo {
  final String level, label, hint;
  final int cancelPct;
  const ReliabilityInfo({required this.level, required this.label, required this.hint, required this.cancelPct});
  factory ReliabilityInfo.fromJson(Map<String, dynamic> j) =>
      ReliabilityInfo(level: j['level'] ?? 'new', label: j['label'] ?? '', hint: j['hint'] ?? '', cancelPct: (j['cancelPct'] as num?)?.toInt() ?? 0);
}

/// Page « Mon compte » : en-tête, raccourcis, puis les rubriques groupées (sans état : testée en image)
class AccountView extends StatelessWidget {
  final Branding branding;
  final String? name;
  final String phone;
  final ReliabilityInfo? reliability;
  final bool cashOnDelivery;
  /// Le compte tient un restaurant ou une boutique de la vitrine
  final bool hasShop;
  /// Vitrine ouverte dans la marque : « Mes commandes » de repas et de boutiques
  final bool vitrine;
  final ValueChanged<String> onOpen;
  const AccountView({super.key, required this.branding, required this.phone, required this.onOpen, this.name, this.reliability, this.cashOnDelivery = false, this.hasShop = false, this.vitrine = false});

  @override
  Widget build(BuildContext context) {
    final accent = branding.primary;
    final display = (name ?? '').trim();
    return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
      // ---- en-tête : avatar, nom, téléphone
      InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: () => onOpen('profile'),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: Column(children: [
            CircleAvatar(
              radius: 38,
              backgroundColor: accent.withValues(alpha: .18),
              child: Text(display.isEmpty ? '?' : display.characters.first.toUpperCase(), style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900, color: accent)),
            ),
            const SizedBox(height: 10),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Flexible(child: Text(display.isEmpty ? 'Complétez votre profil' : display, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900))),
              const SizedBox(width: 4),
              const Icon(Icons.chevron_right, color: Palette.muted),
            ]),
            Text(phone, style: const TextStyle(color: Palette.muted)),
          ]),
        ),
      ),
      const SizedBox(height: 8),
      // ---- raccourcis
      // libellés traduits (tr) comme dans l'ancien menu ; chaque raccourci prend un quart de la largeur
      Row(children: [
        Expanded(child: _Shortcut(icon: Icons.history, label: tr('history'), onTap: () => onOpen('history'))),
        Expanded(child: _Shortcut(icon: Icons.support_agent, label: tr('support'), onTap: () => onOpen('support'))),
        Expanded(child: _Shortcut(icon: Icons.apps, label: 'Services', onTap: () => onOpen('services'))),
        Expanded(child: _Shortcut(icon: Icons.settings, label: tr('profile'), onTap: () => onOpen('profile'))),
      ]),
      const SizedBox(height: 16),
      _Group(children: [
        _Item(icon: Icons.card_giftcard, title: 'Réductions et parrainage', subtitle: 'Invitez un ami, gagnez du crédit', onTap: () => onOpen('referral')),
        if (vitrine) _Item(icon: Icons.receipt_long, title: 'Mes commandes', subtitle: 'Repas et boutiques', onTap: () => onOpen('shopOrders')),
        if (hasShop) _Item(icon: Icons.restaurant_menu, title: 'Mon commerce', subtitle: 'Commandes, menu, horaires', onTap: () => onOpen('shop')),
        if (cashOnDelivery) _Item(icon: Icons.storefront, title: 'Paiement à la livraison', subtitle: 'Mon solde commerçant', onTap: () => onOpen('merchant')),
      ]),
      const SizedBox(height: 12),
      _Group(children: [
        _Item(icon: Icons.drive_eta, title: 'Travaillez comme chauffeur', subtitle: 'Taxi, moto, livraison ou camion', onTap: () => onOpen('driver')),
        _Item(icon: Icons.handshake, title: 'Devenir partenaire', subtitle: 'Point relais, vendeur, parc, ligne, école…', onTap: () => onOpen('partner')),
        _Item(icon: Icons.shield_outlined, title: 'Sécurité', subtitle: 'Contact d’urgence prévenu en cas de SOS', onTap: () => onOpen('profile')),
        if (reliability != null) _ReliabilityItem(info: reliability!),
      ]),
      const SizedBox(height: 12),
      _Group(children: [
        _Item(icon: Icons.info_outline, title: 'Informations', subtitle: 'Conditions, confidentialité, compte', onTap: () => onOpen('about')),
        _Item(icon: Icons.logout, title: tr('logout'), onTap: () => onOpen('logout')),
      ]),
    ]);
  }
}

class _Shortcut extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  const _Shortcut({required this.icon, required this.label, required this.onTap});
  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: label,
        child: InkWell(
          borderRadius: BorderRadius.circular(40),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: Column(children: [
              Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(color: Palette.surface, shape: BoxShape.circle, border: Border.all(color: Palette.line)),
                child: Icon(icon, size: 26),
              ),
              const SizedBox(height: 6),
              FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
            ]),
          ),
        ),
      );
}

class _Group extends StatelessWidget {
  final List<Widget> children;
  const _Group({required this.children});
  @override
  // Material (et non un simple fond) : l'effet du toucher des rubriques reste visible
  Widget build(BuildContext context) => Material(
        // cartes blanches sur le fond gris clair de la page
        color: Palette.surface,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: const BorderSide(color: Palette.line)),
        child: Column(children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) const Divider(height: 1, indent: 60, color: Palette.line),
            children[i],
          ],
        ]),
      );
}

class _Item extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback onTap;
  const _Item({required this.icon, required this.title, required this.onTap, this.subtitle});
  @override
  Widget build(BuildContext context) => ListTile(
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        leading: Icon(icon, size: 26),
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        subtitle: subtitle == null ? null : Text(subtitle!, style: const TextStyle(color: Palette.muted)),
        trailing: const Icon(Icons.chevron_right, color: Palette.muted),
        onTap: onTap,
      );
}

/// « Top ! Peu d'annulations » : anneau vert, orange ou rouge, et ce que cela change
class _ReliabilityItem extends StatelessWidget {
  final ReliabilityInfo info;
  const _ReliabilityItem({required this.info});
  @override
  Widget build(BuildContext context) {
    final color = switch (info.level) { 'top' => Palette.ok, 'ok' => Palette.sun, 'low' => Palette.danger, _ => Palette.muted };
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      leading: SizedBox(
        width: 26,
        height: 26,
        child: CircularProgressIndicator(value: info.level == 'new' ? 0 : (100 - info.cancelPct) / 100, strokeWidth: 4, color: color, backgroundColor: Palette.line),
      ),
      title: Text(info.label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
      subtitle: Text(info.hint, style: const TextStyle(color: Palette.muted)),
    );
  }
}

/// Écran « Mon compte » : charge le profil et la fiabilité, puis ouvre chaque rubrique
class AccountScreen extends StatefulWidget {
  final TenantConfig config;
  const AccountScreen({super.key, required this.config});
  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  String? _name;
  String _phone = '';
  ReliabilityInfo? _reliability;
  bool _hasShop = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final u = Map<String, dynamic>.from(await Api.I.get('/auth/me'));
      if (!mounted) return;
      setState(() {
        _name = [u['firstName'], u['lastName']].where((x) => x != null && '$x'.isNotEmpty).join(' ');
        _phone = u['phone'] ?? '';
      });
    } catch (_) {/* hors ligne : l'en-tête reste vide */}
    try {
      final r = Map<String, dynamic>.from(await Api.I.get('/rides/reliability'));
      if (mounted) setState(() => _reliability = ReliabilityInfo.fromJson(r));
    } catch (_) {/* indicateur facultatif */}
    try {
      final shops = await Api.I.get('/me/shops') as List<dynamic>;
      if (mounted) setState(() => _hasShop = shops.isNotEmpty);
    } catch (_) {/* rubrique facultative */}
  }

  void _open(String key) {
    final c = widget.config;
    Widget? page;
    switch (key) {
      case 'history':
        page = HistoryScreen(config: c);
      case 'services':
        page = ServicesScreen(config: c);
      case 'profile':
        page = const ProfileScreen();
      case 'referral':
        page = ReferralScreen(config: c);
      case 'merchant':
        page = MerchantScreen(config: c);
      case 'shop':
        page = MyShopScreen(config: c);
      case 'shopOrders':
        page = MyShopOrdersScreen(config: c);
      case 'partner':
        page = PartnerScreen(config: c);
      case 'driver':
        page = DriverJoinScreen(config: c, phone: _phone);
      case 'support':
        openWhatsapp(c.supportWhatsapp ?? c.supportPhone);
      case 'about':
        page = Scaffold(appBar: AppBar(title: const Text('Informations')), body: ListView(children: const [AccountActions()]));
      case 'logout':
        Realtime.I.disconnect();
        Api.I.logout();
        Navigator.of(context).popUntil((r) => r.isFirst);
    }
    if (page != null) Navigator.push(context, MaterialPageRoute(builder: (_) => page!)).then((_) => _load());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mon compte')),
        body: AccountView(
          branding: widget.config.branding,
          name: _name,
          phone: _phone,
          reliability: _reliability,
          cashOnDelivery: widget.config.features.cashOnDelivery,
          hasShop: _hasShop,
          vitrine: widget.config.features.restaurants || widget.config.features.shops,
          onOpen: _open,
        ),
      );
}
