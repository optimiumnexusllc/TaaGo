import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// Une tuile de service de l'accueil : Course, Livraison, Déménagement, Fret, Services…
class ServiceTileData {
  final String key;
  final String label;
  final IconData icon;

  /// Ligne courte sous le nom, par exemple « à partir de 4 min »
  final String? subtitle;
  const ServiceTileData(this.key, this.label, this.icon, {this.subtitle});
}

/// Accueil façon « super-app » : deux grandes tuiles (les services les plus demandés), puis une rangée de petites.
class ServiceTiles extends StatelessWidget {
  final List<ServiceTileData> tiles;
  final String? selected;
  final ValueChanged<String> onTap;
  final Color accent;
  const ServiceTiles({super.key, required this.tiles, required this.onTap, required this.accent, this.selected});

  @override
  Widget build(BuildContext context) {
    final big = tiles.take(2).toList();
    final small = tiles.skip(2).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        for (var i = 0; i < big.length; i++) ...[
          if (i > 0) const SizedBox(width: 10),
          Expanded(child: _BigTile(data: big[i], selected: big[i].key == selected, accent: accent, onTap: () => onTap(big[i].key))),
        ],
      ]),
      if (small.isNotEmpty) ...[
        const SizedBox(height: 10),
        SizedBox(
          height: 86,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: small.length,
            separatorBuilder: (_, __) => const SizedBox(width: 10),
            itemBuilder: (_, i) => _SmallTile(data: small[i], selected: small[i].key == selected, accent: accent, onTap: () => onTap(small[i].key)),
          ),
        ),
      ],
    ]);
  }
}

class _BigTile extends StatelessWidget {
  final ServiceTileData data;
  final bool selected;
  final Color accent;
  final VoidCallback onTap;
  const _BigTile({required this.data, required this.selected, required this.accent, required this.onTap});

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        label: [data.label, if (data.subtitle != null) data.subtitle!].join(', '),
        child: Material(
          color: selected ? accent.withValues(alpha: .18) : Palette.night2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: BorderSide(color: selected ? accent : Palette.line, width: selected ? 1.5 : 1)),
          child: InkWell(
            borderRadius: BorderRadius.circular(20),
            onTap: onTap,
            // icône en haut, texte sur toute la largeur dessous : « à partir de 4 min » reste lisible
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(color: accent.withValues(alpha: .16), borderRadius: BorderRadius.circular(12)),
                  child: Icon(data.icon, color: accent, size: 24),
                ),
                const SizedBox(height: 8),
                Text(data.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                Text(data.subtitle ?? ' ', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 12.5)),
              ]),
            ),
          ),
        ),
      );
}

class _SmallTile extends StatelessWidget {
  final ServiceTileData data;
  final bool selected;
  final Color accent;
  final VoidCallback onTap;
  const _SmallTile({required this.data, required this.selected, required this.accent, required this.onTap});

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        label: data.label,
        child: SizedBox(
          width: 88,
          child: InkWell(
            borderRadius: BorderRadius.circular(18),
            onTap: onTap,
            child: Column(children: [
              Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(
                  color: selected ? accent.withValues(alpha: .18) : Palette.night2,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: selected ? accent : Palette.line),
                ),
                child: Icon(data.icon, color: selected ? accent : Palette.ink, size: 26),
              ),
              const SizedBox(height: 6),
              // le libellé rétrécit plutôt que d'être coupé (« Déménagement »)
              FittedBox(fit: BoxFit.scaleDown, child: Text(data.label, maxLines: 1, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600))),
            ]),
          ),
        ),
      );
}

/// Grande barre « Où allons-nous ? » : la question principale de l'accueil
class WhereToBar extends StatelessWidget {
  final String label;
  final VoidCallback onTap;
  final Color accent;
  final IconData icon;
  const WhereToBar({super.key, required this.label, required this.onTap, required this.accent, this.icon = Icons.local_taxi});

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: label,
        child: Material(
          color: Palette.night2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: const BorderSide(color: Palette.line)),
          child: InkWell(
            borderRadius: BorderRadius.circular(22),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
              child: Row(children: [
                Icon(icon, color: accent),
                const SizedBox(width: 12),
                Expanded(child: Text(label, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800))),
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(color: accent, shape: BoxShape.circle),
                  // flèche foncée sur une couleur claire, blanche sur une couleur foncée
                  child: Icon(Icons.arrow_forward, color: accent.computeLuminance() > .45 ? Palette.deep : Colors.white, size: 20),
                ),
              ]),
            ),
          ),
        ),
      );
}

/// Ligne d'un lieu (favori, destination fréquente) : icône, nom, adresse
class PlaceRow extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback onTap;
  const PlaceRow({super.key, required this.icon, required this.title, required this.onTap, this.subtitle});

  @override
  Widget build(BuildContext context) => InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(color: Palette.night2, borderRadius: BorderRadius.circular(14), border: Border.all(color: Palette.line)),
              child: Icon(icon, color: Palette.muted, size: 22),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15.5)),
                if (subtitle != null && subtitle!.isNotEmpty) Text(subtitle!, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 13)),
              ]),
            ),
          ]),
        ),
      );
}
