import 'package:flutter/material.dart';
import 'package:taago_core/taago_core.dart';

/// Stations où les chauffeurs ont trouvé du carburant ces 3 dernières heures, et signalement.
class FuelScreen extends StatefulWidget {
  const FuelScreen({super.key, required this.lat, required this.lng});
  final double lat;
  final double lng;

  @override
  State<FuelScreen> createState() => _FuelScreenState();
}

class _FuelScreenState extends State<FuelScreen> {
  List<dynamic> _reports = [];
  bool _loading = true;

  static const _status = {'available': 'Carburant disponible', 'queue': 'Disponible, longue file', 'empty': 'Plus de carburant'};
  static const _colors = {'available': Colors.green, 'queue': Colors.orange, 'empty': Colors.red};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await Api.I.get('/driver/fuel-reports?lat=${widget.lat}&lng=${widget.lng}');
      if (mounted) setState(() => _reports = r as List<dynamic>);
    } catch (e) {
      if (mounted) toast(context, e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _ago(int at) {
    final m = DateTime.now().difference(DateTime.fromMillisecondsSinceEpoch(at)).inMinutes;
    return m < 1 ? 'à l’instant' : m < 60 ? 'il y a $m min' : 'il y a ${m ~/ 60} h ${m % 60}';
  }

  Future<void> _report() async {
    final station = TextEditingController();
    String status = 'available';
    String fuel = 'essence';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Signaler une station'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: station, decoration: const InputDecoration(labelText: 'Station (ex. Total ACI 2000)')),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: const [ButtonSegment(value: 'essence', label: Text('Essence')), ButtonSegment(value: 'gasoil', label: Text('Gasoil'))],
              selected: {fuel},
              onSelectionChanged: (v) => set(() => fuel = v.first),
            ),
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, children: [
              for (final e in _status.entries)
                ChoiceChip(label: Text(e.value), selected: status == e.key, onSelected: (_) => set(() => status = e.key)),
            ]),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Signaler')),
          ],
        ),
      ),
    );
    if (ok != true || station.text.trim().length < 2) return;
    try {
      await Api.I.post('/driver/fuel-reports', {'lat': widget.lat, 'lng': widget.lng, 'station': station.text.trim(), 'status': status, 'fuel': fuel});
      if (mounted) toast(context, 'Merci : les autres chauffeurs voient votre signalement');
      await _load();
    } catch (e) {
      if (mounted) toast(context, e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Carburant autour de moi')),
      floatingActionButton: FloatingActionButton.extended(onPressed: _report, icon: const Icon(Icons.local_gas_station), label: const Text('Signaler')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _reports.isEmpty
                ? ListView(children: const [Padding(padding: EdgeInsets.all(24), child: Text('Aucun signalement depuis 3 heures à moins de 15 km. Signalez la première station que vous voyez.'))])
                : ListView.builder(
                    itemCount: _reports.length,
                    itemBuilder: (_, i) {
                      final r = _reports[i] as Map<String, dynamic>;
                      final s = r['status'] as String;
                      return ListTile(
                        leading: Icon(Icons.local_gas_station, color: _colors[s]),
                        title: Text('${r['station']} · ${r['fuel'] == 'gasoil' ? 'Gasoil' : 'Essence'}'),
                        subtitle: Text('${_status[s]} · ${_ago(r['at'] as int)} · ${((r['distanceM'] as int) / 1000).toStringAsFixed(1)} km'),
                      );
                    },
                  ),
      ),
    );
  }
}
