import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';
import 'screens/home_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  Api.clientApp = 'passenger'; // identifie l'app auprès de l'API (en-tête X-Client)
  await Api.I.init();
  runApp(const PassengerApp());
}

class PassengerApp extends StatefulWidget {
  const PassengerApp({super.key});
  @override
  State<PassengerApp> createState() => _PassengerAppState();
}

class _PassengerAppState extends State<PassengerApp> {
  TenantConfig? _cfg;
  String? _error;
  bool _loggedIn = Api.I.isLoggedIn;

  @override
  void initState() {
    super.initState();
    Api.I.onLoggedOut = () => setState(() => _loggedIn = false);
    _load();
  }

  Future<void> _load() async {
    try {
      final c = await Api.I.loadConfig();
      T.lang = c.defaultLocale;
      setState(() => _cfg = c);
      if (_loggedIn) {
        Realtime.I.connect();
        PushService.init();
      }
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_cfg == null) {
      return MaterialApp(
        debugShowCheckedModeBanner: false,
        home: AnimatedSplash(message: _error, onRetry: _error == null ? null : () { setState(() => _error = null); _load(); }),
      );
    }
    final c = _cfg!;
    return MaterialApp(
      title: c.branding.appName,
      debugShowCheckedModeBanner: false,
      theme: brandTheme(c.branding),
      builder: (context, child) => UpdateRequiredGate(child: child!),
      home: _loggedIn
          ? HomeScreen(config: c)
          : OtpLogin(
              app: 'passenger',
              phonePrefix: c.phonePrefix,
              branding: c.branding,
              header: Column(children: [
                BrandLogo(branding: c.branding, height: 56),
                const SizedBox(height: 18),
                Text('Votre ville,\nà votre rythme.', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium),
              ]),
              requestOtp: (p) => Api.I.requestOtp(p, 'passenger'),
              verify: (p, code, referral) async {
                await Api.I.verifyOtp(p, code, 'passenger', referralCode: referral);
                Realtime.I.connect();
                PushService.init();
                setState(() => _loggedIn = true);
              },
            ),
    );
  }
}
