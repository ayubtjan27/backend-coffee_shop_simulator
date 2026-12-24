const { randomUUID } = require('node:crypto');
const express = require('express');
const coffeeShopProgress = require('./roleplay_coffee_shop');
const { cloudRouter, readAuth, resolveDevice, extendProfile, updateExtensions, validEquipment, validJobState } = require('./roleplay_cloud');
const { characterRouter } = require('./roleplay_character');
const { avatarsRouter } = require('./roleplay_avatars');
const { attributesRouter } = require('./roleplay_attributes');
const googleRouter = require('./roleplay_google');

const MODES = new Set(['first_person_hands', 'second_person_back', 'third_person_follow']);
const ZONES = new Set(['starter_hub', 'city_district', 'coffee_shop_district']);
const MAX_INTEGER = 2147483647;

const READ_PROFILE = [
  'SELECT p.sync_revision, p.player_level, p.player_xp, p.camera_mode,',
  '       j.job_level, j.job_xp, c.zone_id, c.pos_x, c.pos_y, c.pos_z, c.rotation_y',
  'FROM roleplay.players p',
  'LEFT JOIN roleplay.player_job_contracts j ON j.player_id = p.id AND j.job_code = $2',
  'LEFT JOIN roleplay.player_checkpoints c ON c.player_id = p.id',
  'WHERE p.token_hash = $1',
].join('\n');

function integer(value, minimum) {
  return Number.isSafeInteger(value) && value >= minimum && value <= MAX_INTEGER;
}

function validSnapshot(snapshot) {
  if (!snapshot || snapshot.schema_version !== 1 || !integer(snapshot.revision, 1)) return false;
  const state = snapshot.fields;
  if (!state || !integer(state.player_level, 1) || !integer(state.player_xp, 0)
      || !integer(state.bartender_level, 1) || !integer(state.bartender_xp, 0)
      || typeof state.is_bartender_contract_signed !== 'boolean'
      || typeof state.has_checkpoint !== 'boolean'
      || !ZONES.has(state.last_zone_id) || !MODES.has(state.camera_mode)
      || !Number.isFinite(state.last_rotation) || Math.abs(state.last_rotation) > 7) return false;

  if (state.world_minute !== undefined && (!integer(state.world_minute, 0) || state.world_minute >= 1440)) return false;
  if (state.equipment !== undefined && !validEquipment(state.equipment)) return false;
  if (!validJobState(state)) return false;

  if (!state.is_bartender_contract_signed && (state.bartender_level !== 1 || state.bartender_xp !== 0)) return false;
  if (state.is_bartender_contract_signed && !state.has_checkpoint) return false;
  const position = state.last_position;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return false;
  const [x, y, z] = position;
  if (state.last_zone_id === 'coffee_shop_district') {
    return state.has_checkpoint && state.is_bartender_contract_signed
      && Math.abs(x) < 80 && Math.abs(z) < 80 && y > -1 && y < 9;
  }
  return Math.abs(x) <= 598 && Math.abs(z) <= 598 && y > -1 && y < 30;
}

function toSnapshot(row) {
  return {
    schema_version: 1,
    revision: row.sync_revision,
    fields: {
      player_level: row.player_level,
      player_xp: row.player_xp,
      bartender_level: row.job_level ?? 1,
      bartender_xp: row.job_xp ?? 0,
      is_bartender_contract_signed: row.job_level !== null,
      has_checkpoint: row.zone_id !== null,
      last_zone_id: row.zone_id ?? 'starter_hub',
      last_position: [row.pos_x ?? 0, row.pos_y ?? 0, row.pos_z ?? 0],
      last_rotation: row.rotation_y ?? 0,
      camera_mode: row.camera_mode,
    },
  };
}

