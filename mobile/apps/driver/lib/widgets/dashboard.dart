import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// Bandeau du chauffeur en haut de l'écran : priorité, gains et courses du jour.
/// Sans état : alimenté par GET /driver/me/priority et GET /driver/earnings?days=1 (testé en image).
class DriverDashboard extends StatelessWidget {
  final Branding branding;
  final bool online;
  final int? priorityPoints;
  final int todayEarnings;
  final int todayRides;
  final String currency;
  final VoidCallback onPriority;
  final VoidCallback onEarnings;
  const DriverDashboard({
    super.key,
    required this.branding,
    required this.online,
    required this.todayEarnings,
    required this.todayRides,
    required this.currency,
    required this.onPriority,
    required this.onEarnings,
    this.priorityPoints,
  });

  @override
  Widget build(BuildContext context) {
    final p = priorityPoints;
    final pColor = p == null ? Palette.muted : p > 0 ? Palette.ok : p < 0 ? Palette.danger : Palette.ink;
    // Material (et non un simple fond) : l'effet du toucher reste visible
    return Material(
      color: Palette.surface.withValues(alpha: .94),
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: BorderSide(color: online ? branding.primary.withValues(alpha: .6) : Palette.line)),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
        child: Row(children: [
        _Stat(
          icon: Icons.bolt,
          color: pColor,
          value: p == null ? '—' : '${p > 0 ? '+' : ''}$p',
          label: 'Priorité',
          onTap: onPriority,
        ),
        const _Sep(),
        // montant en texte foncé (lisible sur blanc), l'icône garde la couleur de la marque
        _Stat(icon: Icons.payments, color: Palette.ink, iconColor: branding.primary, value: formatMoney(todayEarnings, currency), label: 'Gagné aujourd’hui', onTap: onEarnings, flex: 2),
        const _Sep(),
        _Stat(icon: Icons.local_taxi, color: Palette.ink, value: '$todayRides', label: todayRides > 1 ? 'Courses' : 'Course', onTap: onEarnings),
        ]),
      ),
    );
  }
}

class _Sep extends StatelessWidget {
  const _Sep();
  @override
  Widget build(BuildContext context) => Container(width: 1, height: 34, color: Palette.line);
}

class _Stat extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String value;
  final String label;
  final VoidCallback onTap;
  final int flex;
  /// Couleur de l'icône quand elle diffère de celle du chiffre
  final Color? iconColor;
  const _Stat({required this.icon, required this.color, required this.value, required this.label, required this.onTap, this.flex = 1, this.iconColor});

  @override
  Widget build(BuildContext context) => Expanded(
        flex: flex,
        child: Semantics(
          button: true,
          label: '$label : $value',
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 6),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Icon(icon, color: iconColor ?? color, size: 18),
                  const SizedBox(width: 4),
                  Flexible(child: Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: color))),
                ]),
                Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 12)),
              ]),
            ),
          ),
        ),
      );
}
