import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'api.dart';
import 'env.dart';

/// Canal temps réel (offres de course, statut, position du chauffeur, paiements).
///
/// Robustesse réseau mobile :
///  - le serveur refuse un jeton expiré (15 min) : on renouvelle le jeton puis on
///    se reconnecte avec le nouveau, au lieu de boucler indéfiniment avec l'ancien ;
///  - retour au premier plan : reconnexion immédiate si le lien est tombé ;
///  - reconnexion progressive (1 s → 30 s) pour ne pas vider la batterie hors réseau.
class Realtime with WidgetsBindingObserver {
  Realtime._() {
    WidgetsBinding.instance.addObserver(this);
  }
  static final Realtime I = Realtime._();
  io.Socket? _s;
  bool _wanted = false;
  bool _renewing = false;
  final _events = StreamController<(String, Map<String, dynamic>)>.broadcast();
  Stream<(String, Map<String, dynamic>)> get events => _events.stream;

  static const _names = [
    'ride:offer', 'ride:offer_expired', 'ride:update', 'driver:position',
    'payment:required', 'payment:update', 'cod:paid', 'wallet:update', 'wallet:low',
    'ride:request', 'ride:request_closed', 'ride:bid', 'chat:message', 'safety:check',
    'tip:received', 'incentive:reached', 'referral:reward', 'driver:offline',
    // dossier, fret, commerce, école, lignes, contestations, candidatures partenaires
    'driver:status', 'freight:assigned', 'freight:cancelled', 'freight:update', 'freight:bid', 'sale:order',
    'school:event', 'parcel:update', 'seat:cancelled', 'merchant:credited', 'merchant:cod-paid',
    'dispute:resolved', 'partner:decision', 'ride:next-active', 'shop:order',
  ];

  void connect() {
    final token = Api.I.accessToken;
    if (token == null) return;
    _wanted = true;
    _s?.dispose();
    _s = io.io(
      '${Env.apiUrl}/rt',
      io.OptionBuilder()
          .setTransports(['websocket'])
          .setAuth({'token': token})
          .enableReconnection()
          .setReconnectionDelay(1000)
          .setReconnectionDelayMax(30000)
          .build(),
    );
    for (final n in _names) {
      _s!.on(n, (d) => _events.add((n, Map<String, dynamic>.from(d as Map))));
    }
    _s!.onConnect((_) => _events.add(('connected', {})));
    // jeton refusé par le serveur → renouveler puis se reconnecter
    _s!.on('error', (d) {
      if (d is Map && d['message'] == 'unauthorized') _renew();
    });
    _s!.onDisconnect((reason) {
      _events.add(('disconnected', {}));
      if (reason == 'io server disconnect') _renew();
    });
  }

  Future<void> _renew() async {
    if (_renewing || !_wanted) return;
    _renewing = true;
    try {
      if (await Api.I.refreshNow()) connect();
    } finally {
      _renewing = false;
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _wanted && !(_s?.connected ?? false)) _renew();
  }

  void emit(String event, Map<String, dynamic> data) => _s?.emit(event, data);
  void watchRide(String rideId) => emit('ride:watch', {'rideId': rideId});
  bool get connected => _s?.connected ?? false;

  void disconnect() {
    _wanted = false;
    _s?.dispose();
    _s = null;
  }
}
