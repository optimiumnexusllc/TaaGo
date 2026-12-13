import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';
import { Public } from '../../common/auth';

/**
 * Page web de suivi partagée par SMS / WhatsApp : /t/:token
 * Aucune donnée n'est incluse dans le HTML ; la page interroge l'API publique de
 * suivi toutes les 5 s et anime le véhicule sur une carte sombre.
 */
@ApiExcludeController()
@Controller('t')
export class TrackPageController {
  @Public()
  @Get(':token')
  page(@Param('token') token: string, @Res() res: Response) {
    const safe = token.replace(/[^A-Za-z0-9_-]/g, '');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https://*.basemaps.cartocdn.com; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; connect-src 'self'");
    res.type('html').send(PAGE.replace('__TOKEN__', safe));
  }
}

const PAGE = `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Suivi de trajet · Taago</title>
<meta name="theme-color" content="#05070D">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta property="og:title" content="Suivez ce trajet en direct"><meta property="og:image" content="/og-image.png">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet">
<style>
:root{--brand:#00f5a8;--brand-2:#22d3ee;--brand-3:#7c5cff;--sun:#ffc53d;--bg:#05070d;--card:rgba(15,22,38,.78);--line:rgba(148,163,184,.16);--ink:#e8eef9;--muted:#8b97ad;--ease:cubic-bezier(.2,.8,.2,1)}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif}
#map{position:fixed;inset:0}
.top{position:fixed;top:0;left:0;right:0;z-index:500;display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top) + 14px) 16px 14px;background:linear-gradient(var(--bg),transparent)}
.top img{height:30px}.top .live{margin-left:auto;font-size:12px;font-weight:700;color:var(--brand);display:flex;align-items:center;gap:7px;padding:5px 11px;border-radius:99px;background:rgba(0,245,168,.12)}
.top .live:before{content:'';width:7px;height:7px;border-radius:50%;background:var(--brand);animation:ping 1.6s infinite}
@keyframes ping{0%{box-shadow:0 0 0 0 rgba(0,245,168,.7)}100%{box-shadow:0 0 0 10px transparent}}
.sheet{position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 12px);z-index:500;max-width:520px;margin:0 auto;padding:18px;border-radius:22px;background:var(--card);backdrop-filter:blur(18px) saturate(140%);border:1px solid var(--line);box-shadow:0 30px 60px -20px rgba(0,0,0,.7);animation:up .7s var(--ease) both}
@keyframes up{from{opacity:0;transform:translateY(40px)}}
h1{font:700 21px/1.2 'Space Grotesk',Inter,sans-serif;margin:0 0 4px;letter-spacing:-.01em}
.sub{color:var(--muted);margin:0 0 14px;font-size:14px}
.steps{display:flex;gap:6px;margin:0 0 16px}.steps i{flex:1;height:5px;border-radius:5px;background:rgba(148,163,184,.18);overflow:hidden;position:relative}
.steps i.on{background:linear-gradient(90deg,var(--brand),var(--brand-2))}
.steps i.now:after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.8),transparent);animation:sweep 1.6s infinite}
@keyframes sweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
.driver{display:flex;gap:12px;align-items:center;padding:12px;border-radius:16px;background:rgba(255,255,255,.04);border:1px solid var(--line)}
.av{width:44px;height:44px;border-radius:14px;display:grid;place-items:center;font:700 18px 'Space Grotesk',Inter,system-ui,sans-serif;color:#04110c;background:linear-gradient(135deg,var(--brand),var(--brand-2))}
.plate{margin-left:auto;font:700 13px 'Space Grotesk',Inter,system-ui,sans-serif;letter-spacing:.08em;padding:6px 10px;border-radius:8px;background:#fff;color:#0b1220}
.route{display:grid;gap:6px;margin-top:12px;font-size:14px}.route div{display:flex;gap:10px;align-items:center}
.route b{width:10px;height:10px;border-radius:50%;flex:none}.muted{color:var(--muted)}
.car{width:20px;height:20px;border-radius:50%;background:var(--brand);border:3px solid #fff;box-shadow:0 0 20px var(--brand);position:relative}
.car:after{content:'';position:absolute;inset:-3px;border-radius:50%;border:2px solid var(--brand);animation:radar 2s infinite}
@keyframes radar{to{transform:scale(3.2);opacity:0}}
.pin{width:16px;height:16px;border-radius:50%;border:3px solid #fff}
.done{text-align:center;padding:10px 0}.done svg{width:64px;height:64px}
.done path{stroke-dasharray:60;stroke-dashoffset:60;animation:draw .8s .2s var(--ease) forwards}@keyframes draw{to{stroke-dashoffset:0}}
.leaflet-container{background:#0a0f1c}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style></head><body>
<div id="map"></div>
<div class="top"><img src="/taago-mark.svg" alt=""><img src="/taago-wordmark.svg" alt="Taago" style="height:22px"><span class="live" id="live">En direct</span></div>
<div class="sheet" id="sheet"><h1>Chargement du trajet…</h1><div class="steps"><i class="now"></i><i></i><i></i><i></i></div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"></script>
<script>
const TOKEN='__TOKEN__';
const RKEY=new URLSearchParams(location.search).get('r')||'';
const STEPS={searching:0,scheduled:0,accepted:1,arrived:2,in_progress:3,completed:4};
const LABEL={searching:['Recherche d’un chauffeur','Un instant…'],scheduled:['Course réservée','Le chauffeur sera attribué avant l’heure prévue'],accepted:['Le chauffeur arrive','En route vers le point de départ'],arrived:['Le chauffeur est arrivé','Au point de prise en charge'],in_progress:['En route','Trajet en cours vers la destination'],completed:['Arrivé à destination','Le trajet est terminé'],no_driver:['Aucun chauffeur trouvé','La demande a expiré']};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HAS_MAP=typeof L!=='undefined';
const map=HAS_MAP?L.map('map',{zoomControl:false,attributionControl:true}).setView([12.6392,-8.0029],14):null;
if(HAS_MAP)L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{attribution:'© OpenStreetMap © CARTO',subdomains:'abcd',maxZoom:19}).addTo(map);
const icon=(cls,color)=>!HAS_MAP?null:L.divIcon({className:'',html:'<div class="'+cls+'" style="background:'+color+'"></div>',iconSize:[20,20],iconAnchor:[10,10]});
let car,pick,drop,line,fitted=false;
function animateTo(m,lat,lng){const f=m.getLatLng(),t0=performance.now();(function s(t){const p=Math.min(1,(t-t0)/1500),e=1-Math.pow(1-p,3);m.setLatLng([f.lat+(lat-f.lat)*e,f.lng+(lng-f.lng)*e]);if(p<1)requestAnimationFrame(s)})(t0)}
async function tick(){
  let r; try{r=await (await fetch('/api/v1/public/track/'+TOKEN)).json()}catch(e){return}
  if(!r||!r.status){document.getElementById('sheet').innerHTML='<h1>Lien invalide ou expiré</h1>';return}
  const st=r.status.startsWith('cancelled')?'cancelled':r.status;
  if(HAS_MAP&&!pick){pick=L.marker([r.pickup.lat,r.pickup.lng],{icon:icon('pin','#22d3ee')}).addTo(map);drop=L.marker([r.dropoff.lat,r.dropoff.lng],{icon:icon('pin','#ffc53d')}).addTo(map);
    line=L.polyline([[r.pickup.lat,r.pickup.lng],[r.dropoff.lat,r.dropoff.lng]],{color:'#22d3ee',weight:4,opacity:.55,dashArray:'8 10'}).addTo(map)}
  const pos=r.driver&&r.driver.position;
  if(HAS_MAP&&pos){if(!car)car=L.marker([pos.lat,pos.lng],{icon:icon('car','#00f5a8'),zIndexOffset:1000}).addTo(map);else animateTo(car,pos.lat,pos.lng)}
  if(HAS_MAP&&!fitted){map.fitBounds(L.latLngBounds([[r.pickup.lat,r.pickup.lng],[r.dropoff.lat,r.dropoff.lng]].concat(pos?[[pos.lat,pos.lng]]:[])),{padding:[60,60],paddingBottomRight:[0,260]});fitted=true}
  const [title,sub]=LABEL[st]||['Course annulée','Ce trajet a été annulé'];
  const n=STEPS[st]??-1;
  const steps=[0,1,2,3].map(i=>'<i class="'+(i<n?'on':i===n?'on now':'')+'"></i>').join('');
  let html='<h1>'+esc(title)+'</h1><p class="sub">'+esc(sub)+'</p><div class="steps">'+steps+'</div>';
  if(st==='completed')html='<div class="done"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="rgba(0,245,168,.25)" stroke-width="4"/><path d="M19 33l9 9 17-19" fill="none" stroke="#00f5a8" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg></div>'+html;
  if(r.driver)html+='<div class="driver"><div class="av">'+esc((r.driver.firstName||'C')[0])+'</div><div><b>'+esc(r.driver.firstName||'Chauffeur')+'</b><div class="muted" style="font-size:13px">'+esc(r.driver.vehicle)+'</div></div>'+(r.driver.plate?'<span class="plate">'+esc(r.driver.plate)+'</span>':'')+'</div>';
  html+='<div class="route"><div><b style="background:#22d3ee"></b>'+esc(r.pickup.address||'Départ')+'</div><div><b style="background:#ffc53d"></b>'+esc(r.dropoff.address||'Arrivée')+'</div></div>';
  if(r.canRemember&&RKEY)html+='<div id="mem" style="margin-top:14px"><p class="sub">Vous recevez souvent des colis ici ? Mémorisez ce lieu : vos expéditeurs habituels pourront vous faire livrer sans le décrire. Ils ne verront jamais l’emplacement exact.</p><input id="lmk" maxlength="300" placeholder="Repère (ex. portail vert, derrière la mosquée)" style="width:100%;padding:10px;border-radius:10px;border:1px solid #444;background:transparent;color:inherit;margin:6px 0"><button onclick="remember()" style="width:100%;padding:12px;border:0;border-radius:12px;background:#00f5a8;font-weight:700">Mémoriser ce lieu</button> <button onclick="forget()" style="width:100%;padding:10px;border:0;background:transparent;color:inherit;text-decoration:underline">Effacer mon adresse mémorisée</button></div>';
  document.getElementById('sheet').innerHTML=html;
  if(['completed','cancelled','no_driver'].includes(st)){document.getElementById('live').textContent='Terminé';clearInterval(timer)}
}
async function remember(){const r=await fetch('/api/v1/public/track/'+TOKEN+'/remember',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({landmark:document.getElementById('lmk').value,key:RKEY})});document.getElementById('mem').innerHTML=r.ok?'<p class="sub">✔ Lieu mémorisé. Vous pouvez l’effacer à tout moment depuis ce lien.</p>':'<p class="sub">Impossible pour le moment.</p>'}
async function forget(){await fetch('/api/v1/public/track/'+TOKEN+'/forget',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:RKEY})});document.getElementById('mem').innerHTML='<p class="sub">Adresse effacée.</p>'}
const timer=setInterval(tick,5000);tick();
</script></body></html>`;
