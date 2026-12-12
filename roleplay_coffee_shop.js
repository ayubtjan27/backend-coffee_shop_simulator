const express = require('express');

const MAX_INTEGER = 2147483647;
const MINIMUM = {
  cash: 0, reputation: 0, cups_sold: 0, player_exp: 0, business_exp: 0,
  gross_revenue: 0, total_buyers: 0, stamina: 0, max_stamina: 1,
  business_level: 1, player_level: 1, bar_upgrade_level: 1, day_count: 1,
};

function integer(value, min, max = MAX_INTEGER) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function validProgress(progress) {
  return progress && Object.keys(progress).length === Object.keys(MINIMUM).length + 1
    && Object.entries(MINIMUM).every(([key, min]) => integer(progress[key], min))
    && progress.reputation <= 100 && progress.stamina <= progress.max_stamina
    && typeof progress.is_open === 'boolean';
}

const READ_SAVE = 'SELECT revision, progress FROM roleplay_cafe.profiles WHERE roleplay_player_id = $1';

module.exports = function coffeeShopProgress(roleplayPool, gamePool) {
  const router = express.Router();

  router.use(async (req, res, next) => {
    const { rows: [owner] } = await roleplayPool.query(
      `SELECT p.id, to_jsonb(p)->>'username' AS username FROM roleplay.players p
       JOIN roleplay.player_job_contracts c ON c.player_id = p.id AND c.job_code = 'bartender'
       WHERE p.token_hash = $1`,
      [req.roleplayTokenHash],
    );
    if (!owner) return res.status(404).json({ error: 'roleplay_bartender_missing' });
    req.cafeOwner = owner.id;
    req.cafeUsername = owner.username;
    next();
  });

  router.get('/', async (req, res) => {
    const { rows: [save] } = await gamePool.query(READ_SAVE, [req.cafeOwner]);
    if (!save) return res.status(404).json({ error: 'coffee_shop_progress_missing' });
    res.json(save);
  });

  router.put('/', async (req, res) => {
    const { base_revision: base, progress } = req.body || {};
    if (!integer(base, 0, MAX_INTEGER - 1) || !validProgress(progress)) {
      return res.status(400).json({ error: 'invalid_coffee_shop_progress' });
    }
    const linked = req.cafeUsername != null;
    const saved = base === 0
      ? await gamePool.query(
        `INSERT INTO roleplay_cafe.profiles (roleplay_player_id, revision, progress${linked ? ', username' : ''})
         VALUES ($1, 1, $2${linked ? ', $3' : ''}) ON CONFLICT (roleplay_player_id) DO NOTHING RETURNING revision`,
        linked ? [req.cafeOwner, progress, req.cafeUsername] : [req.cafeOwner, progress],
      )
      : await gamePool.query(
        `UPDATE roleplay_cafe.profiles SET revision = revision + 1, progress = $2, updated_at = now()${linked ? ', username = $4' : ''}
         WHERE roleplay_player_id = $1 AND revision = $3 RETURNING revision`,
        linked ? [req.cafeOwner, progress, base, req.cafeUsername] : [req.cafeOwner, progress, base],
      );
    if (saved.rowCount) return res.json(saved.rows[0]);

    // A retry after a committed write may have lost its response.
    const { rows: [previous] } = await gamePool.query(
      `SELECT revision, progress = $2::jsonb AS matches FROM roleplay_cafe.profiles WHERE roleplay_player_id = $1`,
      [req.cafeOwner, progress],
    );
    if (previous?.revision === base + 1 && previous.matches) return res.json({ revision: previous.revision });
    res.status(409).json({ error: 'coffee_shop_revision_conflict' });
  });

  return router;
};
