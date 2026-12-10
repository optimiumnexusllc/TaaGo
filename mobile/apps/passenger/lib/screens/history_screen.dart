import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:taago_core/taago_core.dart';

class HistoryScreen extends StatelessWidget {
  final TenantConfig config;
  const HistoryScreen({super.key, required this.config});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(tr('history'))),
        body: FutureBuilder(
          future: Api.I.get('/rides/history?limit=50'),
          builder: (ctx, snap) {
            if (snap.hasError) return Center(child: Text(snap.error.toString()));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final list = snap.data as List;
            if (list.isEmpty) return const Center(child: Text('Aucune course pour l’instant'));
            return ListView.separated(
              itemCount: list.length,
              separatorBuilder: (_, __) => const Divider(height: 1),
              itemBuilder: (_, i) {
                final r = list[i] as Map;
                return ListTile(
                  title: Text('${r['pickupAddress']} → ${r['dropoffAddress']}'),
                  subtitle: Text('${DateFormat('dd/MM/yyyy HH:mm').format(DateTime.parse(r['createdAt']).toLocal())} · ${tr(r['status'].toString().startsWith('cancelled') ? 'cancel' : r['status'])}'),
                  trailing: Text(formatMoney((r['finalFare'] ?? r['estimatedFare']) as int, r['currency']), style: const TextStyle(fontWeight: FontWeight.w700)),
                );
              },
            );
          },
        ),
      );
}
