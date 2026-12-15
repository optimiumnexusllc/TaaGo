import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/material.dart';
import 'models.dart';
import 'theme.dart';

/// Fond « aurore » animé : halos de couleur qui dérivent lentement + grille.
class AuroraBackground extends StatefulWidget {
  final Branding branding;
  final Widget child;
  const AuroraBackground({super.key, required this.branding, required this.child});
  @override
  State<AuroraBackground> createState() => _AuroraBackgroundState();
}

class _AuroraBackgroundState extends State<AuroraBackground> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: 18))..repeat(reverse: true);
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        builder: (_, child) {
          final t = Curves.easeInOut.transform(_c.value);
          return Stack(children: [
            Positioned.fill(child: Container(color: Palette.night)),
            _blob(Alignment(-1.2 + t * .5, -1.1 + t * .3), widget.branding.primary, 380),
            _blob(Alignment(1.3 - t * .4, 1.0 - t * .5), Palette.violet, 340),
            _blob(Alignment(.6 - t * .3, -1.3 + t * .2), Palette.sun, 220, opacity: .12),
            Positioned.fill(child: CustomPaint(painter: _GridPainter())),
            child!,
          ]);
        },
        child: widget.child,
      );

  Widget _blob(Alignment a, Color c, double size, {double opacity = .28}) => Align(
        alignment: a,
        child: ImageFiltered(
          imageFilter: ImageFilter.blur(sigmaX: 80, sigmaY: 80),
          child: Container(width: size, height: size, decoration: BoxDecoration(shape: BoxShape.circle, color: c.withValues(alpha: opacity))),
        ),
      );
}

class _GridPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = Palette.deep.withValues(alpha: .035)
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 44) canvas.drawLine(Offset(x, 0), Offset(x, size.height * .6), p);
    for (double y = 0; y < size.height * .6; y += 44) canvas.drawLine(Offset(0, y), Offset(size.width, y), p);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Carte « verre dépoli »
class GlassCard extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final double radius;
  const GlassCard({super.key, required this.child, this.padding = const EdgeInsets.all(18), this.radius = 24});
  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: Container(
            padding: padding,
            decoration: BoxDecoration(
              color: Palette.surface.withValues(alpha: .78),
              borderRadius: BorderRadius.circular(radius),
              border: Border.all(color: Palette.line),
            ),
            child: child,
          ),
        ),
      );
}

/// Bouton principal en dégradé, avec reflet lumineux qui balaie la surface
class GradientButton extends StatefulWidget {
  final String label;
  final VoidCallback? onPressed;
  final Branding branding;
  final IconData? icon;
  final bool busy;
  const GradientButton({super.key, required this.label, required this.onPressed, required this.branding, this.icon, this.busy = false});
  @override
  State<GradientButton> createState() => _GradientButtonState();
}

