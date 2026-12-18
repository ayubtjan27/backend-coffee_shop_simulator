const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { readAuth, transaction } = require('./roleplay_cloud');

const schemaReady = new WeakMap();
const AVATAR_SCHEMA_SQL_PATH = path.join(__dirname, 'sql', 'roleplay_global_avatars.sql');

async function ensureSchema(pool) {
  let pending = schemaReady.get(pool);
  if (!pending) {
    pending = (async () => {
      const { rows: [state] } = await pool.query(
        `SELECT to_regclass('roleplay.global_avatars') IS NOT NULL AS avatars_ready,
                to_regclass('roleplay.avatar_venue_assignments') IS NOT NULL AS venues_ready`,
      );
      if (state && state.avatars_ready && state.venues_ready) {
        return;
      }
      const sql = fs.readFileSync(AVATAR_SCHEMA_SQL_PATH, 'utf8');
      await pool.query(sql);
    })().catch(error => {
      schemaReady.delete(pool);
      throw error;
    });
    schemaReady.set(pool, pending);
  }
  return pending;
}

const AVATAR_CODE_RE = /^[a-z0-9_]{3,64}$/;
const VENUE_CODE_RE = /^[a-z][a-z0-9_]{1,40}$/;
const GENDERS = new Set(['male', 'female', 'other']);
const GROUPS = new Set(['bekasi_citizen', 'special', 'tni_guard', 'custom']);
const CATEGORIES = new Set(['CAFE', 'STREET', 'BUILDING', 'MOTOR', 'SPECIAL', 'GUARD']);
const FOOTWEAR = new Set(['shoes', 'sandals']);

const LIST_AVATARS_SQL = `
SELECT a.avatar_code,
       a.display_name,
       a.avatar_group,
       a.gender,
       a.age,
       a.area,
       a.category,
       a.glb_path,
       a.height_m::float8 AS height_m,
       a.footwear,
       a.visual_seed,
       a.appearance_json,
       a.is_active,
       COALESCE(
         ARRAY_AGG(DISTINCT v.venue_code ORDER BY v.venue_code)
           FILTER (WHERE v.enabled = TRUE AND v.venue_code IS NOT NULL),
         ARRAY[]::text[]
       ) AS venues
FROM roleplay.global_avatars a
LEFT JOIN roleplay.avatar_venue_assignments v ON v.avatar_code = a.avatar_code
WHERE ($1::boolean = TRUE OR a.is_active = TRUE)
  AND ($2::text = '' OR a.category = $2)
  AND ($3::text = '' OR a.avatar_group = $3)
  AND (
    $4::text = ''
    OR EXISTS (
      SELECT 1 FROM roleplay.avatar_venue_assignments fv
      WHERE fv.avatar_code = a.avatar_code AND fv.venue_code = $4 AND fv.enabled = TRUE
    )
  )
GROUP BY a.avatar_code
ORDER BY a.avatar_code ASC
`;

function validVenues(venues) {
  if (!Array.isArray(venues) || venues.length > 24) return false;
  return venues.every(v => typeof v === 'string' && VENUE_CODE_RE.test(v));
}

function validAvatarPayload(body) {
  if (!body || typeof body !== 'object') return false;
  const { avatar_code, display_name, avatar_group = 'bekasi_citizen', gender = 'male',
    age = 25, area = 'bekasi', category = 'CAFE', height_m = 1.66, footwear = 'shoes',
    venues = ['coffee_shop'] } = body;
  if (typeof avatar_code !== 'string' || !AVATAR_CODE_RE.test(avatar_code)) return false;
  if (typeof display_name !== 'string' || display_name.trim().length < 2 || display_name.trim().length > 48) return false;
  if (!GROUPS.has(avatar_group) || !GENDERS.has(gender) || !CATEGORIES.has(category)) return false;
  if (!Number.isInteger(age) || age < 1 || age > 110) return false;
  if (typeof area !== 'string' || area.trim().length < 2 || area.trim().length > 48) return false;
  if (typeof height_m !== 'number' || !Number.isFinite(height_m) || height_m < 0.4 || height_m > 2.3) return false;
  if (!FOOTWEAR.has(footwear) || !validVenues(venues)) return false;
  return true;
}

function formatRow(row) {
  return {
    avatar_code: row.avatar_code,
    display_name: row.display_name,
    avatar_group: row.avatar_group,
    gender: row.gender,
    age: Number(row.age),
    area: row.area,
    category: row.category,
    glb_path: row.glb_path ?? '',
    height_m: Number(row.height_m),
    footwear: row.footwear ?? 'shoes',
    visual_seed: Number(row.visual_seed ?? 1001),
    appearance_json: row.appearance_json ?? {},
    is_active: Boolean(row.is_active),
    venues: Array.isArray(row.venues) ? row.venues : [],
  };
}

