import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:taago_core/taago_core.dart';

final branding = Branding.fromJson({'appName': 'Démo', 'primaryColor': '#0E7C66', 'secondaryColor': '#F5B700'});

Widget host(Widget child) => MaterialApp(home: Scaffold(body: Center(child: SizedBox(width: 320, child: child))));

void main() {
  // Le bouton a une animation de reflet en boucle : on avance d'une image avec
  // pump(), jamais pumpAndSettle() qui attendrait sans fin.

  testWidgets('un appui déclenche l’action une seule fois', (tester) async {
    var taps = 0;
    await tester.pumpWidget(host(GradientButton(label: 'Commander', branding: branding, onPressed: () => taps++)));
    expect(find.text('Commander'), findsOneWidget);
    await tester.tap(find.text('Commander'));
    await tester.pump();
    expect(taps, 1);
  });

  testWidgets('pendant un envoi, le bouton affiche une attente et ne répond plus', (tester) async {
    var taps = 0;
    await tester.pumpWidget(host(GradientButton(label: 'Payer', branding: branding, busy: true, onPressed: () => taps++)));
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(find.text('Payer'), findsNothing);
    await tester.tap(find.byType(GradientButton));
    await tester.pump();
    expect(taps, 0);
  });

  testWidgets('sans action, le bouton est inactif', (tester) async {
    await tester.pumpWidget(host(GradientButton(label: 'Valider', branding: branding, onPressed: null)));
    await tester.tap(find.text('Valider'));
    await tester.pump();
    final opacity = tester.widget<AnimatedOpacity>(find.byType(AnimatedOpacity));
    expect(opacity.opacity, lessThan(1));
  });
}
