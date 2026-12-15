import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';
import 'models.dart';

/// Palette claire de la charte (les marques white label remplacent primary/secondary) :
/// fonds blancs et gris très clairs, texte presque noir, couleurs de la marque en accent.
/// Les noms historiques sont gardés (night = fond des pages, night2 = tuiles et champs,
/// surface = panneaux et cartes) pour que tous les écrans suivent sans réécriture.
/// Polices embarquées dans l'app (licence SIL OFL, voir assets/fonts) : aucun
/// téléchargement chez un tiers au démarrage, rendu identique hors connexion.
const kBodyFont = 'Inter';
const kDisplayFont = 'SpaceGrotesk';

class Palette {
  /// Fond des pages : gris très clair
  static const night = Color(0xFFF5F6F8);
  /// Tuiles, champs, puces : gris clair, détaché du blanc des panneaux
  static const night2 = Color(0xFFF0F2F5);
  /// Panneaux, cartes, feuilles du bas : blanc
  static const surface = Color(0xFFFFFFFF);
  /// Bordures et séparateurs discrets
  static const line = Color(0x1F0B1220);
  /// Texte principal (contraste AA sur tous les fonds clairs)
  static const ink = Color(0xFF111827);
  /// Texte secondaire (contraste AA sur blanc)
  static const muted = Color(0xFF5B6473);
  /// Foncé : texte sur une couleur vive, écran de démarrage
  static const deep = Color(0xFF0B1220);
  // couleurs d'état assez foncées pour rester lisibles sur fond blanc
  static const emerald = Color(0xFF00996B);
  static const cyan = Color(0xFF0E7490);
  static const violet = Color(0xFF6D4AFF);
  static const sun = Color(0xFFD98E00);
  static const danger = Color(0xFFDC2647);
  static const ok = Color(0xFF15803D);
}

/// Dégradé signature de la marque (boutons, accents, logo)
LinearGradient brandGradient(Branding b) => LinearGradient(colors: [b.primary, b.secondary], begin: Alignment.centerLeft, end: Alignment.centerRight);

/// Thème clair, généré à partir des couleurs de la marque.
ThemeData brandTheme(Branding b, {Brightness brightness = Brightness.light}) {
  final dark = brightness == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: b.primary,
    brightness: brightness,
    primary: b.primary,
    secondary: b.secondary,
    surface: dark ? Palette.surface : Colors.white,
  );
  final text = ThemeData(brightness: brightness).textTheme.apply(fontFamily: kBodyFont, package: 'taago_core').copyWith(
    headlineLarge: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontWeight: FontWeight.w700, letterSpacing: -0.5),
    headlineMedium: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontWeight: FontWeight.w700, letterSpacing: -0.4),
    headlineSmall: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontWeight: FontWeight.w700),
    titleLarge: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontWeight: FontWeight.w700),
  );
  final onPrimary = b.primary.computeLuminance() > 0.45 ? Palette.deep : Colors.white;
  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    textTheme: text.apply(bodyColor: Palette.ink, displayColor: Palette.ink),
    scaffoldBackgroundColor: Palette.night,
    appBarTheme: AppBarTheme(
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      foregroundColor: Palette.ink,
      elevation: 0,
      titleTextStyle: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontSize: 20, fontWeight: FontWeight.w700, color: Palette.ink),
    ),
    cardTheme: CardThemeData(
      color: Palette.surface,
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: const BorderSide(color: Palette.line)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: b.primary,
        foregroundColor: onPrimary,
        minimumSize: const Size.fromHeight(56),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        textStyle: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontSize: 17, fontWeight: FontWeight.w700),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(50),
        side: BorderSide(color: dark ? Palette.line : Colors.black12),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Palette.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Palette.line)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Palette.line)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: b.primary, width: 1.6)),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: Palette.surface,
      side: const BorderSide(color: Palette.line),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
    bottomSheetTheme: const BottomSheetThemeData(backgroundColor: Palette.surface, showDragHandle: true),
    dialogTheme: DialogThemeData(backgroundColor: Palette.surface, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24))),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: Palette.deep,
      contentTextStyle: const TextStyle(color: Colors.white),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: ZoomPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
    }),
  );
}
