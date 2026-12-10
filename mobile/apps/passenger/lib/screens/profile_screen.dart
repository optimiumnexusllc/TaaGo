import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  final _first = TextEditingController();
  final _last = TextEditingController();
  final _emergency = TextEditingController();
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    Api.I.get('/auth/me').then((u) {
      _first.text = u['firstName'] ?? '';
      _last.text = u['lastName'] ?? '';
      _emergency.text = u['emergencyContactPhone'] ?? '';
      setState(() => _loading = false);
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(tr('profile'))),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(padding: const EdgeInsets.all(16), children: [
                TextField(controller: _first, decoration: InputDecoration(labelText: tr('first_name'))),
                const SizedBox(height: 12),
                TextField(controller: _last, decoration: InputDecoration(labelText: tr('last_name'))),
                const SizedBox(height: 12),
                TextField(controller: _emergency, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Contact d’urgence (prévenu en cas de SOS)')),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: () async {
                    await Api.I.patch('/auth/me', {'firstName': _first.text, 'lastName': _last.text, 'emergencyContactPhone': _emergency.text});
                    if (mounted) Navigator.pop(context);
                  },
                  child: Text(tr('save')),
                ),
                const AccountActions(),
              ]),
      );
}