class _GradientButtonState extends State<GradientButton> with SingleTickerProviderStateMixin {
  late final AnimationController _shine = AnimationController(vsync: this, duration: const Duration(milliseconds: 2600))..repeat();
  bool _down = false;
  @override
  void dispose() {
    _shine.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null && !widget.busy;
    final fg = widget.branding.primary.computeLuminance() > 0.45 ? Palette.deep : Colors.white;
    return GestureDetector(
      onTapDown: enabled ? (_) => setState(() => _down = true) : null,
      onTapCancel: () => setState(() => _down = false),
      onTapUp: enabled ? (_) { setState(() => _down = false); widget.onPressed!(); } : null,
      child: AnimatedScale(
        scale: _down ? .97 : 1,
        duration: const Duration(milliseconds: 120),
        child: AnimatedOpacity(
          opacity: enabled ? 1 : .5,
          duration: const Duration(milliseconds: 200),
          child: Container(
            height: 58,
            decoration: BoxDecoration(
              gradient: brandGradient(widget.branding),
              borderRadius: BorderRadius.circular(18),
              boxShadow: [BoxShadow(color: widget.branding.primary.withValues(alpha: .45), blurRadius: 24, offset: const Offset(0, 8), spreadRadius: -6)],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(18),
              child: Stack(alignment: Alignment.center, children: [
                AnimatedBuilder(
                  animation: _shine,
                  builder: (_, __) => Positioned.fill(
                    child: FractionalTranslation(
                      translation: Offset(-1.5 + _shine.value * 3, 0),
                      child: Transform.rotate(
                        angle: -.35,
                        child: Container(width: 60, decoration: BoxDecoration(gradient: LinearGradient(colors: [Colors.white.withValues(alpha: 0), Colors.white.withValues(alpha: .35), Colors.white.withValues(alpha: 0)]))),
                      ),
                    ),
                  ),
                ),
                widget.busy
                    ? SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5, color: fg))
                    : Row(mainAxisSize: MainAxisSize.min, children: [
                        if (widget.icon != null) ...[Icon(widget.icon, color: fg), const SizedBox(width: 8)],
                        Text(widget.label, style: TextStyle(color: fg, fontSize: 17, fontWeight: FontWeight.w800)),
                      ]),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Radar pulsé : recherche de chauffeur en cours
class PulseRadar extends StatefulWidget {
  final Color color;
  final double size;
  final Widget? center;
  const PulseRadar({super.key, required this.color, this.size = 160, this.center});
  @override
  State<PulseRadar> createState() => _PulseRadarState();
}

class _PulseRadarState extends State<PulseRadar> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2400))..repeat();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        width: widget.size,
        height: widget.size,
        child: AnimatedBuilder(
          animation: _c,
          builder: (_, __) => CustomPaint(
            painter: _RadarPainter(_c.value, widget.color),
            child: Center(child: widget.center),
          ),
        ),
      );
}

class _RadarPainter extends CustomPainter {
  final double t;
  final Color color;
  _RadarPainter(this.t, this.color);
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.width / 2;
    for (var i = 0; i < 3; i++) {
      final p = (t + i / 3) % 1;
      canvas.drawCircle(c, r * p, Paint()..color = color.withValues(alpha: (1 - p) * .5)..style = PaintingStyle.stroke..strokeWidth = 2);
    }
    // balayage
    final sweep = Paint()
      ..shader = SweepGradient(colors: [color.withValues(alpha: 0), color.withValues(alpha: .35)], stops: const [.75, 1], transform: GradientRotation(t * 2 * math.pi)).createShader(Rect.fromCircle(center: c, radius: r));
    canvas.drawCircle(c, r * .92, sweep);
    canvas.drawCircle(c, 9, Paint()..color = color);
  }

  @override
  bool shouldRepaint(covariant _RadarPainter old) => old.t != t;
}

/// Apparition en fondu + glissement (pour listes et panneaux)
class FadeSlideIn extends StatelessWidget {
  final Widget child;
  final int delayMs;
  const FadeSlideIn({super.key, required this.child, this.delayMs = 0});
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Duration(milliseconds: 450 + delayMs),
        curve: Interval(delayMs / (450 + delayMs), 1, curve: Curves.easeOutCubic),
        builder: (_, v, child) => Opacity(opacity: v, child: Transform.translate(offset: Offset(0, (1 - v) * 18), child: child)),
        child: child,
      );
}

/// Effet de chargement « shimmer »
class Shimmer extends StatefulWidget {
  final double height, width, radius;
  const Shimmer({super.key, this.height = 16, this.width = double.infinity, this.radius = 10});
  @override
  State<Shimmer> createState() => _ShimmerState();
}

class _ShimmerState extends State<Shimmer> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1300))..repeat();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        builder: (_, __) => Container(
          height: widget.height,
          width: widget.width,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(widget.radius),
            gradient: LinearGradient(
              begin: Alignment(-1 + _c.value * 3, 0),
              end: Alignment(_c.value * 3, 0),
              colors: const [Color(0x0A0B1220), Color(0x170B1220), Color(0x0A0B1220)],
            ),
          ),
        ),
      );
}

/// Marqueur de véhicule avec halo pulsé
class PulsingDot extends StatefulWidget {
  final Color color;
  final IconData? icon;
  const PulsingDot({super.key, required this.color, this.icon});
  @override
  State<PulsingDot> createState() => _PulsingDotState();
}

class _PulsingDotState extends State<PulsingDot> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800))..repeat();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        builder: (_, __) => Stack(alignment: Alignment.center, children: [
          Container(
            width: 18 + 26 * _c.value,
            height: 18 + 26 * _c.value,
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: widget.color.withValues(alpha: 1 - _c.value), width: 2)),
          ),
          Container(
            width: widget.icon == null ? 16 : 32,
            height: widget.icon == null ? 16 : 32,
            decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color, border: Border.all(color: Colors.white, width: 2.5), boxShadow: [BoxShadow(color: widget.color, blurRadius: 14)]),
            child: widget.icon == null ? null : Icon(widget.icon, size: 18, color: Palette.deep),
          ),
        ]),
      );
}

