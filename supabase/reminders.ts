import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import webpush from 'npm:web-push@3.6.7';

const project = Deno.env.get('SUPABASE_URL')!;
const db = createClient(project, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const origin = 'https://justcheri31.github.io';
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
}

async function constantTimeMatch(left: string, right: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(right), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
  const expected = await crypto.subtle.sign('HMAC', key, encoder.encode(right));
  return crypto.subtle.verify('HMAC', key, expected, encoder.encode(left));
}

type Device = {user_id: string; endpoint: string; p256dh: string; auth_key: string};
type Settings = {private_notifications: boolean; profanity: boolean; intensity: number};
type Keys = {purr_vapid_public: string; purr_vapid_private: string; purr_cron_token: string};

function message(settings: Settings, sequence: number) {
  if (settings.private_notifications) return 'Your workout reminder is ready.';
  if (sequence === 2 && settings.intensity >= 6 && settings.profanity) return 'Get your ass moving. We have discussed this.';
  const lines = sequence === 0
    ? ['Put your shoes on. This is not a committee decision.', 'Your calendar is not a decorative object.']
    : ['Your excuses are getting more exercise than you are.', 'Are your legs waiting for a software update?'];
  return lines[crypto.getRandomValues(new Uint32Array(1))[0] % lines.length];
}

async function send(device: Device, body: string, keys: Keys) {
  try {
    await webpush.sendNotification({endpoint: device.endpoint, keys: {p256dh: device.p256dh, auth: device.auth_key}}, JSON.stringify({body}), {
      TTL: 15 * 60, timeout: 8000, urgency: 'normal',
      vapidDetails: { subject: `${origin}/purr-pressure/`, publicKey: keys.purr_vapid_public, privateKey: keys.purr_vapid_private },
    });
    return true;
  } catch (error) {
    const status = (error as {statusCode?: number}).statusCode;
    if (status === 404 || status === 410) await db.from('purr_push_devices').delete().eq('user_id', device.user_id).eq('endpoint', device.endpoint);
    console.error('Push delivery failed', status ?? 'network');
    return false;
  }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  if (request.method !== 'POST') return reply(405, {error: 'POST required'});
  const cronToken = request.headers.get('x-purr-cron');
  const accessToken = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!cronToken && !accessToken) return reply(401, {error: 'Authentication required'});

  let userId: string | undefined;
  if (!cronToken) {
    const {data, error} = await db.auth.getUser(accessToken!);
    if (error || !data.user?.email_confirmed_at) return reply(401, {error: 'Authentication required'});
    userId = data.user.id;
    const member = await db.from('purr_members').select('user_id').eq('user_id', userId).maybeSingle();
    if (member.error || !member.data) return reply(403, {error: 'Invitation required'});
  }

  const {data: keys, error: keyError} = await db.rpc('purr_reminder_keys') as {data: Keys; error: unknown};
  if (keyError || !keys?.purr_vapid_private || !keys?.purr_cron_token) return reply(503, {error: 'Reminders are unavailable'});
  if (cronToken) {
    if (!(await constantTimeMatch(cronToken, keys.purr_cron_token))) return reply(401, {error: 'Authentication required'});
    const {data: devices, error} = await db.rpc('purr_claim_reminders');
    if (error) { console.error('Reminder query failed', error.code); return reply(503, {error: 'Reminder query failed'}); }
    const outcomes = await Promise.all(devices.map((device: Device & Settings & {sequence: number}) => send(device, message(device, device.sequence), keys)));
    return reply(200, {attempted: outcomes.length, delivered: outcomes.filter(Boolean).length});
  }

  const input = await request.json().catch(() => null);
  if (typeof input?.endpoint !== 'string' || input.endpoint.length > 2048) return reply(400, {error: 'Device required'});
  const [device, settings] = await Promise.all([
    db.from('purr_push_devices').select('*').eq('user_id', userId!).eq('endpoint', input.endpoint).maybeSingle(),
    db.from('purr_preferences').select('private_notifications, profanity, intensity').eq('user_id', userId!).maybeSingle(),
  ]);
  if (device.error || settings.error || !device.data || !settings.data) return reply(404, {error: 'Device is not registered to this account'});
  const now = new Date();
  const limit = await db.from('purr_push_deliveries').insert({user_id: userId, endpoint: device.data.endpoint, day: now.toISOString().slice(0, 10), slot: `test-${Math.floor(now.getTime() / 60000)}`});
  if (limit.error?.code === '23505') return reply(429, {error: 'Wait a minute to send another test'});
  if (limit.error) return reply(503, {error: 'Reminders are unavailable'});
  const delivered = await send(device.data, message(settings.data, 0), keys);
  return delivered ? reply(200, {delivered: true}) : reply(502, {error: 'The device did not accept the test reminder'});
});
