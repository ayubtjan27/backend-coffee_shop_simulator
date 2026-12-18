const { createHash, randomBytes, randomUUID } = require('node:crypto');
const express = require('express');
const { readAuth, resolveDevice, transaction, hash } = require('./roleplay_cloud');
const { readCharacter, linkGoogle, ACCOUNT, UUID, success, failure } = require('./roleplay_character');

const HEX_TOKEN = /^[a-f0-9]{64}$/;

function configuration() {
  const { ROLEPLAY_GOOGLE_CLIENT_ID: clientId, ROLEPLAY_GOOGLE_CLIENT_SECRET: clientSecret,
    ROLEPLAY_GOOGLE_REDIRECT_URI: redirectUri } = process.env;
  return clientId && clientSecret && redirectUri?.startsWith('https://') ? { clientId, clientSecret, redirectUri } : null;
}

function googleUrl(config, state, verifier) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code',
    scope: 'openid email', state, prompt: 'select_account',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return url.href;
}

async function verifiedGoogleUser(config, code, verifier) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    body: new URLSearchParams({ code, code_verifier: verifier, grant_type: 'authorization_code',
      client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri }),
  });
  if (!response.ok) return null;
  const { access_token: token } = await response.json();
  if (!token) return null;
  // Only accept identity fetched directly from Google using the code exchanged by this server.
  const result = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) return null;
  const user = await result.json();
  return user.email_verified === true && typeof user.sub === 'string' && user.sub.length > 0 && user.sub.length <= 255
    && typeof user.email === 'string' && user.email.length <= 254 && user.email.includes('@') ? user : null;
}

function browserMessage(res, status, text) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  return res.status(status).type('html').send(`<!doctype html><html lang="id"><meta charset="utf-8"><title>Warga Indo</title><h1>Warga Indo</h1><p>${text}</p></html>`);
}

async function finishSignin(client, attemptId, sourceHash, sessionHash) {
  const { rows: [attempt] } = await client.query(`SELECT google_sub, email, failed FROM roleplay.google_signins
    WHERE id = $1 AND source_hash = $2 AND session_hash = $3 AND expires_at > now() FOR UPDATE`,
  [attemptId, sourceHash, sessionHash]);
  if (!attempt) return failure(410, 'google_attempt_expired');
  if (attempt.failed) return failure(400, 'google_signin_failed');
  if (!attempt.google_sub) return success({ status: 'pending' }, 202);

  const canonicalHash = await resolveDevice(client, sourceHash);
  const { rows: [source] } = await client.query(ACCOUNT + ' FOR UPDATE OF p', [canonicalHash]);
  const { rows: [owner] } = await client.query(`SELECT g.player_id, p.token_hash FROM roleplay.google_identities g
    JOIN roleplay.players p ON p.id = g.player_id WHERE g.google_sub = $1`, [attempt.google_sub]);
  if (source && owner && source.player_id !== owner.player_id) return failure(409, 'identity_unavailable');
  if (source) {
    if (!await linkGoogle(client, source.player_id, attempt)) return failure(409, 'identity_unavailable');
    return success({ status: 'connected', ...await readCharacter(client, canonicalHash) });
  }
  if (!owner) return success({ status: 'registration_required', email: attempt.email });

  const { rows: [device] } = await client.query(`INSERT INTO roleplay.cloud_devices (token_hash, player_id)
    VALUES ($1, $2) ON CONFLICT (token_hash) DO UPDATE SET player_id = EXCLUDED.player_id
    WHERE roleplay.cloud_devices.player_id = EXCLUDED.player_id RETURNING player_id`, [sessionHash, owner.player_id]);
  if (!device) return failure(409, 'identity_unavailable');
  await linkGoogle(client, owner.player_id, attempt);
  return success({ status: 'restore_required', ...await readCharacter(client, owner.token_hash) });
}

function googleRouter(pool) {
  const router = express.Router();

  router.post('/start', readAuth, async (req, res) => {
    const config = configuration();
    if (!config) return res.status(503).json({ error: 'google_not_configured' });
    const { session_token: token } = req.body ?? {};
    if (typeof token !== 'string' || !HEX_TOKEN.test(token) || hash(token) === req.roleplayTokenHash) {
      return res.status(400).json({ error: 'invalid_google_attempt' });
    }
    const state = randomBytes(32).toString('hex');
    const verifier = randomBytes(32).toString('base64url');
    const id = randomUUID();
    await pool.query('DELETE FROM roleplay.google_signins WHERE expires_at <= now()');
    await pool.query(`INSERT INTO roleplay.google_signins (id, state_hash, source_hash, session_hash, verifier)
      VALUES ($1, $2, $3, $4, $5)`, [id, hash(state), req.roleplayTokenHash, hash(token), verifier]);
    return res.json({ attempt: id, authorization_url: googleUrl(config, state, verifier) });
  });

  router.get('/callback', async (req, res) => {
    const config = configuration();
    const { state, code } = req.query;
    if (!config || typeof state !== 'string' || !HEX_TOKEN.test(state)) {
      return browserMessage(res, 400, 'Permintaan login tidak valid. Kembali ke game untuk memulai lagi.');
    }
    const { rows: [attempt] } = await pool.query(`UPDATE roleplay.google_signins signin SET verifier = NULL
      FROM (SELECT id, verifier FROM roleplay.google_signins WHERE state_hash = $1 AND expires_at > now()
        AND verifier IS NOT NULL FOR UPDATE) pending WHERE signin.id = pending.id
      RETURNING signin.id, pending.verifier`, [hash(state)]);
    if (!attempt) return browserMessage(res, 410, 'Permintaan login sudah digunakan atau kedaluwarsa.');
    let user = null;
    if (typeof code === 'string' && code.length <= 2048) {
      try { user = await verifiedGoogleUser(config, code, attempt.verifier); } catch { /* provider unavailable */ }
    }
    await pool.query(`UPDATE roleplay.google_signins SET google_sub = $2, email = $3, failed = $4
      WHERE id = $1 AND expires_at > now()`, [attempt.id, user?.sub ?? null, user?.email ?? null, !user]);
    return user ? browserMessage(res, 200, 'Akun Google sudah diverifikasi. Kembali ke game untuk melanjutkan.')
      : browserMessage(res, 400, 'Verifikasi Google belum selesai. Kembali ke game untuk mencoba lagi.');
  });

  router.post('/finish', readAuth, async (req, res) => {
    const { attempt, session_token: token } = req.body ?? {};
    if (typeof attempt !== 'string' || !UUID.test(attempt) || typeof token !== 'string' || !HEX_TOKEN.test(token)) {
      return res.status(400).json({ error: 'invalid_google_attempt' });
    }
    const result = await transaction(pool, client => finishSignin(client, attempt, req.roleplayTokenHash, hash(token)),
      'identity_unavailable');
    return res.status(result.status).json(result.body);
  });

  return router;
}

module.exports = googleRouter;
