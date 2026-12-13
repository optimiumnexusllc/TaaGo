import { Body, Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/auth';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Post('webhook/:provider')
  async webhook(@Param('provider') provider: string, @Headers() headers: Record<string, any>, @Req() req: Request & { rawBody?: Buffer }, @Body() body: any) {
    await this.payments.handleWebhook(provider, headers, req.rawBody ?? Buffer.from(JSON.stringify(body ?? {})), body);
    return { received: true };
  }

  /** Webhook propre à une marque : signature vérifiée avec les identifiants de cette marque */
  @Public()
  @Post('webhook/:provider/t/:tenantId')
  async tenantWebhook(
    @Param('provider') provider: string,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Headers() headers: Record<string, any>,
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: any,
  ) {
    await this.payments.handleWebhook(provider, headers, req.rawBody ?? Buffer.from(JSON.stringify(body ?? {})), body, tenantId);
    return { received: true };
  }

  /** Page de paiement servie par l'API : code marchand (USSD) ou script d'agrégateur */
  @Public()
  @Get('pay/:reference')
  async payPage(@Param('reference') ref: string, @Res() res: Response) {
    const html = await this.payments.hostedPage(ref.replace(/[^\w-]/g, ''));
    if (!html) throw new NotFoundException('Paiement introuvable');
    res.set('Cache-Control', 'no-store').type('html').send(html);
  }

  /** Le client envoie la référence du SMS de l'opérateur (formulaire de la page ou appli) */
  @Public()
  @Post('pay/:reference/declare')
  async declare(@Param('reference') ref: string, @Body() body: { txId?: string; phone?: string }, @Req() req: Request, @Res() res: Response) {
    const clean = ref.replace(/[^\w-]/g, '');
    const wantsHtml = String(req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded');
    try {
      const p = await this.payments.declareManual(clean, body?.txId ?? '', body?.phone);
      if (!wantsHtml) return res.json({ reference: p.reference, status: p.status });
    } catch (e) {
      if (!wantsHtml) throw e;
      const html = await this.payments.hostedPage(clean);
      if (!html) throw e;
      const msg = (e as Error).message.replace(/[&<>"']/g, '');
      return res.status(400).type('html').send(html.replace('<form', `<p class="err">${msg}</p><form`));
    }
    res.redirect(303, `../${clean}`);
  }

  /** Page de retour après paiement : l'app la détecte et ferme le navigateur intégré */
  @Public()
  @Get('return/:reference')
  async back(@Param('reference') ref: string, @Res() res: Response) {
    const p = await this.payments.refresh(ref).catch(() => null);
    const ok = p?.status === 'succeeded';
    res.type('html').send(resultPage(ok));
  }

  // ---- Fournisseur de test (PAYMENTS_MOCK=true) ----
  @Public()
  @Get('mock/:reference')
  mockPage(@Param('reference') ref: string, @Res() res: Response) {
    if (!this.payments.mockEnabled()) throw new NotFoundException();
    res.type('html').send(
      `<!doctype html><meta name=viewport content="width=device-width"><body style="font-family:sans-serif;padding:30px">` +
        `<h3>Paiement de test</h3><p>Référence ${ref.replace(/[^\w-]/g, '')}</p>` +
        `<form method=post action="${ref.replace(/[^\w-]/g, '')}/confirm"><button style="padding:12px 24px">Payer</button></form></body>`,
    );
  }

  @Public()
  @Post('mock/:reference/confirm')
  mockConfirm(@Param('reference') ref: string, @Body() body: { success?: boolean }) {
    return this.payments.mockConfirm(ref, body?.success !== false);
  }
}

/** Page affichée dans le navigateur après un paiement mobile money */
function resultPage(ok: boolean) {
  const color = ok ? '#00f5a8' : '#ffc53d';
  const icon = ok
    ? '<path d="M19 33l9 9 17-19" fill="none" stroke="#00f5a8" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'
    : '<path d="M32 18v16M32 44v1" fill="none" stroke="#ffc53d" stroke-width="5" stroke-linecap="round"/>';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Paiement</title><link rel="icon" href="/favicon.svg"><meta name="theme-color" content="#05070D">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 30% 0%,${color}22,transparent 60%),#05070d;color:#e8eef9;font:16px/1.5 Inter,system-ui,sans-serif;text-align:center}
.c{padding:36px 28px;max-width:360px;border-radius:24px;background:rgba(15,22,38,.8);border:1px solid rgba(148,163,184,.16);animation:pop .6s cubic-bezier(.2,.8,.2,1) both}
@keyframes pop{from{opacity:0;transform:translateY(20px) scale(.96)}}svg{width:84px;height:84px}
path{stroke-dasharray:60;stroke-dashoffset:60;animation:d .8s .3s forwards}@keyframes d{to{stroke-dashoffset:0}}
circle{animation:p 2s infinite}@keyframes p{50%{opacity:.4}}h1{font-size:22px;margin:14px 0 6px}p{color:#8b97ad;margin:0}</style></head>
<body><div class="c"><img src="/taago-wordmark.svg" alt="Taago" style="height:28px"><br><br>
<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="${color}" stroke-opacity=".3" stroke-width="4"/>${icon}</svg>
<h1>${ok ? 'Paiement reçu' : 'Paiement en cours de vérification'}</h1><p>Vous pouvez revenir à l’application.</p></div></body></html>`;
}
