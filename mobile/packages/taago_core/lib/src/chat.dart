import 'dart:async';
import 'package:flutter/material.dart';
import 'api.dart';
import 'realtime.dart';

/// Messagerie de course (passager ↔ chauffeur), avec réponses rapides.
class RideChat extends StatefulWidget {
  final String rideId;
  final String myRole; // passenger | driver
  final List<String> quickReplies;
  const RideChat({super.key, required this.rideId, required this.myRole, this.quickReplies = const []});
  @override
  State<RideChat> createState() => _RideChatState();
}

class _RideChatState extends State<RideChat> {
  final _ctl = TextEditingController();
  List<Map<String, dynamic>> _msgs = [];
  StreamSubscription? _sub;

  @override
  void initState() {
    super.initState();
    _load();
    _sub = Realtime.I.events.listen((e) {
      if (e.$1 == 'chat:message' && e.$2['rideId'] == widget.rideId) {
        setState(() => _msgs = [..._msgs.where((m) => m['id'] != e.$2['id']), e.$2]);
      }
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final l = await Api.I.get('/rides/${widget.rideId}/messages') as List;
    setState(() => _msgs = l.map((m) => Map<String, dynamic>.from(m)).toList());
  }

  Future<void> _send(String text) async {
    if (text.trim().isEmpty) return;
    _ctl.clear();
    final m = await Api.I.post('/rides/${widget.rideId}/messages', {'text': text});
    setState(() => _msgs = [..._msgs.where((x) => x['id'] != m['id']), Map<String, dynamic>.from(m)]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Messages')),
        body: Column(children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(12),
              children: _msgs.map((m) {
                final mine = m['senderRole'] == widget.myRole;
                return Align(
                  alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
                  child: Container(
                    margin: const EdgeInsets.symmetric(vertical: 4),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    constraints: const BoxConstraints(maxWidth: 280),
                    decoration: BoxDecoration(
                      color: mine ? Theme.of(context).colorScheme.primary : Colors.white,
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Text(m['text'], style: TextStyle(color: mine ? Colors.white : Colors.black87)),
                  ),
                );
              }).toList(),
            ),
          ),
          if (widget.quickReplies.isNotEmpty)
            SizedBox(
              height: 44,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                children: widget.quickReplies.map((q) => Padding(padding: const EdgeInsets.only(right: 6), child: ActionChip(label: Text(q), onPressed: () => _send(q)))).toList(),
              ),
            ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(children: [
                Expanded(child: TextField(controller: _ctl, maxLength: 500, decoration: const InputDecoration(hintText: 'Votre message', counterText: ''), onSubmitted: _send)),
                IconButton.filled(onPressed: () => _send(_ctl.text), icon: const Icon(Icons.send)),
              ]),
            ),
          ),
        ]),
      );
}

/// Alerte « Tout va bien ? » après un arrêt anormal
Future<void> showSafetyCheck(BuildContext context, String rideId, {String? supportPhone}) async {
  final ok = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => AlertDialog(
      title: const Text('Tout va bien ?'),
      content: const Text('Le véhicule est arrêté depuis plusieurs minutes.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('J’ai besoin d’aide', style: TextStyle(color: Colors.red))),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Tout va bien')),
      ],
    ),
  );
  if (ok == true) {
    await Api.I.post('/rides/$rideId/safety-ok');
  } else {
    await Api.I.post('/rides/$rideId/sos', {});
  }
}
