import 'dart:io';
import 'package:flutter/services.dart';

/// Polices réelles pour les captures d'écran produites par les tests (sinon des carrés s'affichent) :
/// Inter et Space Grotesk embarquées dans taago_core, icônes Material prises dans le SDK Flutter.
/// [coreDir] : chemin du paquet taago_core vu depuis l'app testée.
Future<void> loadCaptureFonts({String coreDir = '../../packages/taago_core'}) async {
  Future<void> load(String family, String path) async {
    final file = File(path);
    if (!file.existsSync()) return;
    final bytes = file.readAsBytesSync();
    await (FontLoader(family)..addFont(Future.value(ByteData.view(bytes.buffer)))).load();
  }

  await load('packages/taago_core/Inter', '$coreDir/assets/fonts/Inter-Variable.ttf');
  await load('packages/taago_core/SpaceGrotesk', '$coreDir/assets/fonts/SpaceGrotesk-Variable.ttf');
  await load('Inter', '$coreDir/assets/fonts/Inter-Variable.ttf');
  final sdk = Platform.environment['FLUTTER_ROOT'];
  if (sdk != null) await load('MaterialIcons', '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
}
