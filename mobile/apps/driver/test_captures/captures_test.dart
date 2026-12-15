// Captures d'écran de l'app chauffeur, produites dans la CI :
//   flutter test --update-goldens test_captures
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:taago_core/taago_core.dart';
import 'package:taago_driver/widgets/dashboard.dart';
import 'fonts.dart';

final _brand = Branding.fromJson({'appName': 'TaaGo', 'primaryColor': '#00C389', 'secondaryColor': '#F5B700'});

void main() {
  setUpAll(loadCaptureFonts);

  testWidgets('bandeau du chauffeur : priorité, gains, courses', (tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: brandTheme(_brand),
      home: Scaffold(
        appBar: AppBar(title: const Text('En ligne')),
        body: Container(
          color: Palette.night2,
          padding: const EdgeInsets.all(12),
          child: Column(children: [
            DriverDashboard(branding: _brand, online: true, priorityPoints: 6, todayEarnings: 18500, todayRides: 7, currency: 'XOF', onPriority: () {}, onEarnings: () {}),
            const SizedBox(height: 12),
            DriverDashboard(branding: _brand, online: false, priorityPoints: -3, todayEarnings: 0, todayRides: 0, currency: 'XOF', onPriority: () {}, onEarnings: () {}),
          ]),
        ),
      ),
    ));
    await tester.pump(const Duration(milliseconds: 300));
    await expectLater(find.byType(MaterialApp), matchesGoldenFile('captures/chauffeur-bandeau.png'));
  });
}
