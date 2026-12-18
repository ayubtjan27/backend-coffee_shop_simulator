const { createHash, randomBytes, randomUUID } = require('node:crypto');
const express = require('express');

const ITEM_TYPES = new Set(['water_bottle', 'flashlight', 'notebook']);
const ZONES = new Set(['starter_hub', 'city_district', 'coffee_shop_district']);
const MAX_INTEGER = 2147483647;
const hash = value => createHash('sha256').update(value).digest('hex');
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

const JOB_FIELDS = {
  world_day: value => integer(value, 0, 100000),
  bartender_employed: value => typeof value === 'boolean',
  bartender_shift: value => integer(value, 0, 3),
  bartender_chosen_at: value => integer(value, 0, MAX_INTEGER),
  bartender_last_opened_shift: value => integer(value, -1441, MAX_INTEGER),
  bartender_first_shift: value => Array.isArray(value) && value.length === 2
    && value.every(minute => integer(minute, -1440, MAX_INTEGER)) && value[0] <= value[1],
  bartender_tutorial_orders: value => integer(value, 0, 3),
  bartender_orientation_pending: value => typeof value === 'boolean',
};

function validJobState(fields) {
  return Object.entries(JOB_FIELDS).every(([key, test]) => fields[key] === undefined || test(fields[key]))
    && (fields.bartender_employed !== true || fields.is_bartender_contract_signed);
}

function validEquipment(value) {
  if (!isMap(value) || !isMap(value.inventory) || !isMap(value.drops)) return false;
  if (value.held !== '' && !ITEM_TYPES.has(value.held)) return false;
  const amounts = Object.entries(value.inventory);
  if (!amounts.every(([item, count]) => ITEM_TYPES.has(item) && Number.isSafeInteger(count) && count > 0)) {
    return false;
  }
  if (amounts.reduce((total, [, count]) => total + count, 0) > 32) return false;
  const drops = Object.entries(value.drops);
  return drops.length <= 64 && drops.every(([id, item]) =>
    /^[a-z0-9_]{1,40}$/.test(id) && isMap(item) && ITEM_TYPES.has(item.type)
      && ZONES.has(item.zone) && Array.isArray(item.position) && item.position.length === 3
      && item.position.every(p => Number.isFinite(p) && Math.abs(p) <= 620));
}

function readAuth(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(req.get('authorization') || '');
  if (!match) return res.status(401).json({ error: 'roleplay_token_required' });
  req.roleplayTokenHash = hash(match[1].toLowerCase());
  next();
}

async function resolveDevice(pool, tokenHash) {
  try {
    const { rows: [player] } = await pool.query(
      'SELECT p.token_hash FROM roleplay.cloud_devices d JOIN roleplay.players p ON p.id = d.player_id WHERE d.token_hash = $1',
      [tokenHash],
    );
    return player?.token_hash ?? tokenHash;
  } catch (error) {
    if (error.code === '42P01' || error.code === '42501') return tokenHash;
    throw error;
  }
}

async function transaction(pool, operation, conflict = 'cloud_link_unavailable') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query(result.status >= 400 ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return { status: 409, body: { error: conflict } };
    throw error;
  } finally {
    client.release();
  }
}

function unavailable() {
  return { status: 409, body: { error: 'cloud_link_unavailable' } };
}

function send(res, result) {
  return res.status(result.status).json(result.body);
}

async function connectAccount(client, username, code, deviceHash, canonicalHash) {
  const { rows: [matched] } = await client.query(
    `SELECT p.id AS player_id, a.last_sync, p.token_hash
     FROM roleplay.players p LEFT JOIN roleplay.cloud_accounts a ON a.player_id = p.id
     WHERE p.username = $1 FOR UPDATE OF p`,
    [username],
  );
  if (matched?.token_hash === canonicalHash) {
    return { status: 200, body: { username, last_sync: matched.last_sync ?? '' } };
  }
  if (code) {
    const { rows: [paired] } = await client.query(
      `UPDATE roleplay.cloud_accounts
       SET pairing_hash = NULL, pairing_expires = NULL
       WHERE username = $1 AND pairing_hash = $2 AND pairing_expires > now()
       RETURNING player_id, last_sync`,
      [username, hash(code)],
    );
    if (!paired || deviceHash !== canonicalHash) return unavailable();
    const existing = await client.query('SELECT id FROM roleplay.players WHERE token_hash = $1', [deviceHash]);
    if (existing.rowCount) return unavailable();
    await client.query(
      'INSERT INTO roleplay.cloud_devices (token_hash, player_id) VALUES ($1, $2)',
      [deviceHash, paired.player_id],
    );
    return { status: 200, body: { username, last_sync: paired.last_sync ?? '' } };
  }
  if (matched || deviceHash !== canonicalHash) return unavailable();
  await client.query(
    `INSERT INTO roleplay.players (id, token_hash, sync_revision, player_level, player_xp, camera_mode)
     VALUES ($1, $2, 1, 1, 0, 'third_person_follow') ON CONFLICT (token_hash) DO NOTHING`,
    [randomUUID(), canonicalHash],
  );
  const { rows: [player] } = await client.query(
    `UPDATE roleplay.players SET username = $2, updated_at = now()
     WHERE token_hash = $1 AND (username IS NULL OR username = $2) RETURNING id`,
    [canonicalHash, username],
  );
  if (!player) return unavailable();
  await client.query(
    'INSERT INTO roleplay.cloud_accounts (player_id, username) VALUES ($1, $2) ON CONFLICT (player_id) DO NOTHING',
    [player.id, username],
  );
  return { status: 200, body: { username, last_sync: '' } };
}