function avatarsRouter(pool) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    await ensureSchema(pool);
    const includeInactive = req.query.include_inactive === 'true';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toUpperCase() : '';
    const group = typeof req.query.group === 'string' ? req.query.group.trim().toLowerCase() : '';
    const venue = typeof req.query.venue === 'string' ? req.query.venue.trim().toLowerCase() : '';
    if (venue && !VENUE_CODE_RE.test(venue)) {
      return res.status(400).json({ error: 'invalid_venue_filter' });
    }
    if (category && !CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'invalid_category_filter' });
    }
    const { rows } = await pool.query(LIST_AVATARS_SQL, [includeInactive, category, group, venue]);
    const avatars = rows.map(formatRow);
    return res.json({ schema_version: 1, count: avatars.length, avatars });
  });

  router.put('/:avatarCode/venues', readAuth, async (req, res) => {
    await ensureSchema(pool);
    const avatarCode = String(req.params.avatarCode || '').trim();
    const { venues, role_in_venue: roleInVenue = 'visitor' } = req.body ?? {};
    if (!AVATAR_CODE_RE.test(avatarCode) || !validVenues(venues)
        || typeof roleInVenue !== 'string' || !VENUE_CODE_RE.test(roleInVenue)) {
      return res.status(400).json({ error: 'invalid_venue_assignment' });
    }
    const uniqueVenues = [...new Set(venues)];
    const result = await transaction(pool, async client => {
      const { rows: found } = await client.query(
        'SELECT avatar_code FROM roleplay.global_avatars WHERE avatar_code = $1 FOR UPDATE',
        [avatarCode],
      );
      if (found.length === 0) {
        return { status: 404, body: { error: 'avatar_not_found' } };
      }
      await client.query(
        'DELETE FROM roleplay.avatar_venue_assignments WHERE avatar_code = $1 AND role_in_venue = $2',
        [avatarCode, roleInVenue],
      );
      for (const venueCode of uniqueVenues) {
        await client.query(
          `INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, enabled, updated_at)
           VALUES ($1, $2, $3, TRUE, now())
           ON CONFLICT (avatar_code, venue_code, role_in_venue)
           DO UPDATE SET enabled = TRUE, updated_at = now()`,
          [avatarCode, venueCode, roleInVenue],
        );
      }
      const { rows } = await client.query(
        `${LIST_AVATARS_SQL.replace('ORDER BY a.avatar_code ASC', 'HAVING a.avatar_code = $5')}`,
        [true, '', '', '', avatarCode],
      );
      return { status: 200, body: { schema_version: 1, avatar: formatRow(rows[0]) } };
    });
    return res.status(result.status).json(result.body);
  });

  router.post('/', readAuth, async (req, res) => {
    await ensureSchema(pool);
    if (!validAvatarPayload(req.body)) {
      return res.status(400).json({ error: 'invalid_avatar_payload' });
    }
    const {
      avatar_code: avatarCode,
      display_name: rawName,
      avatar_group: avatarGroup = 'bekasi_citizen',
      gender = 'male',
      age = 25,
      area = 'bekasi',
      category = 'CAFE',
      glb_path: glbPath = '',
      height_m: heightM = 1.66,
      footwear = 'shoes',
      visual_seed: visualSeed = 1001,
      appearance_json: appearanceJson = {},
      venues = ['coffee_shop'],
    } = req.body;
    const displayName = rawName.trim();
    const uniqueVenues = [...new Set(venues)];

    const result = await transaction(pool, async client => {
      const { rows: nameConflicts } = await client.query(
        'SELECT avatar_code FROM roleplay.global_avatars WHERE LOWER(display_name) = LOWER($1) AND avatar_code <> $2',
        [displayName, avatarCode],
      );
      if (nameConflicts.length > 0) {
        return { status: 409, body: { error: 'duplicate_avatar_name' } };
      }
      await client.query(
        `INSERT INTO roleplay.global_avatars
           (avatar_code, display_name, avatar_group, gender, age, area, category, glb_path, height_m, footwear, visual_seed, appearance_json, is_active, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, TRUE, now())
         ON CONFLICT (avatar_code) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           avatar_group = EXCLUDED.avatar_group,
           gender = EXCLUDED.gender,
           age = EXCLUDED.age,
           area = EXCLUDED.area,
           category = EXCLUDED.category,
           glb_path = EXCLUDED.glb_path,
           height_m = EXCLUDED.height_m,
           footwear = EXCLUDED.footwear,
           visual_seed = EXCLUDED.visual_seed,
           appearance_json = EXCLUDED.appearance_json,
           is_active = TRUE,
           updated_at = now()`,
        [
          avatarCode,
          displayName,
          avatarGroup,
          gender,
          age,
          area.trim(),
          category,
          typeof glbPath === 'string' ? glbPath.trim() : '',
          heightM,
          footwear,
          Number.isInteger(visualSeed) ? visualSeed : 1001,
          JSON.stringify(appearanceJson && typeof appearanceJson === 'object' ? appearanceJson : {}),
        ],
      );
      await client.query(
        'DELETE FROM roleplay.avatar_venue_assignments WHERE avatar_code = $1',
        [avatarCode],
      );
      for (const venueCode of uniqueVenues) {
        await client.query(
          `INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, enabled, updated_at)
           VALUES ($1, $2, 'visitor', TRUE, now())
           ON CONFLICT (avatar_code, venue_code, role_in_venue) DO UPDATE SET enabled = TRUE, updated_at = now()`,
          [avatarCode, venueCode],
        );
      }
      return {
        status: 201,
        body: {
          schema_version: 1,
          avatar: {
            avatar_code: avatarCode,
            display_name: displayName,
            avatar_group: avatarGroup,
            gender,
            age,
            area: area.trim(),
            category,
            glb_path: typeof glbPath === 'string' ? glbPath.trim() : '',
            height_m: heightM,
            footwear,
            visual_seed: Number.isInteger(visualSeed) ? visualSeed : 1001,
            venues: uniqueVenues,
            is_active: true,
          },
        },
      };
    }, 'duplicate_avatar_name');
    return res.status(result.status).json(result.body);
  });

  return router;
}

module.exports = { avatarsRouter, ensureSchema, validVenues, validAvatarPayload, formatRow };
