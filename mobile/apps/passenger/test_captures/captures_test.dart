// Captures d'écran de l'app client, produites dans la CI :
//   flutter test --update-goldens test_captures
// Les images (test_captures/captures/*.png) servent au README et à la relecture des interfaces.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:taago_core/taago_core.dart';
import 'package:taago_passenger/screens/account_screen.dart';
import 'package:taago_passenger/screens/driver_join_screen.dart';
import 'package:taago_passenger/screens/vitrine_screen.dart';
import 'package:taago_passenger/widgets/home_widgets.dart';
import 'fonts.dart';

final _brand = Branding.fromJson({'appName': 'TaaGo', 'primaryColor': '#00C389', 'secondaryColor': '#F5B700'});

Future<void> _shot(WidgetTester tester, String name, Widget body, {String? title}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: brandTheme(_brand),
    home: Scaffold(appBar: title == null ? null : AppBar(title: Text(title)), body: body),
  ));
  await tester.pump(const Duration(milliseconds: 600));
  await expectLater(find.byType(MaterialApp), matchesGoldenFile('captures/$name.png'));
}

void main() {
  setUpAll(loadCaptureFonts);

  testWidgets('accueil : services, « Où allons-nous ? », lieux', (tester) async {
    await _shot(
      tester,
      'client-accueil',
      Align(
        alignment: Alignment.bottomCenter,
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          decoration: const BoxDecoration(color: Palette.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            ServiceTiles(
              accent: _brand.primary,
              selected: 'ride',
              onTap: (_) {},
              tiles: const [
                ServiceTileData('ride', 'Course', Icons.local_taxi, subtitle: 'à partir de 4 min'),
                ServiceTileData('delivery', 'Livraison', Icons.inventory_2, subtitle: 'Colis en ville'),
                ServiceTileData('food', 'Repas', Icons.restaurant, subtitle: 'Livrés chez vous'),
                ServiceTileData('shops', 'Boutiques', Icons.storefront, subtitle: 'Du quartier'),
                ServiceTileData('moving', 'Déménagement', Icons.chair_alt),
                ServiceTileData('freight', 'Fret', Icons.local_shipping),
                ServiceTileData('more', 'Plus', Icons.apps),
              ],
            ),
            const SizedBox(height: 12),
            WhereToBar(label: 'Où allons-nous ?', onTap: () {}, accent: _brand.primary),
            const SizedBox(height: 4),
            PlaceRow(icon: Icons.home, title: 'Maison', subtitle: 'Hamdallaye ACI 2000, Bamako', onTap: () {}),
            PlaceRow(icon: Icons.work, title: 'Travail', subtitle: 'Avenue de l’Indépendance, Bamako', onTap: () {}),
            PlaceRow(icon: Icons.history, title: 'Grand marché', subtitle: 'Grand marché, Bamako', onTap: () {}),
          ]),
        ),
      ),
    );
  });

  testWidgets('mon compte', (tester) async {
    await _shot(
      tester,
      'client-mon-compte',
      AccountView(
        branding: _brand,
        name: 'Awa Traoré',
        phone: '+223 76 12 34 56',
        cashOnDelivery: true,
        hasShop: true,
        vitrine: true,
        reliability: const ReliabilityInfo(level: 'top', label: 'Top ! Peu d’annulations', hint: 'Impacte la vitesse de recherche : vos courses partent sans attendre', cancelPct: 4),
        onOpen: (_) {},
      ),
      title: 'Mon compte',
    );
  });

  testWidgets('travaillez comme chauffeur', (tester) async {
    await _shot(
      tester,
      'client-travaillez-comme-chauffeur',
      DriverJoinView(branding: _brand, phone: '+223 76 12 34 56', onOpenApp: () {}, onSupport: () {}),
      title: 'Travaillez comme chauffeur',
    );
  });

  testWidgets('vitrine des restaurants', (tester) async {
    Map<String, dynamic> shop(String name, String category, double km, int prep, {bool open = true, String? opensAt}) =>
        {'id': name, 'name': name, 'category': category, 'distanceKm': km, 'prepMinutes': prep, 'openNow': open, 'opensAt': opensAt, 'imageUrl': null};
    await _shot(
      tester,
      'client-vitrine-restaurants',
      ListView(padding: const EdgeInsets.all(12), children: [
        const TextField(decoration: InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Un plat, un restaurant (ex. brochettes)')),
        const SizedBox(height: 8),
        for (final s in [
          shop('Maquis Badala', 'grillades', 1.2, 20),
          shop('Chez Tantie Awa', 'plats du jour', 2.4, 25),
          shop('Dibiterie de l’ACI', 'dibiterie', 3.1, 15),
          shop('Fast-food Hippodrome', 'fast-food', 3.8, 15),
          shop('Restaurant Le Djoliba', 'cuisine malienne', 5.0, 30, open: false, opensAt: 'à 18:00'),
        ])
          ShopCard(shop: s, food: true, onTap: () {}),
      ]),
      title: 'Repas livrés',
    );
  });

  testWidgets('plat : options et quantité', (tester) async {
    await _shot(
      tester,
      'client-plat-options',
      Align(
        alignment: Alignment.bottomCenter,
        child: Material(
          color: Palette.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
          child: OptionsSheet(currency: 'XOF', product: const {
            'id': 'riz',
            'name': 'Riz gras',
            'price': 1500,
            'options': [
              {'id': 't', 'name': 'Taille', 'required': true, 'multiple': false, 'choices': [{'id': 'p', 'name': 'Petit', 'price': 0}, {'id': 'g', 'name': 'Grand', 'price': 500}]},
              {'id': 's', 'name': 'Suppléments', 'required': false, 'multiple': true, 'choices': [{'id': 'v', 'name': 'Viande', 'price': 500}, {'id': 'o', 'name': 'Œuf', 'price': 200}]},
            ],
          }),
        ),
      ),
    );
  });
}
