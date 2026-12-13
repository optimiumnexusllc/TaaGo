import { esc, HostedContext } from './provider';

/** Gabarit commun des pages de paiement servies par l'API (sobre, lisible en 3G, sans ressource externe) */
export function hostedShell(ctx: HostedContext, inner: string) {
  const c = /^#[0-9a-f]{3,8}$/i.test(ctx.primaryColor) ? ctx.primaryColor : '#00d69b';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Paiement ${esc(ctx.appName)}</title><meta name="robots" content="noindex">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f5f7;color:#14171f;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.c{box-sizing:border-box;width:min(420px,94vw);background:#fff;border-radius:20px;padding:26px 22px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
.brand{font-weight:700;color:${c};letter-spacing:.2px}h1{font-size:30px;margin:8px 0 2px}.muted{color:#5d6472;margin:0 0 14px}.small{font-size:13px}
.box{background:#f6f7f9;border-radius:14px;padding:14px 16px;margin:14px 0}.num{font-size:24px;font-weight:700;letter-spacing:1px}
label{display:block;font-size:14px;color:#5d6472;margin:12px 0 4px}input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #d5d9e0;border-radius:12px;font:inherit;background:#fff}
.btn{display:block;width:100%;margin-top:16px;padding:14px;border:0;border-radius:12px;background:${c};color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer}
.ok{color:#0a7d4f;font-weight:600}.warn{color:#9a5b00;font-weight:600}.err{color:#b42318}.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:#fff3d6;color:#7a4b00;margin-left:6px}
ol{padding-left:20px;margin:6px 0}</style></head>
<body><main class="c"><div class="brand">${esc(ctx.appName)}${ctx.mode === 'test' ? '<span class="tag">mode test</span>' : ''}</div>${inner}</main></body></html>`;
}
