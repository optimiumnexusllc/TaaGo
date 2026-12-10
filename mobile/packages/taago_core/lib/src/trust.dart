import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'api.dart';
import 'env.dart';
import 'motion.dart';
import 'widgets.dart';

/// Appel masqué : la plateforme appelle d'abord l'utilisateur, puis le met en
/// relation. Aucun numéro n'est affiché ni stocké dans l'app.
Future<void> maskedCall(BuildContext context, String rideId, String target) async {
  try {
    final r = await Api.I.post('/rides/$rideId/call', {'target': target});
    if (!context.mounted) return;
    final number = r['platformNumber'];
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        icon: const Icon(Icons.phone_in_talk_rounded, size: 36),
        title: const Text('Appel en préparation'),
        content: Text('Vous allez recevoir un appel${number != null ? ' du $number' : ''}.\n'
            'Décrochez : vous serez mis en relation. Vos numéros restent confidentiels.'),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
      ),
    );
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.message);
  }
}

/// Bouton d'appel : utilise l'appel masqué si la marque l'a activé, sinon l'ancien
/// appel direct (marques qui n'ont pas encore de fournisseur de téléphonie).
class CallButton extends StatelessWidget {
  final String rideId;
  final String target;
  final bool masked;
  final String? directPhone;
  const CallButton({super.key, required this.rideId, required this.target, required this.masked, this.directPhone});

  @override
  Widget build(BuildContext context) => IconButton.filledTonal(
        tooltip: 'Appeler',
        onPressed: () => masked ? maskedCall(context, rideId, target) : callPhone(directPhone),
        icon: const Icon(Icons.call),
      );
}

/// Selfie de contrôle avec consigne aléatoire (anti-rejeu d'une photo ancienne).
/// Renvoie true si la vérification est acceptée (ou mise en revue).
Future<bool> ensureSelfie(BuildContext context, {String reason = 'Pour la sécurité de tous, confirmez que c’est bien vous.'}) async {
  final ok = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => SelfieScreen(reason: reason)));
  return ok ?? false;
}

class SelfieScreen extends StatefulWidget {
  final String reason;
  const SelfieScreen({super.key, required this.reason});
  @override
  State<SelfieScreen> createState() => _SelfieScreenState();
}

class _SelfieScreenState extends State<SelfieScreen> {
  Map<String, dynamic>? _challenge;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _newChallenge();
  }

  Future<void> _newChallenge() async {
    setState(() => _error = null);
    try {
      final c = await Api.I.post('/me/selfie/challenge');
      if (mounted) setState(() => _challenge = Map<String, dynamic>.from(c));
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _capture() async {
    // caméra frontale uniquement : pas d'import depuis la galerie
    final img = await ImagePicker().pickImage(source: ImageSource.camera, preferredCameraDevice: CameraDevice.front, imageQuality: 70, maxWidth: 1080);
    if (img == null || _challenge == null) return;
    setState(() { _busy = true; _error = null; });
    try {
      final req = http.MultipartRequest('POST', Uri.parse('${Env.apiUrl}/api/v1/me/selfie'))
        ..headers.addAll({'Authorization': 'Bearer ${Api.I.accessToken}', 'X-Tenant': Env.tenantSlug})
        ..fields['challengeId'] = _challenge!['challengeId']
        ..files.add(await http.MultipartFile.fromPath('file', img.path));
      final res = await http.Response.fromStream(await req.send());
      final body = res.body.isEmpty ? null : jsonDecode(utf8.decode(res.bodyBytes));
      if (res.statusCode >= 300) {
        final code = body is Map ? body['code'] : null;
        setState(() => _error = body is Map ? body['message'].toString() : 'Échec de l’envoi');
        if (code == 'CHALLENGE_EXPIRED' || code == 'SELFIE_FAILED') await _newChallenge();
        return;
      }
      if (mounted) Navigator.pop(context, true);
    } catch (_) {
      if (mounted) setState(() => _error = 'Réseau indisponible, réessayez');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: const Text('Vérification d’identité')),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(widget.reason, style: const TextStyle(fontSize: 16)),
            const SizedBox(height: 28),
            Center(child: PulseRadar(color: scheme.primary, center: Icon(Icons.face_retouching_natural, size: 64, color: scheme.primary))),
            const SizedBox(height: 28),
            if (_challenge != null)
              GlassCard(
                child: Column(children: [
                  const Text('Consigne', style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Text(_challenge!['instruction'], textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                ]),
              )
            else
              const Center(child: CircularProgressIndicator()),
            const SizedBox(height: 12),
            const Text('Visage bien éclairé, sans lunettes de soleil ni casque. La photo est chiffrée et supprimée après 30 jours.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5)),
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, textAlign: TextAlign.center, style: TextStyle(color: scheme.error))),
            const Spacer(),
            FilledButton.icon(
              onPressed: _busy || _challenge == null ? null : _capture,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.camera_front),
              label: const Text('Prendre le selfie'),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Contestation (frais, pénalité, note, commission…) : la réponse arrive par notification.
Future<void> openDispute(BuildContext context, {String? rideId, String? walletTransactionId, bool driver = false}) async {
  final cats = <String, String>{
    if (driver) 'commission': 'Commission prélevée',
    if (driver) 'penalty': 'Pénalité ou désistement',
    if (driver) 'passenger_behaviour': 'Comportement du passager',
    'fare': 'Prix de la course',
    'cancellation': 'Frais d’annulation',
    'rating': 'Note reçue',
    'other': 'Autre',
  };
  String cat = cats.keys.first;
  final ctrl = TextEditingController();
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, set) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(ctx).viewInsets.bottom + 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('Contester', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          const Text('Une personne de l’équipe examine chaque demande et vous répond.'),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(value: cat, items: [for (final e in cats.entries) DropdownMenuItem(value: e.key, child: Text(e.value))], onChanged: (v) => set(() => cat = v!), decoration: const InputDecoration(labelText: 'Motif')),
          const SizedBox(height: 10),
          TextField(controller: ctrl, maxLines: 4, maxLength: 1000, decoration: const InputDecoration(labelText: 'Expliquez ce qui s’est passé (10 caractères minimum)')),
          FilledButton(
            onPressed: () async {
              try {
                await Api.I.post('/me/disputes', {
                  'category': cat,
                  'message': ctrl.text.trim(),
                  if (rideId != null) 'rideId': rideId,
                  if (walletTransactionId != null) 'walletTransactionId': walletTransactionId,
                });
                if (ctx.mounted) Navigator.pop(ctx, true);
              } on ApiException catch (e) {
                if (ctx.mounted) toast(ctx, e.message);
              }
            },
            child: const Text('Envoyer'),
          ),
        ]),
      ),
    ),
  );
  if (sent == true && context.mounted) toast(context, 'Contestation envoyée ✔');
}