async function readCafe(gamePool, playerId, hasContract) {
  if (!hasContract) return null;
  const { rows: [row] } = await gamePool.query(
    'SELECT revision, progress FROM roleplay_cafe.profiles WHERE roleplay_player_id = $1',
    [playerId],
  );
  return row ?? null;
}

const READ_ACCOUNT = `SELECT a.player_id, a.backup, a.last_sync FROM roleplay.cloud_accounts a
    JOIN roleplay.players p ON p.id = a.player_id WHERE p.token_hash = $1`;

function cloudRouter(pool, gamePool, readProfile, toSnapshot) {
  const router = express.Router();
  router.use(readAuth);
  router.use(async (req, _res, next) => {
    req.deviceHash = req.roleplayTokenHash;
    req.roleplayTokenHash = await resolveDevice(pool, req.deviceHash);
    next();
  });

  router.get('/account', async (req, res) => {
    const { rows: [account] } = await pool.query(
      `SELECT p.username, GREATEST(p.updated_at, a.last_sync) AS last_sync FROM roleplay.players p
       LEFT JOIN roleplay.cloud_accounts a ON a.player_id = p.id
       WHERE p.token_hash = $1 AND p.username IS NOT NULL`,
      [req.roleplayTokenHash],
    );
    if (!account) return res.status(404).json({ error: 'cloud_account_missing' });
    res.json({ username: account.username, last_sync: account.last_sync ?? '' });
  });

  router.post('/account', async (req, res) => {
    const { username, code = '' } = req.body || {};
    if (typeof username !== 'string' || !/^[a-z0-9_]{3,24}$/.test(username)
        || typeof code !== 'string' || (code && !/^[a-f0-9]{48}$/.test(code))) {
      return res.status(400).json({ error: 'invalid_cloud_identity' });
    }
    return send(res, await transaction(pool, client =>
      connectAccount(client, username, code, req.deviceHash, req.roleplayTokenHash)));
  });

  router.post('/pairing', async (req, res) => {
    const code = randomBytes(24).toString('hex');
    const saved = await pool.query(
      `UPDATE roleplay.cloud_accounts a SET pairing_hash = $2, pairing_expires = now() + interval '10 minutes'
       FROM roleplay.players p WHERE a.player_id = p.id AND p.token_hash = $1`,
      [req.roleplayTokenHash, hash(code)],
    );
    if (!saved.rowCount) return res.status(404).json({ error: 'cloud_account_missing' });
    res.json({ code });
  });

  router.put('/backup', async (req, res) => {
    const { revision, cafe_revision: cafeRevision, world_minute: minute, equipment } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision <= 0 || revision > MAX_INTEGER
        || !Number.isSafeInteger(cafeRevision) || cafeRevision < 0 || cafeRevision > MAX_INTEGER
        || !Number.isInteger(minute) || minute < 0 || minute >= 1440 || !validEquipment(equipment)) {
      return res.status(400).json({ error: 'invalid_cloud_backup' });
    }
    return send(res, await transaction(pool, async client => {
      const { rows: [account] } = await client.query(READ_ACCOUNT + ' FOR UPDATE OF a, p', [req.roleplayTokenHash]);
      if (!account) return { status: 404, body: { error: 'cloud_account_missing' } };
      const { rows: [row] } = await client.query(readProfile, [req.roleplayTokenHash, 'bartender']);
      if (row.sync_revision !== revision) {
        return { status: 409, body: { error: 'cloud_profile_revision_changed' } };
      }
      const profile = await extendProfile(client, req.roleplayTokenHash, toSnapshot(row));
      const coffeeShop = await readCafe(gamePool, account.player_id, profile.fields.is_bartender_contract_signed);
      if (profile.fields.is_bartender_contract_signed && (!coffeeShop || coffeeShop.revision !== cafeRevision)) {
        return { status: 409, body: { error: 'cloud_coffee_shop_revision_changed' } };
      }
      profile.fields.world_minute = minute;
      profile.fields.equipment = equipment;
      const { rows: [stored] } = await client.query(
        'UPDATE roleplay.cloud_accounts SET backup = $2, last_sync = now() WHERE player_id = $1 RETURNING last_sync',
        [account.player_id, { profile, coffee_shop: coffeeShop }],
      );
      return { status: 200, body: stored };
    }));
  });

  router.get('/backup', async (req, res) => {
    const { rows: [account] } = await pool.query(READ_ACCOUNT, [req.roleplayTokenHash]);
    if (!account) return res.status(404).json({ error: 'cloud_account_missing' });

    const { rows: [row] } = await pool.query(readProfile, [req.roleplayTokenHash, 'bartender']);
    const profile = toSnapshot(row);
    const coffeeShop = await readCafe(gamePool, account.player_id, profile.fields.is_bartender_contract_signed);
    const synced = {
      last_sync: account.last_sync ?? '',
      current_profile_revision: profile.revision,
      current_cafe_revision: coffeeShop?.revision ?? 0,
    };
    if (account.backup && req.query.latest !== '1') return res.json({ ...account.backup, ...synced });
    await extendProfile(pool, req.roleplayTokenHash, profile);
    return res.json({ profile, coffee_shop: coffeeShop, ...synced });
  });
  return router;
}

