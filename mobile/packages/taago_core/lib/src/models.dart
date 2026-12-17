import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'i18n.dart';

/// Couleur « #RRGGBB » de la marque. Une valeur mal saisie dans le back-office
/// donne la couleur par défaut au lieu de faire planter l'app au démarrage.
Color _hex(String? h, Color fallback) {
  if (h == null || !RegExp(r'^#[0-9a-fA-F]{6}').hasMatch(h)) return fallback;
  return Color(int.parse('FF${h.substring(1, 7)}', radix: 16));
}

class Branding {
  final String appName;
  final Color primary;
  final Color secondary;
  final String? logoUrl;
  final String? termsUrl;
  final String? privacyUrl;
  /// Téléchargement de l'app chauffeur, ouvert depuis « Travaillez comme chauffeur »
  final String? driverAppUrl;
  /// Téléchargement de l'app client (page du store), ouvert par l'écran « Mettez à jour »
  final String? passengerAppUrl;
  Branding({required this.appName, required this.primary, required this.secondary, this.logoUrl, this.termsUrl, this.privacyUrl, this.driverAppUrl, this.passengerAppUrl});
  factory Branding.fromJson(Map<String, dynamic> j) => Branding(
        appName: j['appName'] ?? 'Taago',
        primary: _hex(j['primaryColor'], const Color(0xFF0E7C66)),
        secondary: _hex(j['secondaryColor'], const Color(0xFFF5B700)),
        logoUrl: j['logoUrl'],
        termsUrl: j['termsUrl'],
        privacyUrl: j['privacyUrl'],
        driverAppUrl: j['driverAppUrl'],
        passengerAppUrl: j['passengerAppUrl'],
      );
}

class VehicleClassInfo {
  final String code, name;
  final String? description;
  final int seats;
  VehicleClassInfo(this.code, this.name, this.description, this.seats);
}

class CityInfo {
  final String id, name;
  final LatLng center;
  final List<VehicleClassInfo> classes;
  CityInfo(this.id, this.name, this.center, this.classes);
}

class PaymentOption {
  final String method, label;
  PaymentOption(this.method, this.label);
}

class Features {
  final bool negotiation, delivery, scheduled, multiStop, driverSubscriptions, tips, chat;
  final bool maskedCalls, driverSelfie, riderSelfie, licenseCheck;
  final bool moving, freight, cashOnDelivery;
  /// Version 9 : services de proximité
  final bool saleLinks, ussd, relayPoints, school, seasonal, driverFinance, rewards, lines, freightExchange, catalog;
  /// Restauration et vitrine des boutiques
  final bool restaurants, shops;
  Features(Map<String, dynamic> j)
      : cashOnDelivery = j['cashOnDelivery'] ?? false,
        saleLinks = j['saleLinks'] ?? false,
        ussd = j['ussd'] ?? false,
        relayPoints = j['relayPoints'] ?? false,
        school = j['school'] ?? false,
        seasonal = j['seasonal'] ?? false,
        driverFinance = j['driverFinance'] ?? false,
        rewards = j['rewards'] ?? false,
        lines = j['lines'] ?? false,
        freightExchange = j['freightExchange'] ?? false,
        catalog = j['catalog'] ?? false,
        restaurants = j['restaurants'] ?? false,
        shops = j['shops'] ?? false,
        moving = j['moving'] ?? false,
        freight = j['freight'] ?? false,
        maskedCalls = j['maskedCalls'] ?? false,
        driverSelfie = j['driverSelfie'] ?? false,
        riderSelfie = j['riderSelfie'] ?? false,
        licenseCheck = j['licenseCheck'] ?? false,
        negotiation = j['negotiation'] ?? false,
        delivery = j['delivery'] ?? false,
        scheduled = j['scheduled'] ?? false,
        multiStop = j['multiStop'] ?? false,
        driverSubscriptions = j['driverSubscriptions'] ?? false,
        tips = j['tips'] ?? false,
        chat = j['chat'] ?? false;
}

/// Configuration de la marque chargée au démarrage (GET /public/tenants/:slug/config)
class TenantConfig {
  final String slug, name, currency, phonePrefix, defaultLocale;
  final int currencyDecimals;
  final List<String> locales;
  final Branding branding;
  final List<PaymentOption> paymentMethods;
  final List<CityInfo> cities;
  final String? supportPhone, supportWhatsapp;
  final Features features;
  /// Conformité et souveraineté (écran « À propos »)
  final String? legalName, operatorLicenseRef, dataRegion;
  /// Serveur de tuiles cartographiques (auto-hébergeable)
  final String mapTilesUrl;

