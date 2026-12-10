import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';
import 'models.dart';

/// Palette de la charte Taago (les marques white label remplacent primary/secondary).
/// Polices embarquées dans l'app (licence SIL OFL, voir assets/fonts) : aucun
/// téléchargement chez un tiers au démarrage, rendu identique hors connexion.
const kBodyFont = 'Inter';
const kDisplayFont = 'SpaceGrotesk';

class Palette {
  static const night = Color(0xFF05070D);
  static const night2 = Color(0xFF0A0F1C);
  static const surface = Color(0xFF0F1626);
  static const line = Color(0x24A3B4C8);
  static const ink = Color(0xFFE8EEF9);
  static const muted = Color(0xFF8B97AD);
  static const emerald = Color(0xFF00F5A8);
  static const cyan = Color(0xFF22D3EE);
  static const violet = Color(0xFF7C5CFF);
  static const sun = Color(0xFFFFC53D);
  static const danger = Color(0xFFFF5C7A);
  static const ok = Color(0xFF2EE59D);
}

/// Dégradé signature de la marque (boutons, accents, logo)
LinearGradient brandGradient(Branding b) => LinearGradient(colors: [b.primary, b.secondary], begin: Alignment.centerLeft, end: Alignment.centerRight);

/// Thème sombre futuriste, généré à partir des couleurs de la marque.
ThemeData brandTheme(Branding b, {Brightness brightness = Brightness.dark}) {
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
  final onPrimary = b.primary.computeLuminance() > 0.45 ? Palette.night : Colors.white;
  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    textTheme: text.apply(bodyColor: dark ? Palette.ink : const Color(0xFF0B1220), displayColor: dark ? Palette.ink : const Color(0xFF0B1220)),
    scaffoldBackgroundColor: dark ? Palette.night : const Color(0xFFF3F6FB),
    appBarTheme: AppBarTheme(
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      foregroundColor: dark ? Palette.ink : const Color(0xFF0B1220),
      elevation: 0,
      titleTextStyle: TextStyle(fontFamily: kDisplayFont, package: 'taago_core', fontSize: 20, fontWeight: FontWeight.w700, color: dark ? Palette.ink : const Color(0xFF0B1220)),
    ),
    cardTheme: CardThemeData(
      color: dark ? Palette.surface.withValues(alpha: .85) : Colors.white,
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
      fillColor: dark ? Palette.night2 : Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Palette.line)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Palette.line)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: b.primary, width: 1.6)),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: dark ? Palette.night2 : Colors.white,
      side: const BorderSide(color: Palette.line),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
    bottomSheetTheme: BottomSheetThemeData(backgroundColor: dark ? Palette.surface : Colors.white, showDragHandle: true),
    dialogTheme: DialogThemeData(backgroundColor: dark ? Palette.surface : Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24))),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: dark ? const Color(0xFF1A2438) : const Color(0xFF0B1220),
      contentTextStyle: const TextStyle(color: Colors.white),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: ZoomPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
    }),
  );
}