async function extendProfile(pool, tokenHash, snapshot) {
  try {
    const { rows: [row] } = await pool.query(
      `SELECT e.clock_minute, e.equipment, to_jsonb(e)->'job_state' AS job_state FROM roleplay.cloud_player_extensions e
       JOIN roleplay.players p ON p.id = e.player_id WHERE p.token_hash = $1`,
      [tokenHash],
    );
    if (row?.clock_minute != null) snapshot.fields.world_minute = row.clock_minute;
    if (row?.equipment != null) snapshot.fields.equipment = row.equipment;
    if (isMap(row?.job_state)) Object.assign(snapshot.fields, row.job_state);
  } catch (error) {
    if (error.code !== '42P01' && error.code !== '42501') throw error;
  }
  return snapshot;
}

async function updateExtensions(client, playerId, state) {
  const jobState = Object.fromEntries(Object.keys(JOB_FIELDS)
    .filter(key => state[key] !== undefined).map(key => [key, state[key]]));
  if (state.world_minute === undefined && state.equipment === undefined && !Object.keys(jobState).length) return;
  const { rows: [availability] } = await client.query(
    `SELECT has_table_privilege(to_regclass('roleplay.cloud_player_extensions'), 'INSERT') AS enabled,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('roleplay.cloud_player_extensions')
        AND attname = 'job_state' AND NOT attisdropped) AS jobs`,
  );
  if (!availability.enabled) return;
  if (availability.jobs) {
    await client.query(
      `INSERT INTO roleplay.cloud_player_extensions (player_id, clock_minute, equipment, job_state)
       VALUES ($1, $2, $3, $4) ON CONFLICT (player_id) DO UPDATE SET
       clock_minute = COALESCE(EXCLUDED.clock_minute, roleplay.cloud_player_extensions.clock_minute),
       equipment = COALESCE(EXCLUDED.equipment, roleplay.cloud_player_extensions.equipment),
       job_state = COALESCE(roleplay.cloud_player_extensions.job_state, '{}'::jsonb) || EXCLUDED.job_state`,
      [playerId, state.world_minute ?? null, state.equipment ?? null, jobState],
    );
    return;
  }
  await client.query(
    `INSERT INTO roleplay.cloud_player_extensions (player_id, clock_minute, equipment)
     VALUES ($1, $2, $3) ON CONFLICT (player_id) DO UPDATE SET
       clock_minute = COALESCE(EXCLUDED.clock_minute, roleplay.cloud_player_extensions.clock_minute),
       equipment = COALESCE(EXCLUDED.equipment, roleplay.cloud_player_extensions.equipment)`,
    [playerId, state.world_minute ?? null, state.equipment ?? null],
  );
}

module.exports = {
  cloudRouter, readAuth, resolveDevice, extendProfile, updateExtensions, validEquipment, validJobState,
  transaction, connectAccount, hash,
};
