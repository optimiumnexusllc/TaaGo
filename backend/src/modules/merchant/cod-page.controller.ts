import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEnum } from 'class-validator';
import { Public } from '../../common/auth';
import { PaymentMethod } from '../../database/entities';
import { MerchantService } from './merchant.service';

class PayCodDto {
  @IsEnum(PaymentMethod) readonly method!: PaymentMethod;
}

type CodInfo = Awaited<ReturnType<MerchantService['codInfo']>>;

/** Nombre de demandes de paiement autorisées par minute et par adresse IP */
const PAY_LIMIT_PER_MINUTE = 10;
const ONE_MINUTE_MS = 60_000;

// Caractères spéciaux du HTML : « a<b » contient « < » (remplacé), « abc » n'en contient aucun.
// Essai : https://regex101.com/?regex=%5B%26%3C%3E%22%27%5D&testString=a%3Cb
const HTML_SPECIAL = /[&<>"']/g;

// Couleur hexadécimale : « #ff8a1f » accepté, « red » ou « #ff8a1f;x » refusés.
// Essai : https://regex101.com/?regex=%5E%23%5B0-9a-fA-F%5D%7B3%2C8%7D%24&testString=%23ff8a1f
const HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/;

const escapeHtml = (s: string): string =>
  s.replace(HTML_SPECIAL, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const money = (amount: number, currency: string): string => `${amount.toLocaleString('fr-FR')} ${currency}`;

/**
 * Paiement d'un colis par son destinataire, sans application.
 * Le SMS « un colis arrive » contient le lien /c/:rideId?r=clé : la clé est signée par le serveur,
 * seul le destinataire la reçoit. Le paiement part vers SON numéro (celui que l'expéditeur a saisi).
 */
@ApiTags('public')
@Controller('public/cod')
export class CodApiController {
  constructor(private readonly merchant: MerchantService) {}

  @Public() @Get(':rideId')
  info(@Param('rideId', ParseUUIDPipe) rideId: string, @Query('r') key: string): Promise<CodInfo> {
    return this.merchant.codInfo(rideId, key);
  }

  @Public() @Throttle({ default: { limit: PAY_LIMIT_PER_MINUTE, ttl: ONE_MINUTE_MS } }) @Post(':rideId/pay')
  pay(@Param('rideId', ParseUUIDPipe) rideId: string, @Query('r') key: string, @Body() dto: PayCodDto): ReturnType<MerchantService['payCodOnline']> {
    return this.merchant.payCodOnline(rideId, key, dto.method);
  }
}

/** Page légère (3G, petit écran) servie hors du préfixe /api/v1 */
@ApiExcludeController()
@Controller('c')
export class CodPageController {
  constructor(private readonly merchant: MerchantService) {}

  @Public() @Get(':rideId') @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async page(@Param('rideId') rideId: string, @Query('r') key: string): Promise<string> {
    const info = await this.merchant.codInfo(rideId, key).catch(() => null);
    if (!info) return CodPageController.shell('Lien invalide', '<p>Ce lien de paiement n’est pas valide. Vérifiez le SMS reçu.</p>');
    return CodPageController.render(rideId, key, info);
  }

  static render(rideId: string, key: string, i: CodInfo): string {
    const color = HEX_COLOR.test(i.color ?? '') ? i.color : '#ff8a1f';
    const head = `<div class="muted">${escapeHtml(i.app)}${i.seller ? ` · envoyé par ${escapeHtml(i.seller)}` : ''}</div>
<h1>${escapeHtml(i.item)}</h1><div class="price" style="color:${color}">${escapeHtml(money(i.amount, i.currency))}</div>`;
    if (i.paid) return CodPageController.shell('Colis payé', `<div class="card">${head}<p class="ok">✔ Ce colis est payé. Donnez votre code de livraison au livreur à la remise.</p></div>`);
    if (!i.open) return CodPageController.shell('Livraison terminée', `<div class="card">${head}<p>Cette livraison n’est plus en cours.</p></div>`);
    if (!i.methods.length) return CodPageController.shell('Payer mon colis', `<div class="card">${head}<p>Aucun portefeuille mobile n’est disponible pour le moment. Contactez l’expéditeur.</p></div>`);
    const options = i.methods
      .map((m, n) => `<label class="opt"><input type="radio" name="m" value="${escapeHtml(m.method)}"${n === 0 ? ' checked' : ''}> ${escapeHtml(m.label)}</label>`)
      .join('');
    const api = `/api/v1/public/cod/${encodeURIComponent(rideId)}`;
    const q = `?r=${encodeURIComponent(key)}`;
    return CodPageController.shell('Payer mon colis', `<div class="card">${head}
<p class="muted">${i.cash ? 'Payez ici par mobile money, ou en espèces au livreur à la remise.' : 'Payez par mobile money : le livreur vous remet le colis dès que le paiement est confirmé. Vous ne donnez pas d’argent au livreur.'}</p></div>
<form class="card" id="f"><div class="muted">Payer avec</div>${options}
<button style="background:${color}">Payer ${escapeHtml(money(i.amount, i.currency))}</button><div id="out" class="muted"></div></form>
<script>
const f=document.getElementById('f'),out=document.getElementById('out');
f.addEventListener('submit',async(e)=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;out.textContent='Demande envoyée…';
 try{const r=await fetch('${api}/pay${q}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method:f.m.value})});const j=await r.json();
  if(!r.ok){out.textContent=j.message||'Paiement impossible pour le moment';b.disabled=false;return}
  if(j.checkoutUrl&&(/^https:\/\//.test(j.checkoutUrl)||j.checkoutUrl.startsWith(location.origin+'/'))){location.href=j.checkoutUrl;return}
  out.textContent=j.instructions||'Validez le paiement sur votre téléphone (code secret mobile money).';poll()}catch(_){out.textContent='Réseau indisponible, réessayez';b.disabled=false}});
async function poll(){try{const j=await (await fetch('${api}${q}')).json();if(j.paid){f.innerHTML='<p class="ok">✔ Paiement reçu. Donnez votre code de livraison au livreur.</p>';return}
 if(j.lastStatus==='failed'||j.lastStatus==='cancelled'){out.textContent='Paiement refusé ou annulé : réessayez, ou choisissez un autre portefeuille.';f.querySelector('button').disabled=false;return}}catch(_){}setTimeout(poll,4000)}
</script>`);
  }

  static shell(title: string, body: string): string {
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f5f5f4;color:#1c1917}main{max-width:480px;margin:auto;padding:18px}
.card{background:#fff;border-radius:16px;padding:18px;margin-bottom:14px;box-shadow:0 1px 3px #0001}h1{font-size:22px;margin:4px 0}
.price{font-size:28px;font-weight:800}.muted{color:#57534e;font-size:14px}.ok{background:#dcfce7;padding:14px;border-radius:12px}
.opt{display:flex;gap:10px;align-items:center;padding:12px;border:1px solid #d6d3d1;border-radius:10px;margin-top:8px;font-size:16px}
button{width:100%;padding:14px;border:0;border-radius:12px;color:#fff;font:inherit;font-size:17px;font-weight:700;margin-top:16px}button:disabled{opacity:.6}</style>
</head><body><main>${body}</main></body></html>`;
  }
}
