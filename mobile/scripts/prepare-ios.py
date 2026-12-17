#!/usr/bin/env python3
"""Prépare le projet iOS d'une app Flutter (idempotent) : appelé par prepare-native.sh.

  prepare-ios.py --app passenger|driver --label "TaaGo" --bundle-id com.taago.passenger \
                 --driver-scheme taago-ml-driver [--allow-cleartext] ios/

- Info.plist : nom affiché, textes d'autorisation en français, GPS en arrière-plan (chauffeur),
  notifications, lien d'ouverture de l'app chauffeur, chiffrement standard déclaré (pas de formulaire export)
- project.pbxproj : identifiant de l'app, iPhone seulement, iOS 15 minimum, droits (notifications)
- Runner.entitlements : notifications (aps-environment)
- Podfile : seulement s'il existe (Flutter passe par Swift Package Manager), iOS 15 minimum
"""
import argparse
import plistlib
import re
import sys
from pathlib import Path

IOS_MIN = '15.0'

TEXTS = {
    'location_when_in_use': {
        'passenger': "Votre position sert à trouver le chauffeur le plus proche et à fixer le point de départ.",
        'driver': "Votre position sert à vous proposer les courses proches et à guider le client jusqu'à vous.",
    },
    'location_always': "En service et pendant un transport, votre position continue d'être envoyée écran éteint, "
                       "pour recevoir des courses et pour que le client et l'équipe suivent le trajet. Hors service, elle n'est pas envoyée.",
    'camera': "L'appareil photo sert à photographier vos documents, la marchandise ou à vérifier votre identité.",
    'photos': "Vos photos ne servent qu'à joindre un document ou une image que vous choisissez.",
}


def edit_plist(path: Path, app: str, label: str, scheme: str, cleartext: bool) -> None:
    with path.open('rb') as f:
        p = plistlib.load(f)
    driver = app == 'driver'
    p['CFBundleDisplayName'] = label
    p['NSLocationWhenInUseUsageDescription'] = TEXTS['location_when_in_use'][app]
    p['NSCameraUsageDescription'] = TEXTS['camera']
    p['NSPhotoLibraryUsageDescription'] = TEXTS['photos']
    p.pop('NSMicrophoneUsageDescription', None)
    # HTTPS seulement : chiffrement standard, exempté de déclaration d'export
    p['ITSAppUsesNonExemptEncryption'] = False
    modes = ['remote-notification']
    if driver:
        p['NSLocationAlwaysAndWhenInUseUsageDescription'] = TEXTS['location_always']
        p['NSLocationAlwaysUsageDescription'] = TEXTS['location_always']
        modes = ['location', 'remote-notification']
        # l'app client ouvre l'app chauffeur par <marque>-driver://open ; le lien d'une autre marque
        # (préparation précédente) est retiré
        types = [t for t in p.get('CFBundleURLTypes', []) if not str(t.get('CFBundleURLName', '')).endswith('-driver.open')]
        types.append({'CFBundleURLName': f'{scheme}.open', 'CFBundleURLSchemes': [scheme]})
        p['CFBundleURLTypes'] = types
    else:
        # pouvoir savoir si l'app chauffeur de la marque est installée avant de l'ouvrir
        queried = {q for q in p.get('LSApplicationQueriesSchemes', []) if not q.endswith('-driver')}
        queried.add(scheme)
        p['LSApplicationQueriesSchemes'] = sorted(queried)
    # le lien ouvre seulement l'app : Flutter n'en fait pas une route (comme sur Android)
    p['FlutterDeepLinkingEnabled'] = False
    p['UIBackgroundModes'] = sorted(set(p.get('UIBackgroundModes', [])) | set(modes))
    if cleartext:
        # développement seulement : API sur le réseau local en http (ex. http://192.168.1.10:3000)
        p['NSAppTransportSecurity'] = {'NSAllowsLocalNetworking': True}
    else:
        p.pop('NSAppTransportSecurity', None)
    with path.open('wb') as f:
        plistlib.dump(p, f)


def edit_project(path: Path, bundle_id: str) -> None:
    s = path.read_text(encoding='utf-8')
    # identifiants : l'app (Runner) et ses tests (RunnerTests), quelle que soit la valeur créée par flutter create
    def bundle(m: re.Match) -> str:
        current = m.group(1)
        new = f'{bundle_id}.RunnerTests' if current.endswith('.RunnerTests') else bundle_id
        return f'PRODUCT_BUNDLE_IDENTIFIER = {new};'
    # ex. "PRODUCT_BUNDLE_IDENTIFIER = com.taago.taagoPassenger;" ; testeur : https://regex101.com
    s = re.sub(r'PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);', bundle, s)
    # ex. "IPHONEOS_DEPLOYMENT_TARGET = 13.0;"
    s = re.sub(r'IPHONEOS_DEPLOYMENT_TARGET = [0-9.]+;', f'IPHONEOS_DEPLOYMENT_TARGET = {IOS_MIN};', s)
    # iPhone seulement ; ex. 'TARGETED_DEVICE_FAMILY = "1,2";'
    s = re.sub(r'TARGETED_DEVICE_FAMILY = "?[0-9,]+"?;', 'TARGETED_DEVICE_FAMILY = 1;', s)
    # droits de l'app (notifications) sur chaque configuration de l'app, pas des tests
    if 'CODE_SIGN_ENTITLEMENTS' not in s:
        s = s.replace(f'PRODUCT_BUNDLE_IDENTIFIER = {bundle_id};',
                      f'CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = {bundle_id};')
    if s.count('CODE_SIGN_ENTITLEMENTS') < 3:
        sys.exit("project.pbxproj : configurations de l'app introuvables (Debug, Release, Profile)")
    path.write_text(s, encoding='utf-8')


def write_entitlements(path: Path) -> None:
    # « development » en local ; l'export pour l'App Store le passe en « production »
    with path.open('wb') as f:
        plistlib.dump({'aps-environment': 'development'}, f)


def write_podfile(path: Path) -> None:
    # Swift Package Manager (par défaut avec Flutter) : pas de Podfile, rien à faire ;
    # si un plugin en fait créer un par Flutter, on aligne sa version minimale d'iOS
    if not path.exists():
        return
    s = path.read_text(encoding='utf-8')
    # ex. "# platform :ios, '13.0'" ou "platform :ios, '12.0'"
    s = re.sub(r"^#?\s*platform :ios, '[0-9.]+'", f"platform :ios, '{IOS_MIN}'", s, flags=re.M)
    path.write_text(s, encoding='utf-8')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--app', choices=['passenger', 'driver'], required=True)
    ap.add_argument('--label', required=True)
    ap.add_argument('--bundle-id', required=True)
    ap.add_argument('--driver-scheme', required=True)
    ap.add_argument('--allow-cleartext', action='store_true')
    ap.add_argument('ios_dir', type=Path)
    a = ap.parse_args()
    ios = a.ios_dir
    plist, project = ios / 'Runner' / 'Info.plist', ios / 'Runner.xcodeproj' / 'project.pbxproj'
    for f in (plist, project):
        if not f.exists():
            sys.exit(f'Fichier introuvable : {f} (lancez flutter create --platforms ios .)')
    edit_plist(plist, a.app, a.label, a.driver_scheme, a.allow_cleartext)
    edit_project(project, a.bundle_id)
    write_entitlements(ios / 'Runner' / 'Runner.entitlements')
    write_podfile(ios / 'Podfile')
    print(f'✓ iOS prêt : {a.label} ({a.bundle_id}), iOS {IOS_MIN} minimum, iPhone')


if __name__ == '__main__':
    main()
