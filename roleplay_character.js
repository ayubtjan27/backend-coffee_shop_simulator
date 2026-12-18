const express = require('express');
const { readAuth, resolveDevice, transaction, connectAccount } = require('./roleplay_cloud');

const GENDERS = new Set(['male', 'female', 'other']);
const RELIGIONS = new Set(['islam', 'protestant', 'catholic', 'hindu', 'buddhist', 'confucian', 'other', 'none']);
const USERNAME = /^[a-z0-9_]{3,24}$/;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

const ACCOUNT = `SELECT p.id AS player_id, a.username, a.last_sync
  FROM roleplay.cloud_accounts a JOIN roleplay.players p ON p.id = a.player_id WHERE p.token_hash = $1`;
const PROFILE = `SELECT a.username, a.last_sync, c.gender, c.age, c.religion, c.revision, g.email
  FROM roleplay.cloud_accounts a JOIN roleplay.players p ON p.id = a.player_id
  LEFT JOIN roleplay.character_profiles c ON c.player_id = a.player_id
  LEFT JOIN roleplay.google_identities g ON g.player_id = a.player_id WHERE p.token_hash = $1`;

const failure = (status, error) => ({ status, body: { error } });
const success = (body, status = 200) => ({ status, body });

function validCharacter(body) {
  return body && GENDERS.has(body.gender) && Number.isInteger(body.age) && body.age >= 18 && body.age <= 120
    && RELIGIONS.has(body.religion);
}

async function readCharacter(client, tokenHash) {
  const { rows: [row] } = await client.query(PROFILE, [tokenHash]);
  if (!row) return { username: '', email: '', character: null, last_sync: '' };
  const { username, email, last_sync, gender, age, religion, revision } = row;
  return { username, email: email ?? '', last_sync: last_sync ?? '',
    character: revision === null ? null : { gender, age, religion, revision } };
}

async function linkGoogle(client, playerId, identity) {
  const { rowCount } = await client.query(`INSERT INTO roleplay.google_identities (player_id, google_sub, email)
    VALUES ($1, $2, $3) ON CONFLICT (player_id) DO UPDATE SET email = EXCLUDED.email
    WHERE roleplay.google_identities.google_sub = EXCLUDED.google_sub`, [playerId, identity.google_sub, identity.email]);
  return rowCount === 1;
}

function characterRouter(pool) {
  const router = express.Router();
  router.use(readAuth, async (req, _res, next) => {
    req.deviceHash = req.roleplayTokenHash;
    req.roleplayTokenHash = await resolveDevice(pool, req.deviceHash);
    next();
  });

  router.get('/', async (req, res) => {
    res.json(await readCharacter(pool, req.roleplayTokenHash));
  });

  router.post('/', async (req, res) => {
    const { username, gender, age, religion, google_attempt: attempt } = req.body ?? {};
    if (!validCharacter(req.body) || typeof username !== 'string' || !USERNAME.test(username)
        || (attempt !== undefined && (typeof attempt !== 'string' || !UUID.test(attempt)))) {
      return res.status(400).json({ error: 'invalid_character' });
    }
    const result = await transaction(pool, async client => {
      const tokenHash = await resolveDevice(client, req.deviceHash);
      let identity;
      if (attempt) {
        const { rows } = await client.query(`SELECT google_sub, email FROM roleplay.google_signins
          WHERE id = $1 AND source_hash = $2 AND expires_at > now() AND google_sub IS NOT NULL FOR UPDATE`,
        [attempt, req.deviceHash]);
        [identity] = rows;
        if (!identity) return failure(410, 'google_attempt_expired');
      }
      const connected = await connectAccount(client, username, '', req.deviceHash, tokenHash);
      if (connected.status !== 200) return failure(409, 'username_unavailable');
      const { rows: [account] } = await client.query(ACCOUNT, [tokenHash]);
      if (!account) return failure(409, 'username_unavailable');
      if (identity && !await linkGoogle(client, account.player_id, identity)) return failure(409, 'identity_unavailable');
      const { rowCount } = await client.query(`INSERT INTO roleplay.character_profiles (player_id, gender, age, religion)
        VALUES ($1, $2, $3, $4) ON CONFLICT (player_id) DO NOTHING`, [account.player_id, gender, age, religion]);
      if (!rowCount) return failure(409, 'character_exists');
      if (attempt) await client.query('DELETE FROM roleplay.google_signins WHERE id = $1', [attempt]);
      return success(await readCharacter(client, tokenHash), 201);
    }, attempt ? 'identity_unavailable' : 'username_unavailable');
    return res.status(result.status).json(result.body);
  });

  router.put('/', async (req, res) => {
    const { gender, age, religion, revision } = req.body ?? {};
    if (!validCharacter(req.body) || !Number.isInteger(revision) || revision < 1 || revision >= 2147483647) {
      return res.status(400).json({ error: 'invalid_character' });
    }
    const result = await transaction(pool, async client => {
      const { rowCount } = await client.query(`UPDATE roleplay.character_profiles c SET gender = $2, age = $3,
        religion = $4, revision = nextval('roleplay.character_revision_seq') FROM roleplay.players p
        WHERE p.id = c.player_id AND p.token_hash = $1 AND c.revision = $5`,
      [req.roleplayTokenHash, gender, age, religion, revision]);
      const current = await readCharacter(client, req.roleplayTokenHash);
      if (rowCount) return success(current);
      return current.character ? failure(409, 'character_revision_changed') : failure(404, 'character_missing');
    });
    return res.status(result.status).json(result.body);
  });

  router.delete('/', async (req, res) => {
    const rawRevision = req.query.revision;
    const revision = Number(rawRevision);
    if (typeof rawRevision !== 'string' || !/^[1-9]\d{0,9}$/.test(rawRevision) || revision > 2147483647) {
      return res.status(400).json({ error: 'invalid_character' });
    }
    const result = await transaction(pool, async client => {
      const { rowCount } = await client.query(`DELETE FROM roleplay.character_profiles c USING roleplay.players p
        WHERE p.id = c.player_id AND p.token_hash = $1 AND c.revision = $2`, [req.roleplayTokenHash, revision]);
      const current = await readCharacter(client, req.roleplayTokenHash);
      return !rowCount && current.character ? failure(409, 'character_revision_changed') : success(current);
    });
    return res.status(result.status).json(result.body);
  });

  return router;
}

module.exports = { characterRouter, readCharacter, linkGoogle, ACCOUNT, UUID, success, failure };