/// Écran de démarrage animé : le « T » se trace puis la destination s'allume.
class AnimatedSplash extends StatefulWidget {
  final bool driver;
  final String? message;
  final VoidCallback? onRetry;
  const AnimatedSplash({super.key, this.driver = false, this.message, this.onRetry});
  @override
  State<AnimatedSplash> createState() => _AnimatedSplashState();
}

class _AnimatedSplashState extends State<AnimatedSplash> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600))..forward();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        // écran de démarrage : fond foncé, moment de marque (logo clair)
        backgroundColor: Palette.deep,
        body: Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            AnimatedBuilder(
              animation: _c,
              builder: (_, __) => CustomPaint(size: const Size(150, 150), painter: _LogoPainter(_c.value, widget.driver)),
            ),
            const SizedBox(height: 24),
            FadeTransition(
              opacity: CurvedAnimation(parent: _c, curve: const Interval(.6, 1)),
              child: Image.asset('assets/brand/wordmark.png', package: 'taago_core', height: 44),
            ),
            if (widget.message != null) ...[
              const SizedBox(height: 28),
              Padding(padding: const EdgeInsets.symmetric(horizontal: 32), child: Text(widget.message!, textAlign: TextAlign.center, style: const TextStyle(color: Palette.muted))),
              if (widget.onRetry != null) TextButton(onPressed: widget.onRetry, child: const Text('Réessayer')),
            ],
          ]),
        ),
      );
}

class _LogoPainter extends CustomPainter {
  final double t;
  final bool driver;
  _LogoPainter(this.t, this.driver);
  @override
  void paint(Canvas canvas, Size s) {
    final k = s.width / 512;
    canvas.scale(k);
    final colors = driver ? const [Color(0xFFFFE28A), Color(0xFFFFC53D), Color(0xFFFF8A00)] : const [Palette.emerald, Palette.cyan, Palette.violet];
    final stroke = Paint()
      ..shader = LinearGradient(colors: colors).createShader(const Rect.fromLTWH(118, 130, 276, 210))
      ..style = PaintingStyle.stroke
      ..strokeWidth = 46
      ..strokeCap = StrokeCap.round;
    final bar = Path()..moveTo(118, 176)..cubicTo(190, 132, 322, 132, 394, 176);
    final stem = Path()..moveTo(256, 150)..lineTo(256, 330);
    void drawPartial(Path p, double f) {
      for (final m in p.computeMetrics()) canvas.drawPath(m.extractPath(0, m.length * f.clamp(0, 1)), stroke);
    }
    drawPartial(bar, Curves.easeOutCubic.transform((t / .45).clamp(0, 1)));
    drawPartial(stem, Curves.easeOutCubic.transform(((t - .3) / .4).clamp(0, 1)));
    final dot = Curves.elasticOut.transform(((t - .65) / .35).clamp(0, 1));
    final dotColor = driver ? Palette.emerald : Palette.sun;
    canvas.drawCircle(const Offset(256, 398), 40 * dot, Paint()..color = dotColor.withValues(alpha: .3)..style = PaintingStyle.stroke..strokeWidth = 10);
    canvas.drawCircle(const Offset(256, 398), 24 * dot, Paint()..color = dotColor);
  }

  @override
  bool shouldRepaint(covariant _LogoPainter old) => old.t != t;
}

/// Logo « marque » : symbole + logotype (ou nom de la marque white label)
class BrandLogo extends StatelessWidget {
  final Branding branding;
  final double height;
  final bool driver;
  const BrandLogo({super.key, required this.branding, this.height = 40, this.driver = false});
  @override
  Widget build(BuildContext context) {
    if (branding.appName == 'Taago') {
      return Row(mainAxisSize: MainAxisSize.min, children: [
        Image.asset(driver ? 'assets/brand/driver-mark.png' : 'assets/brand/mark.png', package: 'taago_core', height: height),
        SizedBox(width: height * .28),
        Image.asset('assets/brand/wordmark.png', package: 'taago_core', height: height * .78),
      ]);
    }
    return Row(mainAxisSize: MainAxisSize.min, children: [
      if (branding.logoUrl != null) Image.network(branding.logoUrl!, height: height),
      SizedBox(width: height * .25),
      ShaderMask(
        shaderCallback: (r) => brandGradient(branding).createShader(r),
        child: Text(branding.appName, style: TextStyle(fontSize: height * .7, fontWeight: FontWeight.w900, color: Colors.white)),
      ),
    ]);
  }
}