  TenantConfig.fromJson(Map<String, dynamic> j)
      : slug = j['slug'],
        name = j['name'],
        currency = j['currency'],
        currencyDecimals = j['currencyDecimals'] ?? 0,
        phonePrefix = j['phonePrefix'],
        defaultLocale = j['defaultLocale'] ?? 'fr',
        locales = List<String>.from(j['locales'] ?? ['fr']),
        branding = Branding.fromJson(j['branding']),
        paymentMethods = (j['paymentMethods'] as List).map((p) => PaymentOption(p['method'], p['label'])).toList(),
        cities = (j['cities'] as List)
            .map((c) => CityInfo(
                  c['id'],
                  c['name'],
                  LatLng((c['center']['lat'] as num).toDouble(), (c['center']['lng'] as num).toDouble()),
                  (c['vehicleClasses'] as List).map((v) => VehicleClassInfo(v['code'], v['name'], v['description'], v['seats'] ?? 1)).toList(),
                ))
            .toList(),
        supportPhone = j['support']?['phone'],
        supportWhatsapp = j['support']?['whatsapp'],
        features = Features(Map<String, dynamic>.from(j['features'] ?? {})),
        legalName = j['legal']?['name'],
        operatorLicenseRef = j['legal']?['operatorLicenseRef'],
        dataRegion = j['legal']?['dataRegion'],
        mapTilesUrl = j['map']?['tilesUrl'] ?? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
}

class Quote {
  final String code, name, currency;
  final int fare, fareBeforeDiscount, discount, distanceM, durationS, seats, minOffer;
  final double surge;
  /// Utilitaires : description, capacité, suppléments (déménageurs, étages, assurance)
  final String? description;
  final int? capacityKg;
  final double? volumeM3;
  final int extrasTotal;
  /// Délai de la voiture libre la plus proche, en minutes (null : aucune voiture autour)
  final int? pickupEtaMin;
  Quote.fromJson(Map<String, dynamic> j)
      : description = j['description'],
        pickupEtaMin = (j['pickupEtaMin'] as num?)?.toInt(),
        capacityKg = j['capacityKg'],
        volumeM3 = (j['volumeM3'] as num?)?.toDouble(),
        extrasTotal = (j['extras']?['total'] as num?)?.toInt() ?? 0,
        code = j['vehicleClassCode'],
        name = j['name'],
        currency = j['currency'],
        fare = j['fare'],
        fareBeforeDiscount = j['fareBeforeDiscount'],
        discount = j['discount'],
        distanceM = j['distanceM'],
        durationS = j['durationS'],
        seats = j['seats'] ?? 1,
        minOffer = j['minOffer'] ?? j['fare'],
        surge = (j['surgeMultiplier'] as num).toDouble();
}

class Place {
  final String label;
  final LatLng point;
  Place(this.label, this.point);
}

class RideView {
  final Map<String, dynamic> raw;
  RideView(this.raw);
  String get id => raw['id'];
  String get status => raw['status'];
  LatLng get pickup => LatLng((raw['pickup']['lat'] as num).toDouble(), (raw['pickup']['lng'] as num).toDouble());
  LatLng get dropoff => LatLng((raw['dropoff']['lat'] as num).toDouble(), (raw['dropoff']['lng'] as num).toDouble());
  String get pickupAddress => raw['pickup']['address'] ?? '';
  String get dropoffAddress => raw['dropoff']['address'] ?? '';
  int get fare => (raw['finalFare'] ?? raw['estimatedFare']) as int;
  String get currency => raw['currency'];
  String? get startPin => raw['startPin'];
  String? get shareToken => raw['shareToken'];
  String get paymentMethod => raw['paymentMethod'];
  String get paymentStatus => raw['paymentStatus'];
  Map<String, dynamic>? get driver => raw['driver'];
  Map<String, dynamic>? get passenger => raw['passenger'];
  String get serviceType => raw['serviceType'] ?? 'ride';
  String get pricingMode => raw['pricingMode'] ?? 'fixed';
  String? get deliveryCode => raw['deliveryCode'];
  List get stops => raw['stops'] ?? [];
  bool get isActive => const ['searching', 'accepted', 'arrived', 'in_progress'].contains(status);
  /// Heure d'arrivée au point de départ annoncée à l'acceptation
  DateTime? get pickupEtaAt => raw['pickupEtaAt'] == null ? null : DateTime.tryParse(raw['pickupEtaAt'])?.toLocal();
  /// Le chauffeur termine une course tout près avant de venir (commande en chaîne)
  bool get chained => raw['chained'] == true;
  /// Course suivante déjà acceptée par le chauffeur (vue chauffeur)
  String? get nextRideId => raw['nextRideId'];
  /// Attente facturée au départ, ajoutée au prix
  int get waitingFee => (raw['waitingFee'] as num?)?.toInt() ?? 0;

  /// Attente au point de départ : « gratuite jusqu'à 14:05, puis 20 XOF / min » et montant déjà dû
  String? waitingLabel() {
    final w = raw['waiting'];
    if (w == null) return null;
    final until = DateTime.tryParse(w['freeUntil'] ?? '')?.toLocal();
    if (until == null) return null;
    final per = formatMoney((w['perMinute'] as num).toInt(), currency);
    final accrued = (w['accrued'] as num?)?.toInt() ?? 0;
    final base = 'Attente gratuite jusqu’à ${hourMinute(until)}, puis $per / min';
    return accrued > 0 ? '$base · attente due : ${formatMoney(accrued, currency)}' : base;
  }
  LatLng? get driverPosition {
    final p = driver?['position'];
    if (p == null) return null;
    return LatLng((p['lat'] as num).toDouble(), (p['lng'] as num).toDouble());
  }
}

/// Heure au format 14:05
String hourMinute(DateTime d) => '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