async function updateProfile(pool, tokenHash, snapshot) {
  const client = await pool.connect();
  const state = snapshot.fields;
  const time = new Date();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO roleplay.players (id, token_hash, sync_revision, player_level, player_xp, camera_mode) '
      + 'VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (token_hash) DO NOTHING RETURNING id',
      [randomUUID(), tokenHash, snapshot.revision, state.player_level, state.player_xp, state.camera_mode],
    );
    const { rows: [player] } = await client.query(
      'SELECT id, sync_revision FROM roleplay.players WHERE token_hash = $1 FOR UPDATE', [tokenHash],
    );
    const { rows: [previous] } = await client.query(READ_PROFILE, [tokenHash, 'bartender']);

    if (snapshot.revision < player.sync_revision) {
      await client.query('ROLLBACK');
      return { status: 409, snapshot: toSnapshot(previous) };
    }
    const current = toSnapshot(previous);
    if (inserted.rowCount === 0 && snapshot.revision === player.sync_revision) {
      await client.query('COMMIT');
      return { status: 200, snapshot: current };
    }
    if ((current.fields.is_bartender_contract_signed && !state.is_bartender_contract_signed)
        || (current.fields.has_checkpoint && !state.has_checkpoint)) {
      await client.query('ROLLBACK');
      return { status: 409, snapshot: current };
    }
    await client.query(
      'UPDATE roleplay.players SET sync_revision = $2, player_level = $3, player_xp = $4, '
      + 'camera_mode = $5, updated_at = $6 WHERE id = $1',
      [player.id, snapshot.revision, state.player_level, state.player_xp, state.camera_mode, time],
    );
    if (state.is_bartender_contract_signed) {
      await client.query(
        'INSERT INTO roleplay.player_job_contracts (player_id, job_code, job_level, job_xp) VALUES ($1, $2, $3, $4) '
        + 'ON CONFLICT (player_id, job_code) DO UPDATE SET job_level = EXCLUDED.job_level, job_xp = EXCLUDED.job_xp',
        [player.id, 'bartender', state.bartender_level, state.bartender_xp],
      );
    }
    if (state.has_checkpoint) {
      await client.query(
        'INSERT INTO roleplay.player_checkpoints (player_id, zone_id, pos_x, pos_y, pos_z, rotation_y, updated_at) '
        + 'VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (player_id) DO UPDATE SET '
        + 'zone_id = EXCLUDED.zone_id, pos_x = EXCLUDED.pos_x, pos_y = EXCLUDED.pos_y, '
        + 'pos_z = EXCLUDED.pos_z, rotation_y = EXCLUDED.rotation_y, updated_at = EXCLUDED.updated_at',
        [player.id, state.last_zone_id, ...state.last_position, state.last_rotation, time],
      );
    }
    await updateExtensions(client, player.id, state);
    const { rows: [stored] } = await client.query(READ_PROFILE, [tokenHash, 'bartender']);
    await client.query('COMMIT');
    return { status: 200, snapshot: toSnapshot(stored) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = function roleplayRouter(pool, gamePool) {
  const router = express.Router();

  router.use('/profile', readAuth, async (req, _res, next) => {
    req.roleplayTokenHash = await resolveDevice(pool, req.roleplayTokenHash);
    next();
  });

  router.use('/cloud', cloudRouter(pool, gamePool, READ_PROFILE, toSnapshot));
  router.use('/character', characterRouter(pool));
  router.use('/character-state', attributesRouter(pool));
  router.use('/avatars', avatarsRouter(pool));
  router.use('/auth/google', googleRouter(pool));

  router.get('/profile', async (req, res) => {
    const { rows: [row] } = await pool.query(READ_PROFILE, [req.roleplayTokenHash, 'bartender']);
    if (!row) return res.status(404).json({ error: 'roleplay_profile_missing' });
    res.json(await extendProfile(pool, req.roleplayTokenHash, toSnapshot(row)));
  });

  router.put('/profile', async (req, res) => {
    if (!validSnapshot(req.body)) return res.status(400).json({ error: 'invalid_roleplay_snapshot' });
    const result = await updateProfile(pool, req.roleplayTokenHash, req.body);
    res.status(result.status).json(await extendProfile(pool, req.roleplayTokenHash, result.snapshot));
  });

  router.use('/profile/coffee-shop', coffeeShopProgress(pool, gamePool));

  router.use((error, _req, res, _next) => {
    console.error('Roleplay storage failure:', error.code || error.name);
    res.status(503).json({ error: 'roleplay_storage_unavailable' });
  });

  return router;
};
