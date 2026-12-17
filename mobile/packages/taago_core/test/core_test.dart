import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:taago_core/taago_core.dart';

/// Configuration de marque minimale, comme la renvoie GET /public/tenants/:slug/config.
Map<String, dynamic> configJson({List<Map<String, dynamic>> payments = const []}) => {
      'slug': 'demo-ml',
      'name': 'Démo',
      'currency': 'XOF',
      'phonePrefix': '+223',
      'branding': {'appName': 'Démo', 'primaryColor': 'pas-une-couleur'},
      'paymentMethods': payments,
      'cities': [
        {
          'id': 'c1',
          'name': 'Bamako',
          'center': {'lat': 12.64, 'lng': -8},
          'vehicleClasses': [
            {'code': 'moto', 'name': 'Moto'},
          ],
        },
      ],
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Montants', () {
    String plain(String s) => s.replaceAll(RegExp(r'\s'), ' ');

    test('francs CFA sans décimales, séparateur de milliers', () {
      expect(plain(formatMoney(1500, 'XOF')), '1 500 FCFA');
      expect(plain(formatMoney(0, 'XAF')), '0 FCFA');
    });

    test('devise à centimes', () {
      expect(plain(formatMoney(150050, 'EUR', 2)), '1 500,5 EUR');
    });
  });

  group('Résumé de chargement', () {
    test('rien à résumer', () {
      expect(cargoSummary(null), '');
      expect(cargoSummary({}), '');
    });

    test('déménagement complet, sans le type « marchandises diverses »', () {
      expect(
        cargoSummary({'weightKg': 500, 'helpers': 2, 'floorsPickup': 3, 'elevatorPickup': true, 'cargoType': 'fragile'}),
        '500 kg · 2 déménageurs · départ 3e (ascenseur) · Fragile',
      );
      expect(cargoSummary({'helpers': 1, 'cargoType': 'general'}), '1 déménageur');
    });
  });

  group('Statuts et dates', () {
    test('libellés connus, inconnus et absents', () {
      expect(statusLabel('delivered'), 'Livrée');
      expect(statusLabel('statut_inconnu'), 'statut_inconnu');
      expect(statusLabel(null), '');
    });

    test('date courte', () {
      expect(shortDate(null), '');
      expect(shortDate('pas une date'), 'pas une date');
      expect(shortDate('2026-12-13T14:05:00'), '13/12 à 14h05');
    });
  });

  group('Configuration de marque', () {
    test('valeurs par défaut quand le serveur ne les donne pas', () {
      final c = TenantConfig.fromJson(configJson());
      expect(c.defaultLocale, 'fr');
      expect(c.currencyDecimals, 0);
      expect(c.cities.single.classes.single.seats, 1);
      expect(c.features.delivery, isFalse);
      expect(c.mapTilesUrl, startsWith('https://'));
      expect(c.branding.primary, const Color(0xFF0E7C66));
    });

    test('couleur de marque valide, ou mal saisie sans planter', () {
      expect(Branding.fromJson({'primaryColor': '#112233'}).primary, const Color(0xFF112233));
      expect(Branding.fromJson({'primaryColor': '#zzzzzz'}).primary, const Color(0xFF0E7C66));
      expect(Branding.fromJson({'secondaryColor': 'rouge'}).secondary, const Color(0xFFF5B700));
      expect(Branding.fromJson({}).appName, 'Taago');
    });

    test('aucun moyen de paiement configuré : la liste est vide, sans erreur', () {
      expect(TenantConfig.fromJson(configJson()).paymentMethods, isEmpty);
      final c = TenantConfig.fromJson(configJson(payments: [
        {'method': 'orange_money', 'label': 'Orange Money'},
      ]));
      expect(c.paymentMethods.single.label, 'Orange Money');
    });
  });

  group('Traductions', () {
    tearDown(() => T.lang = 'fr');

    test('une clé absente d’une langue retombe sur le français, puis sur la clé', () {
      T.lang = 'xx';
      expect(T.t('cancel'), 'Annuler');
      expect(T.t('cle_inexistante'), 'cle_inexistante');
    });
  });

  group('Jetons de session', () {
    late MemoryTokenStore store;
    setUp(() {
      store = MemoryTokenStore();
      Api.store = store;
    });

    test('les anciens jetons en clair sont déplacés dans le stockage chiffré puis effacés', () async {
      SharedPreferences.setMockInitialValues({'access': 'a1', 'refresh': 'r1', 'config': '{}'});
      await Api.I.init();
      expect(Api.I.accessToken, 'a1');
      expect(store.values, {'access': 'a1', 'refresh': 'r1'});
      final p = await SharedPreferences.getInstance();
      expect(p.getString('access'), isNull);
      expect(p.getString('refresh'), isNull);
      expect(p.getString('config'), '{}');
    });

    test('un jeton déjà chiffré n’est pas écrasé par un ancien', () async {
      store.values['access'] = 'nouveau';
      SharedPreferences.setMockInitialValues({'access': 'ancien'});
      await Api.I.init();
      expect(Api.I.accessToken, 'nouveau');
    });

    test('enregistrement puis déconnexion', () async {
      SharedPreferences.setMockInitialValues({});
      await Api.I.saveTokens({'accessToken': 'a2', 'refreshToken': 'r2'});
      expect(store.values, {'access': 'a2', 'refresh': 'r2'});
      expect(Api.I.isLoggedIn, isTrue);
      await Api.I.logout();
      expect(store.values, isEmpty);
      expect(Api.I.isLoggedIn, isFalse);
      final p = await SharedPreferences.getInstance();
      expect(p.getString('access'), isNull);
    });
  });

  group('configuration Firebase à la compilation', () {
    test('absente, illisible ou incomplète : pas d’options (fichiers natifs ou pas de push)', () {
      expect(firebaseOptionsFrom(''), isNull);
      expect(firebaseOptionsFrom('pas du json'), isNull);
      expect(firebaseOptionsFrom('{"apiKey":"k","appId":"a","projectId":"p"}'), isNull);
      expect(firebaseOptionsFrom('{"apiKey":"","appId":"a","messagingSenderId":"1","projectId":"p"}'), isNull);
    });
    test('complète : options utilisées, identifiant iOS facultatif', () {
      final o = firebaseOptionsFrom('{"apiKey":"k","appId":"1:2:ios:3","messagingSenderId":"2","projectId":"taago","iosBundleId":"com.taago.passenger"}');
      expect(o, isNotNull);
      expect(o!.projectId, 'taago');
      expect(o.iosBundleId, 'com.taago.passenger');
      expect(firebaseOptionsFrom('{"apiKey":"k","appId":"a","messagingSenderId":"1","projectId":"p"}')!.iosBundleId, isNull);
    });
  });

  group('identification de l’app auprès de l’API', () {
    test('en-tête X-Client au format attendu par l’API (app/x.y.z (plateforme))', () {
      // même règle que backend/src/common/client-version.ts
      final format = RegExp(r'^(passenger|driver)/\d{1,4}\.\d{1,4}\.\d{1,4} \((android|ios)\)$');
      Api.clientApp = 'driver';
      expect(Api.clientHeaders['X-Client'], matches(format));
      expect(Api.clientHeaders['X-Client'], startsWith('driver/${Env.appVersion} '));
      Api.clientApp = 'passenger';
      expect(Api.clientHeaders['X-Client'], startsWith('passenger/'));
      expect(Api.clientHeaders['X-Tenant'], Env.tenantSlug);
    });

    testWidgets('version refusée (426) : écran « Mettez à jour », puis retour à l’app', (tester) async {
      Api.updateRequired.value = false;
      await tester.pumpWidget(MaterialApp(builder: (context, child) => UpdateRequiredGate(child: child!), home: const Text('accueil')));
      expect(find.text('accueil'), findsOneWidget);
      Api.updateRequired.value = true;
      await tester.pump();
      expect(find.text('Mettez à jour l\'application'), findsOneWidget);
      expect(find.text('accueil'), findsNothing);
      await tester.tap(find.text('Réessayer'));
      await tester.pump();
      expect(find.text('accueil'), findsOneWidget);
    });
  });
}
