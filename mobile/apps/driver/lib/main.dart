import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';
import 'screens/driver_home.dart';
import 'screens/onboarding_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  Api.clientApp = 'driver'; // identifie l'app auprès de l'API (en-tête X-Client)
  await Api.I.init();
  runApp(const DriverApp());
}

class DriverApp extends StatefulWidget {
  const DriverApp({super.key});
  @override
  State<DriverApp> createState() => _DriverAppState();
}

class _DriverAppState extends State<DriverApp> {
  TenantConfig? _cfg;
  Map<String, dynamic>? _driver;
  String? _error;

  @override
  void initState() {
    super.initState();
    Api.I.onLoggedOut = () => setState(() => _driver = null);
    // dossier validé, refusé ou suspendu par l'équipe : l'écran change tout de suite
    Realtime.I.events.listen((e) {
      if (e.$1 == 'driver:status' && Api.I.isLoggedIn) _loadDriver().then((_) {}, onError: (_) {});
    });
    _boot();
  }

  Future<void> _boot() async {
    try {
      final c = await Api.I.loadConfig();
      T.lang = c.defaultLocale;
      setState(() => _cfg = c);
      if (Api.I.isLoggedIn) await _loadDriver();
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _loadDriver() async {
    final d = await Api.I.get('/driver/me');
    Realtime.I.connect();
    PushService.init();
    setState(() => _driver = Map<String, dynamic>.from(d));
  }

  @override
  Widget build(BuildContext context) {
    final c = _cfg;
    if (c == null) {
      return MaterialApp(debugShowCheckedModeBanner: false, home: AnimatedSplash(driver: true, message: _error, onRetry: _error == null ? null : () { setState(() => _error = null); _boot(); }));
    }
    Widget home;
    if (!Api.I.isLoggedIn || _driver == null) {
      home = OtpLogin(
        app: 'driver',
        phonePrefix: c.phonePrefix,
        branding: c.branding,
        header: Column(children: [
          BrandLogo(branding: c.branding, height: 56, driver: true),
          const SizedBox(height: 18),
          Text('Roulez. Gagnez.\nÀ votre façon.', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 6),
          const Text('Espace chauffeur', style: TextStyle(color: Palette.muted)),
        ]),
        requestOtp: (p) => Api.I.requestOtp(p, 'driver'),
        verify: (p, code, referral) async {
          await Api.I.verifyOtp(p, code, 'driver', referralCode: referral);
          await _loadDriver();
        },
      );
    } else if (_driver!['status'] != 'approved') {
      home = OnboardingScreen(config: c, driver: _driver!, onChanged: _loadDriver);
    } else {
      home = DriverHome(config: c, driver: _driver!, onProfileChanged: _loadDriver);
    }
    return MaterialApp(title: '${c.branding.appName} Chauffeur', debugShowCheckedModeBanner: false, theme: brandTheme(c.branding), builder: (context, child) => UpdateRequiredGate(child: child!), home: home);
  }
}
