/**
 * Code de connexion par WhatsApp (API WhatsApp Cloud de Meta, modèle « authentication »).
 * Au Niger, WhatsApp arrive souvent plus vite et moins cher qu'un SMS ; si WhatsApp n'est pas
 * configuré ou refuse l'envoi (numéro sans WhatsApp, modèle non approuvé), l'appelant envoie un SMS.
 *
 * Variables : WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE, WHATSAPP_API_VERSION (v21.0 par défaut),
 * WHATSAPP_TEMPLATE_LANG (fr par défaut).
 */

export interface WhatsAppConfig {
  readonly token: string;
  readonly phoneId: string;
  readonly template: string;
  readonly version: string;
  readonly language: string;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/** Délai maximal d'un envoi WhatsApp avant de passer au SMS */
const SEND_TIMEOUT_MS = 8000;
const DEFAULT_VERSION = 'v21.0';
const DEFAULT_LANGUAGE = 'fr';

export const whatsAppConfig = (env: NodeJS.ProcessEnv): WhatsAppConfig | null => {
  const token = env.WHATSAPP_TOKEN?.trim();
  const phoneId = env.WHATSAPP_PHONE_ID?.trim();
  const template = env.WHATSAPP_TEMPLATE?.trim();
  if (!token || !phoneId || !template) return null;
  return { token, phoneId, template, version: env.WHATSAPP_API_VERSION?.trim() || DEFAULT_VERSION, language: env.WHATSAPP_TEMPLATE_LANG?.trim() || DEFAULT_LANGUAGE };
};

/** Corps du message : le code dans le texte et dans le bouton « Copier le code » */
export const otpPayload = (to: string, code: string, cfg: WhatsAppConfig): Record<string, unknown> => ({
  messaging_product: 'whatsapp',
  to: to.replace('+', ''),
  type: 'template',
  template: {
    name: cfg.template,
    language: { code: cfg.language },
    components: [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
    ],
  },
});

/** Envoie le code ; renvoie false (sans lever) si WhatsApp n'a pas pu l'accepter */
export const sendWhatsAppOtp = async (to: string, code: string, cfg: WhatsAppConfig, fetcher: FetchLike): Promise<boolean> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetcher(`https://graph.facebook.com/${cfg.version}/${cfg.phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(otpPayload(to, code, cfg)),
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};
