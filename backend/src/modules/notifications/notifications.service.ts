import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'crypto';
import { readFileSync } from 'fs';
import { sendWhatsAppOtp, whatsAppConfig } from './whatsapp';

/**
 * Envoi de SMS (OTP, alertes SOS) et de notifications push.
 * Fournisseurs SMS : console (dev), Orange SMS API, Twilio, Africa's Talking.
 * Les URL d'API sont celles documentées publiquement par chaque fournisseur ;
 * vérifiez-les avec votre contrat avant la mise en production.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger('Notifications');
  private orangeToken?: { value: string; exp: number };

  constructor(private readonly cfg: ConfigService) {}

  /**
   * Code de connexion : par WhatsApp quand l'app le demande, que c'est configuré (WHATSAPP_*) et accepté
   * par Meta, sinon par SMS. Sur demande seulement : Meta accepte aussi un numéro sans WhatsApp (l'échec
   * n'arrive qu'après, par webhook), l'utilisateur ne recevrait alors rien. Renvoie le canal utilisé, que l'application affiche (« code envoyé sur WhatsApp »).
   */
  async sendOtp(to: string, code: string, smsText: string, allowWhatsApp = true): Promise<'whatsapp' | 'sms'> {
    const wa = allowWhatsApp ? whatsAppConfig(process.env) : null;
    if (wa && (await sendWhatsAppOtp(to, code, wa, (url, init) => fetch(url, init)))) return 'whatsapp';
    if (wa) this.log.warn(`WhatsApp refusé pour ${to.slice(0, -4)}**** : envoi par SMS`);
    await this.sendSms(to, smsText);
    return 'sms';
  }

  async sendSms(to: string, text: string): Promise<void> {
    const provider = this.cfg.get<string>('sms.provider');
    try {
      switch (provider) {
        case 'orange':
          return await this.sendOrange(to, text);
        case 'twilio':
          return await this.sendTwilio(to, text);
        case 'africastalking':
          return await this.sendAfricasTalking(to, text);
        case 'console':
          this.log.log(`[SMS console] → ${to} : ${text}`);
          return;
        default:
          // aucun fournisseur configuré (production) : rien n'est journalisé, le contenu peut contenir un code
          this.log.warn(`SMS non envoyé vers ${to.slice(0, -4)}**** : SMS_PROVIDER non configuré`);
      }
    } catch (e) {
      // numéro masqué dans les journaux : seuls les 2 derniers chiffres
      this.log.error(`Échec SMS vers …${String(to).slice(-2)} : ${(e as Error).message}`);
      throw e;
    }
  }

  private async sendOrange(to: string, text: string) {
    const c = this.cfg.get('sms.orange');
    if (!this.orangeToken || this.orangeToken.exp < Date.now()) {
      const res = await fetch('https://api.orange.com/oauth/v3/token', {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      });
      const j: any = await res.json();
      if (!res.ok) throw new Error(`Orange OAuth ${res.status}`);
      this.orangeToken = { value: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
    }
    const sender = encodeURIComponent(c.senderAddress);
    const res = await fetch(`https://api.orange.com/smsmessaging/v1/outbound/${sender}/requests`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.orangeToken.value}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outboundSMSMessageRequest: {
          address: `tel:${to}`,
          senderAddress: c.senderAddress,
          senderName: this.cfg.get('sms.sender'),
          outboundSMSTextMessage: { message: text },
        },
      }),
    });
    if (!res.ok) throw new Error(`Orange SMS ${res.status}`);
  }

  private async sendTwilio(to: string, text: string) {
    const c = this.cfg.get('sms.twilio');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.accountSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${c.accountSid}:${c.authToken}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: c.from, Body: text }).toString(),
    });
    if (!res.ok) throw new Error(`Twilio ${res.status}`);
  }

  private async sendAfricasTalking(to: string, text: string) {
    const c = this.cfg.get('sms.africastalking');
    const res = await fetch('https://api.africastalking.com/version1/messaging', {
      method: 'POST',
      headers: { apiKey: c.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: c.username, to, message: text, from: this.cfg.get('sms.sender')! }).toString(),
    });
    if (!res.ok) throw new Error(`Africa's Talking ${res.status}`);
  }

  // ------------------------------------------------------------------ push
  private fcmToken?: { v: string; exp: number };
  private account?: { client_email: string; private_key: string; project_id: string } | null;
  /** Rappelé quand FCM signale un jeton mort (app désinstallée) pour l'effacer en base */
  onDeadToken?: (token: string) => Promise<void>;

  private serviceAccount() {
    if (this.account !== undefined) return this.account;
    try {
      // recommandé en production : un fichier secret (secret Docker), lisible par l'API seule
      const rawJson = process.env.FCM_SERVICE_ACCOUNT_FILE
        ? readFileSync(process.env.FCM_SERVICE_ACCOUNT_FILE, 'utf8')
        : process.env.FCM_SERVICE_ACCOUNT_JSON;
      if (process.env.FCM_SERVICE_ACCOUNT_JSON && process.env.NODE_ENV === 'production') {
        this.log.warn('Clé Firebase passée en variable d’environnement : préférez FCM_SERVICE_ACCOUNT_FILE (secret Docker)');
      }
      this.account = rawJson ? JSON.parse(rawJson) : null;
    } catch (e) {
      this.log.error(`Compte de service FCM illisible : ${(e as Error).message}`);
      this.account = null;
    }
    return this.account;
  }

  /** Jeton OAuth2 Google signé localement (JWT RS256), mis en cache ~55 min */
  private async accessToken() {
    if (this.fcmToken && this.fcmToken.exp > Date.now()) return this.fcmToken.v;
    const sa = this.serviceAccount()!;
    const tokenUrl = process.env.FCM_TOKEN_URL ?? 'https://oauth2.googleapis.com/token';
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: tokenUrl,
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    const j: any = await res.json();
    if (!res.ok || !j.access_token) throw new Error(`OAuth FCM ${res.status}`);
    this.fcmToken = { v: j.access_token, exp: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000 };
    return this.fcmToken.v;
  }

  /**
   * Notification push (Firebase Cloud Messaging, API HTTP v1). Indispensable pour
   * les offres de course quand l'app chauffeur est en arrière-plan ou fermée.
   * Priorité haute + canal Android « rides » pour sonner même en mode économie.
   * Sans compte de service configuré, la notification est seulement journalisée.
   */
  /**
   * Confidentialité : une notification transite par les serveurs de Google/Apple et
   * s'affiche sur l'écran verrouillé. Elle ne porte donc JAMAIS d'adresse, de nom, de
   * code ni de contenu de message : uniquement un texte neutre et des identifiants
   * techniques ; l'app récupère le détail par l'API, de façon authentifiée.
   */
  static readonly PUSH_DATA_KEYS = ['rideId', 'type', 'bidId', 'orderId', 'loadId', 'subscriptionId', 'payoutId'];

  async push(pushToken: string | undefined | null, title: string, body: string, rawData: Record<string, string> = {}) {
    if (!pushToken) return false;
    const data = Object.fromEntries(Object.entries(rawData).filter(([k]) => NotificationsService.PUSH_DATA_KEYS.includes(k)).map(([k, v]) => [k, String(v)]));
    const sa = this.serviceAccount();
    if (!sa) {
      this.log.debug(`[push non configuré] ${title} — ${body}`);
      return false;
    }
    const sendUrl = process.env.FCM_SEND_URL ?? `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
    try {
      const res = await fetch(sendUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: pushToken,
            notification: { title, body },
            data,
            android: { priority: 'HIGH', ttl: '60s', notification: { channel_id: data.type === 'ride_offer' ? 'rides' : 'default', sound: 'default' } },
            apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 404 || res.status === 400) {
        const j: any = await res.json().catch(() => ({}));
        const code = JSON.stringify(j);
        if (code.includes('UNREGISTERED') || code.includes('INVALID_ARGUMENT')) await this.onDeadToken?.(pushToken);
        return false;
      }
      if (!res.ok) throw new Error(`FCM ${res.status}`);
      return true;
    } catch (e) {
      this.log.warn(`Push échoué : ${(e as Error).message}`);
      return false;
    }
  }
}
