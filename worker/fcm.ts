// Сповіщення в мобільний застосунок через Firebase Cloud Messaging (HTTP v1).
// Android отримує їх напряму, iPhone — через Apple (ключ APNs додається в консолі Firebase).
import { b64u } from './webpush';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

function parse(raw?: string): ServiceAccount | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as ServiceAccount;
    return j.project_id && j.client_email && j.private_key ? j : null;
  } catch {
    return null;
  }
}

export const fcmReady = (raw?: string) => parse(raw) !== null;

let cached: { email: string; token: string; exp: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.email === sa.client_email && cached.exp > now + 60) return cached.token;
  const enc = new TextEncoder();
  const part = (o: unknown) => b64u(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64u(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google OAuth ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { email: sa.client_email, token: j.access_token, exp: now + j.expires_in };
  return j.access_token;
}

// 'gone' — застосунок видалили з телефона, токен треба прибрати з бази.
export async function sendFcm(
  raw: string,
  token: string,
  note: { title: string; body: string; url: string; tag: string },
): Promise<'ok' | 'gone' | 'error'> {
  const sa = parse(raw)!;
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(sa)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: note.title, body: note.body },
        data: { url: note.url },
        android: { priority: 'HIGH', notification: { channel_id: 'trenuno', tag: note.tag } },
        apns: {
          headers: { 'apns-priority': '10', 'apns-collapse-id': note.tag.slice(0, 64) },
          payload: { aps: { sound: 'default', 'thread-id': note.tag } },
        },
      },
    }),
  });
  if (res.ok) return 'ok';
  const text = await res.text();
  if (res.status === 404 || /UNREGISTERED/.test(text)) return 'gone';
  console.error('fcm status', res.status, text.slice(0, 300));
  return 'error';
}
