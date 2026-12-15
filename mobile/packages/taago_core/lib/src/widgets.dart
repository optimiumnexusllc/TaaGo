import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'api.dart';
import 'models.dart';
import 'motion.dart';
import 'theme.dart';

/// Carte (données OpenStreetMap). Le serveur de tuiles vient de la configuration
/// de la marque (MAP_TILES_URL) : CARTO par défaut, ou vos propres tuiles hébergées
/// localement (souveraineté : aucune position envoyée à un tiers étranger).
class BrandMap extends StatelessWidget {
  final MapController? controller;
  final LatLng center;
  final double zoom;
  final List<Marker> markers;
  final List<Polyline> lines;
  final List<CircleMarker> circles;
  final void Function(TapPosition, LatLng)? onTap;
  final bool dark;
  const BrandMap({super.key, this.controller, required this.center, this.zoom = 14, this.markers = const [], this.lines = const [], this.circles = const [], this.onTap, this.dark = false});

  @override
  Widget build(BuildContext context) {
    var url = Api.I.config?.mapTilesUrl ?? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    // carte claire et colorée (CARTO Voyager), lisible en plein soleil
    if (!dark) url = url.replaceAll('dark_all', 'rastertiles/voyager');
    final carto = url.contains('cartocdn');
    return FlutterMap(
      mapController: controller,
      options: MapOptions(initialCenter: center, initialZoom: zoom, onTap: onTap),
      children: [
        TileLayer(
          urlTemplate: url,
          subdomains: url.contains('{s}') ? const ['a', 'b', 'c', 'd'] : const [],
          retinaMode: RetinaMode.isHighDensity(context),
          userAgentPackageName: 'com.taago.app',
        ),
        if (circles.isNotEmpty) CircleLayer(circles: circles),
        if (lines.isNotEmpty) PolylineLayer(polylines: lines),
        MarkerLayer(markers: markers),
        RichAttributionWidget(attributions: [const TextSourceAttribution('OpenStreetMap'), if (carto) const TextSourceAttribution('CARTO')]),
      ],
    );
  }
}

Marker pin(LatLng p, Color color, IconData icon, {double size = 40}) => Marker(
      point: p,
      width: size,
      height: size,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 600),
        curve: Curves.elasticOut,
        builder: (_, v, child) => Transform.scale(scale: v, alignment: Alignment.bottomCenter, child: child),
        child: Icon(icon, color: color, size: size, shadows: [Shadow(color: color.withValues(alpha: .6), blurRadius: 16)]),
      ),
    );

/// Véhicule animé (halo pulsé) sur la carte
Marker vehicleMarker(LatLng p, Color color, {IconData icon = Icons.local_taxi}) =>
    Marker(point: p, width: 60, height: 60, child: PulsingDot(color: color, icon: icon));

Future<void> callPhone(String? phone) async {
  if (phone == null) return;
  await launchUrl(Uri.parse('tel:$phone'));
}

Future<void> openWhatsapp(String? phone) async {
  if (phone == null) return;
  await launchUrl(Uri.parse('https://wa.me/${phone.replaceAll('+', '')}'), mode: LaunchMode.externalApplication);
}

void toast(BuildContext context, String msg) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));

/// Écran de connexion par OTP commun aux deux apps
class OtpLogin extends StatefulWidget {
  final String app; // passenger | driver
  final String phonePrefix;
  final Widget header;
  final Future<void> Function(String phone) requestOtp;
  final Future<void> Function(String phone, String code, String? referralCode) verify;
  final Branding? branding;
  const OtpLogin({super.key, required this.app, required this.phonePrefix, required this.header, required this.requestOtp, required this.verify, this.branding});
  @override
  State<OtpLogin> createState() => _OtpLoginState();
}

class _OtpLoginState extends State<OtpLogin> {
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _referral = TextEditingController();
  bool _sent = false, _busy = false;
  String? _error;

  Future<void> _run(Future<void> Function() f) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await f();
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _cta(String label, VoidCallback? onPressed) => widget.branding != null
      ? GradientButton(label: label, onPressed: onPressed, branding: widget.branding!, busy: _busy)
      : FilledButton(onPressed: _busy ? null : onPressed, child: Text(label));

  @override
  Widget build(BuildContext context) {
    final body = SafeArea(
      child: ListView(padding: const EdgeInsets.fromLTRB(24, 24, 24, 24), children: [
        const SizedBox(height: 56),
        FadeSlideIn(child: Center(child: widget.header)),
        const SizedBox(height: 44),
        FadeSlideIn(
          delayMs: 150,
          child: GlassCard(
            child: AnimatedSize(
              duration: const Duration(milliseconds: 350),
              curve: Curves.easeOutCubic,
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 350),
                transitionBuilder: (c, a) => FadeTransition(opacity: a, child: SlideTransition(position: Tween(begin: const Offset(.08, 0), end: Offset.zero).animate(a), child: c)),
                child: !_sent
                    ? Column(key: const ValueKey('phone'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        const Text('Votre numéro', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                        const SizedBox(height: 4),
                        const Text('Nous vous envoyons un code par SMS', style: TextStyle(color: Palette.muted)),
                        const SizedBox(height: 16),
                        TextField(
                          controller: _phone,
                          keyboardType: TextInputType.phone,
                          autofocus: true,
                          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600, letterSpacing: 1.5),
                          decoration: InputDecoration(prefixText: '${widget.phonePrefix}  ', hintText: 'XX XX XX XX'),
                        ),
                        const SizedBox(height: 16),
                        _cta('Recevoir le code', () => _run(() async {
                              await widget.requestOtp(_phone.text);
                              setState(() => _sent = true);
                            })),
                      ])
                    : Column(key: const ValueKey('code'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Text('Code envoyé au ${widget.phonePrefix} ${_phone.text}', style: const TextStyle(color: Palette.muted)),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _code,
                          keyboardType: TextInputType.number,
                          maxLength: 6,
                          autofocus: true,
                          style: const TextStyle(fontSize: 30, letterSpacing: 14, fontWeight: FontWeight.w700),
                          textAlign: TextAlign.center,
                          decoration: const InputDecoration(counterText: '', hintText: '••••••'),
                        ),
                        const SizedBox(height: 10),
                        TextField(controller: _referral, textCapitalization: TextCapitalization.characters, decoration: const InputDecoration(hintText: 'Code de parrainage (facultatif)', isDense: true, prefixIcon: Icon(Icons.card_giftcard, size: 20))),
                        const SizedBox(height: 16),
                        _cta('Valider', () => _run(() => widget.verify(_phone.text, _code.text, _referral.text.trim()))),
                        TextButton(onPressed: () => setState(() => _sent = false), child: const Text('Changer de numéro')),
                      ]),
              ),
            ),
          ),
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 14), child: Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Palette.danger))),
        const SizedBox(height: 24),
        const Text('En continuant, vous acceptez les conditions d’utilisation.', textAlign: TextAlign.center, style: TextStyle(color: Palette.muted, fontSize: 12)),
      ]),
    );
    return Scaffold(body: widget.branding != null ? AuroraBackground(branding: widget.branding!, child: body) : body);
  }
}
