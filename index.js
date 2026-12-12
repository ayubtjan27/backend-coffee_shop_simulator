/* backend\index.js */
const express = require('express');
const cors = require('cors');
require('dotenv').config();
const pool = require('./db');
const { Pool } = require('pg');
const roleplayRouter = require('./roleplay');
const roleplayPool = process.env.ROLEPLAY_DATABASE_URL
  ? new Pool({ connectionString: process.env.ROLEPLAY_DATABASE_URL })
  : null;

const app = express();
const port = process.env.PORT || 3100;
const roleplayPlayerCode = /^RPG_[a-f0-9]{32}$/;

app.use(cors());
app.use(express.json());
app.use('/api/roleplay', roleplayPool ? roleplayRouter(roleplayPool, pool) : (_req, res) => {
  res.status(503).json({ error: 'roleplay_database_not_configured' });
});

const BIODATA_DETAIL_SELECT = `
  SELECT
    b.id,
    b.player_code,
    b.display_name,
    b.business_name,
    b.game_category_id,
    gc.code AS category_code,
    gc.name AS category_name,
    gc.default_business_label,
    b.bio,
    b.level,
    b.exp,
    b.cash,
    b.reputation,
    b.active_avatar_id,
    ap.code AS avatar_code,
    ap.name AS avatar_preset_name,
    ap.sprite_key AS avatar_sprite_key,
    ap.sprite_asset_key,
    b.skin_tone,
    b.custom_hair_color,
    b.custom_shirt_color,
    b.status,
    bl.id AS business_listing_id,
    bl.tagline,
    bl.district_zone,
    bl.seating_capacity,
    bl.is_open,
    bl.popularity,
    csp.id AS coffee_shop_profile_id,
    csp.player_exp,
    csp.business_exp,
    csp.gross_revenue,
    csp.total_buyers,
    csp.cups_sold,
    csp.likes_count,
    csp.business_level,
    csp.player_level,
    csp.house_level,
    csp.balance,
    csp.current_mission,
    csp.active_mission_code,
    csp.mission_progress,
    csp.mission_target,
    csp.review_stars,
    csp.rating_count,
    csp.day_count,
    csp.stamina,
    csp.max_stamina,
    b.created_at,
    b.updated_at
  FROM biodata b
  JOIN game_categories gc ON b.game_category_id = gc.id
  LEFT JOIN avatar_presets ap ON b.active_avatar_id = ap.id
  LEFT JOIN business_listings bl ON bl.biodata_id = b.id
  LEFT JOIN coffee_shop_profiles csp ON csp.biodata_id = b.id
`;

app.get('/health', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS now');
    res.json({ status: 'ok', dbTime: result.rows[0].now });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.get('/api/biodata', async (req, res) => {
  try {
    const { category } = req.query;
    const params = [];
    let whereClause = '';

    if (category) {
      params.push(category);
      whereClause = 'WHERE gc.code = $1';
    }

    const result = await pool.query(
      `${BIODATA_DETAIL_SELECT} ${whereClause} ORDER BY b.id ASC`,
      params
    );

    res.json({
      status: 'ok',
      total: result.rows.length,
      data: result.rows,
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.get('/api/biodata/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID biodata tidak valid' });
    }

    const result = await pool.query(
      `${BIODATA_DETAIL_SELECT} WHERE b.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Biodata tidak ditemukan' });
    }

    res.json({
      status: 'ok',
      data: result.rows[0],
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.post('/api/biodata', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      player_code,
      display_name,
      business_name,
      category_code = 'coffee_shop',
      game_category_id,
      bio = '',
      active_avatar_id = null,
      skin_tone = 'warm_tan',
      custom_hair_color = '#2B1B17',
      custom_shirt_color = '#E67E22',
      tagline = '',
      district_zone = 'pusat_kota',
      seating_capacity = 6,
      is_open = true,
      initial_cash = 150000,
      current_mission = 'Seduh 5 gelas kopi pertama untuk pelanggan',
      active_mission_code = 'MSN_CS_001',
      mission_target = 5,
    } = req.body;

    if (!display_name || !business_name) {
      return res.status(400).json({
        status: 'error',
        message: 'display_name dan business_name wajib diisi',
      });
    }

    await client.query('BEGIN');

    let categoryRow;
    if (game_category_id) {
      const catById = await client.query(
        'SELECT id, code, name FROM game_categories WHERE id = $1',
        [Number(game_category_id)]
      );
      categoryRow = catById.rows[0];
    } else {
      const catByCode = await client.query(
        'SELECT id, code, name FROM game_categories WHERE code = $1',
        [category_code]
      );
      categoryRow = catByCode.rows[0];
    }

    if (!categoryRow) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        status: 'error',
        message: 'Kategori game tidak ditemukan',
      });
    }

    const generatedCode =
      player_code && String(player_code).trim() !== ''
        ? String(player_code).trim()
        : `PLY_${Date.now()}`;
    if (roleplayPlayerCode.test(generatedCode)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ status: 'error', message: 'Kode ini dikelola oleh Roleplay' });
    }

    const cashValue = Number(initial_cash) >= 0 ? Number(initial_cash) : 150000;

    const insertBiodata = await client.query(
      `
        INSERT INTO biodata (
          player_code,
          display_name,
          business_name,
          game_category_id,
          bio,
          level,
          exp,
          cash,
          reputation,
          active_avatar_id,
          skin_tone,
          custom_hair_color,
          custom_shirt_color,
          status
        )
        VALUES ($1, $2, $3, $4, $5, 1, 0, $6, 0, $7, $8, $9, $10, 'active')
        RETURNING *
      `,
      [
        generatedCode,
        display_name.trim(),
        business_name.trim(),
        categoryRow.id,
        bio,
        cashValue,
        active_avatar_id,
        skin_tone,
        custom_hair_color,
        custom_shirt_color,
      ]
    );

    const biodataRow = insertBiodata.rows[0];

    const insertListing = await client.query(
      `
        INSERT INTO business_listings (
          biodata_id,
          game_category_id,
          business_name,
          tagline,
          district_zone,
          seating_capacity,
          is_open,
          popularity
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
        RETURNING *
      `,
      [
        biodataRow.id,
        categoryRow.id,
        business_name.trim(),
        tagline || `${business_name.trim()} siap melayani pelanggan`,
        district_zone,
        Number(seating_capacity) || 6,
        Boolean(is_open),
      ]
    );

    const listingRow = insertListing.rows[0];

    if (categoryRow.code === 'coffee_shop') {
      await client.query(
        `
          INSERT INTO coffee_shop_profiles (
            biodata_id,
            business_listing_id,
            player_exp,
            business_exp,
            gross_revenue,
            total_buyers,
            cups_sold,
            likes_count,
            reputation,
            business_level,
            player_level,
            house_level,
            balance,
            current_mission,
            active_mission_code,
            mission_progress,
            mission_target,
            review_stars,
            rating_count,
            day_count,
            stamina,
            max_stamina
          )
          VALUES ($1, $2, 0, 0, 0.00, 0, 0, 0, 0, 1, 1, 1, $3, $4, $5, 0, $6, 5.00, 0, 1, 100, 100)
        `,
        [
          biodataRow.id,
          listingRow.id,
          cashValue.toFixed(2),
          current_mission,
          active_mission_code,
          Number(mission_target) || 5,
        ]
      );
    }

    await client.query('COMMIT');

    const fullData = await pool.query(
      `${BIODATA_DETAIL_SELECT} WHERE b.id = $1`,
      [biodataRow.id]
    );

    res.status(201).json({
      status: 'ok',
      message: 'Biodata berhasil dibuat',
      data: fullData.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        status: 'error',
        message: 'Data sudah terdaftar (duplikasi nilai unik pada biodata atau daftar usaha)',
        detail: err.detail,
      });
    }
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.put('/api/biodata/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID biodata tidak valid' });
    }

    const existing = await client.query('SELECT * FROM biodata WHERE id = $1', [id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Biodata tidak ditemukan' });
    }

    const current = existing.rows[0];
    if (roleplayPlayerCode.test(current.player_code)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'error', message: 'Profil ini dikelola oleh Roleplay' });
    }
    const body = req.body;

    await client.query('BEGIN');

    const nextDisplayName = body.display_name !== undefined ? String(body.display_name).trim() : current.display_name;
    const nextBusinessName = body.business_name !== undefined ? String(body.business_name).trim() : current.business_name;
    const nextBio = body.bio !== undefined ? body.bio : current.bio;
    const nextActiveAvatarId = body.active_avatar_id !== undefined ? body.active_avatar_id : current.active_avatar_id;
    const nextSkinTone = body.skin_tone !== undefined ? body.skin_tone : current.skin_tone;
    const nextHairColor = body.custom_hair_color !== undefined ? body.custom_hair_color : current.custom_hair_color;
    const nextShirtColor = body.custom_shirt_color !== undefined ? body.custom_shirt_color : current.custom_shirt_color;
    const nextStatus = body.status !== undefined ? body.status : current.status;
    const nextLevel = body.player_level !== undefined ? Number(body.player_level) : (body.level !== undefined ? Number(body.level) : current.level);
    const nextExp = body.player_exp !== undefined ? Number(body.player_exp) : (body.exp !== undefined ? Number(body.exp) : current.exp);
    const nextCash = body.balance !== undefined ? Math.round(Number(body.balance)) : (body.cash !== undefined ? Number(body.cash) : current.cash);
    const nextReputation = body.reputation !== undefined ? Number(body.reputation) : current.reputation;

    await client.query(
      `
        UPDATE biodata
        SET
          display_name = $1,
          business_name = $2,
          bio = $3,
          active_avatar_id = $4,
          skin_tone = $5,
          custom_hair_color = $6,
          custom_shirt_color = $7,
          status = $8,
          level = $9,
          exp = $10,
          cash = $11,
          reputation = $12,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $13
      `,
      [
        nextDisplayName,
        nextBusinessName,
        nextBio,
        nextActiveAvatarId,
        nextSkinTone,
        nextHairColor,
        nextShirtColor,
        nextStatus,
        nextLevel,
        nextExp,
        nextCash,
        nextReputation,
        id,
      ]
    );

    const listingRes = await client.query(
      'SELECT * FROM business_listings WHERE biodata_id = $1 LIMIT 1',
      [id]
    );

    if (listingRes.rows.length > 0) {
      const curListing = listingRes.rows[0];
      await client.query(
        `
          UPDATE business_listings
          SET
            business_name = $1,
            tagline = $2,
            district_zone = $3,
            seating_capacity = $4,
            is_open = $5,
            popularity = $6,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $7
        `,
        [
          nextBusinessName,
          body.tagline !== undefined ? body.tagline : curListing.tagline,
          body.district_zone !== undefined ? body.district_zone : curListing.district_zone,
          body.seating_capacity !== undefined ? Number(body.seating_capacity) : curListing.seating_capacity,
          body.is_open !== undefined ? Boolean(body.is_open) : curListing.is_open,
          body.popularity !== undefined ? Number(body.popularity) : curListing.popularity,
          curListing.id,
        ]
      );
    }

    const cspRes = await client.query(
      'SELECT * FROM coffee_shop_profiles WHERE biodata_id = $1 LIMIT 1',
      [id]
    );

    if (cspRes.rows.length > 0) {
      const curCsp = cspRes.rows[0];
      await client.query(
        `
          UPDATE coffee_shop_profiles
          SET
            player_exp = $1,
            business_exp = $2,
            gross_revenue = $3,
            total_buyers = $4,
            cups_sold = $5,
            likes_count = $6,
            reputation = $7,
            business_level = $8,
            player_level = $9,
            house_level = $10,
            balance = $11,
            current_mission = $12,
            active_mission_code = $13,
            mission_progress = $14,
            mission_target = $15,
            review_stars = $16,
            rating_count = $17,
            day_count = $18,
            stamina = $19,
            max_stamina = $20,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $21
        `,
        [
          body.player_exp !== undefined ? Number(body.player_exp) : curCsp.player_exp,
          body.business_exp !== undefined ? Number(body.business_exp) : curCsp.business_exp,
          body.gross_revenue !== undefined ? Number(body.gross_revenue) : curCsp.gross_revenue,
          body.total_buyers !== undefined ? Number(body.total_buyers) : curCsp.total_buyers,
          body.cups_sold !== undefined ? Number(body.cups_sold) : curCsp.cups_sold,
          body.likes_count !== undefined ? Number(body.likes_count) : curCsp.likes_count,
          body.reputation !== undefined ? Number(body.reputation) : curCsp.reputation,
          body.business_level !== undefined ? Number(body.business_level) : curCsp.business_level,
          body.player_level !== undefined ? Number(body.player_level) : curCsp.player_level,
          body.house_level !== undefined ? Number(body.house_level) : curCsp.house_level,
          body.balance !== undefined ? Number(body.balance) : curCsp.balance,
          body.current_mission !== undefined ? body.current_mission : curCsp.current_mission,
          body.active_mission_code !== undefined ? body.active_mission_code : curCsp.active_mission_code,
          body.mission_progress !== undefined ? Number(body.mission_progress) : curCsp.mission_progress,
          body.mission_target !== undefined ? Number(body.mission_target) : curCsp.mission_target,
          body.review_stars !== undefined ? Number(body.review_stars) : curCsp.review_stars,
          body.rating_count !== undefined ? Number(body.rating_count) : curCsp.rating_count,
          body.day_count !== undefined ? Number(body.day_count) : curCsp.day_count,
          body.stamina !== undefined ? Number(body.stamina) : curCsp.stamina,
          body.max_stamina !== undefined ? Number(body.max_stamina) : curCsp.max_stamina,
          curCsp.id,
        ]
      );
    }

    await client.query('COMMIT');

    const updatedData = await pool.query(
      `${BIODATA_DETAIL_SELECT} WHERE b.id = $1`,
      [id]
    );

    res.json({
      status: 'ok',
      message: 'Biodata berhasil diperbarui',
      data: updatedData.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.delete('/api/biodata/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID biodata tidak valid' });
    }

    await client.query('BEGIN');

    const owner = await client.query('SELECT player_code FROM biodata WHERE id = $1', [id]);
    if (roleplayPlayerCode.test(owner.rows[0]?.player_code)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'error', message: 'Profil ini dikelola oleh Roleplay' });
    }
    const deleted = await client.query(
      'DELETE FROM biodata WHERE id = $1 RETURNING id, display_name, business_name',
      [id]
    );

    if (deleted.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'error', message: 'Biodata tidak ditemukan' });
    }

    await client.query('COMMIT');

    res.json({
      status: 'ok',
      message: 'Biodata berhasil dihapus',
      data: deleted.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.get('/api/businesses', async (req, res) => {
  try {
    const { category } = req.query;
    const params = [];
    let whereClause = '';

    if (category) {
      params.push(category);
      whereClause = 'WHERE gc.code = $1';
    }

    const query = `
      SELECT
        bl.id,
        bl.biodata_id,
        b.player_code,
        b.display_name,
        b.level,
        b.reputation,
        bl.game_category_id,
        gc.code AS category_code,
        gc.name AS category_name,
        gc.default_business_label,
        bl.business_name,
        bl.tagline,
        bl.district_zone,
        bl.seating_capacity,
        bl.is_open,
        bl.popularity,
        ap.sprite_key AS avatar_sprite_key,
        ap.sprite_asset_key,
        bl.created_at,
        bl.updated_at
      FROM business_listings bl
      JOIN biodata b ON bl.biodata_id = b.id
      JOIN game_categories gc ON bl.game_category_id = gc.id
      LEFT JOIN avatar_presets ap ON b.active_avatar_id = ap.id
      ${whereClause}
      ORDER BY bl.id ASC
    `;

    const result = await pool.query(query, params);
    res.json({
      status: 'ok',
      total: result.rows.length,
      data: result.rows,
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

const BUSINESS_DETAIL_SELECT = `
  SELECT
    bl.id,
    bl.biodata_id,
    b.player_code,
    b.display_name,
    b.level,
    b.reputation,
    bl.game_category_id,
    gc.code AS category_code,
    gc.name AS category_name,
    gc.default_business_label,
    bl.business_name,
    bl.tagline,
    bl.district_zone,
    bl.seating_capacity,
    bl.is_open,
    bl.popularity,
    ap.sprite_key AS avatar_sprite_key,
    ap.sprite_asset_key,
    csp.id AS coffee_shop_profile_id,
    csp.business_level,
    csp.gross_revenue,
    csp.total_buyers,
    csp.cups_sold,
    csp.likes_count,
    csp.review_stars,
    bl.created_at,
    bl.updated_at
  FROM business_listings bl
  JOIN biodata b ON bl.biodata_id = b.id
  JOIN game_categories gc ON bl.game_category_id = gc.id
  LEFT JOIN avatar_presets ap ON b.active_avatar_id = ap.id
  LEFT JOIN coffee_shop_profiles csp ON csp.business_listing_id = bl.id
`;

app.get('/api/businesses/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID business tidak valid' });
    }

    const result = await pool.query(
      `${BUSINESS_DETAIL_SELECT} WHERE bl.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Business tidak ditemukan' });
    }

    res.json({
      status: 'ok',
      data: result.rows[0],
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.post('/api/businesses', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      biodata_id,
      business_name,
      category_code = 'coffee_shop',
      game_category_id,
      tagline = '',
      district_zone = 'pusat_kota',
      seating_capacity = 6,
      is_open = true,
      popularity = 0,
    } = req.body;

    const ownerId = Number(biodata_id);
    if (!Number.isInteger(ownerId) || ownerId <= 0 || !business_name) {
      return res.status(400).json({
        status: 'error',
        message: 'biodata_id dan business_name wajib diisi',
      });
    }

    await client.query('BEGIN');

    const ownerRes = await client.query(
      'SELECT id, game_category_id, cash, reputation, player_code FROM biodata WHERE id = $1',
      [ownerId]
    );
    if (ownerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({
        status: 'error',
        message: 'Biodata pemilik (biodata_id) tidak ditemukan',
      });
    }
    if (roleplayPlayerCode.test(ownerRes.rows[0].player_code)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'error', message: 'Profil ini dikelola oleh Roleplay' });
    }

    let categoryRow;
    if (game_category_id) {
      const catById = await client.query(
        'SELECT id, code, name FROM game_categories WHERE id = $1',
        [Number(game_category_id)]
      );
      categoryRow = catById.rows[0];
    } else {
      const catByCode = await client.query(
        'SELECT id, code, name FROM game_categories WHERE code = $1',
        [category_code]
      );
      categoryRow = catByCode.rows[0];
    }

    if (!categoryRow) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        status: 'error',
        message: 'Kategori game tidak ditemukan',
      });
    }

    const cleanName = String(business_name).trim();
    const insertRes = await client.query(
      `
        INSERT INTO business_listings (
          biodata_id,
          game_category_id,
          business_name,
          tagline,
          district_zone,
          seating_capacity,
          is_open,
          popularity
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `,
      [
        ownerId,
        categoryRow.id,
        cleanName,
        tagline || `${cleanName} siap melayani pelanggan`,
        district_zone,
        Number(seating_capacity) || 6,
        Boolean(is_open),
        Number(popularity) || 0,
      ]
    );

    const created = insertRes.rows[0];

    await client.query(
      'UPDATE biodata SET business_name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [cleanName, ownerId]
    );

    if (categoryRow.code === 'coffee_shop') {
      const cspExisting = await client.query(
        'SELECT id FROM coffee_shop_profiles WHERE biodata_id = $1 LIMIT 1',
        [ownerId]
      );
      if (cspExisting.rows.length > 0) {
        await client.query(
          `
            UPDATE coffee_shop_profiles
            SET business_listing_id = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2
          `,
          [created.id, cspExisting.rows[0].id]
        );
      }
    }

    await client.query('COMMIT');

    const fullData = await pool.query(
      `${BUSINESS_DETAIL_SELECT} WHERE bl.id = $1`,
      [created.id]
    );

    res.status(201).json({
      status: 'ok',
      message: 'Business berhasil dibuat',
      data: fullData.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        status: 'error',
        message: 'Nama business sudah terdaftar pada kategori tersebut',
        detail: err.detail,
      });
    }
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.put('/api/businesses/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID business tidak valid' });
    }

    const existing = await client.query(
      'SELECT * FROM business_listings WHERE id = $1',
      [id]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Business tidak ditemukan' });
    }

    const cur = existing.rows[0];
    const body = req.body;
    const nextName =
      body.business_name !== undefined ? String(body.business_name).trim() : cur.business_name;

    await client.query('BEGIN');

    await client.query(
      `
        UPDATE business_listings
        SET
          business_name = $1,
          tagline = $2,
          district_zone = $3,
          seating_capacity = $4,
          is_open = $5,
          popularity = $6,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $7
      `,
      [
        nextName,
        body.tagline !== undefined ? body.tagline : cur.tagline,
        body.district_zone !== undefined ? body.district_zone : cur.district_zone,
        body.seating_capacity !== undefined ? Number(body.seating_capacity) : cur.seating_capacity,
        body.is_open !== undefined ? Boolean(body.is_open) : cur.is_open,
        body.popularity !== undefined ? Number(body.popularity) : cur.popularity,
        id,
      ]
    );

    if (body.business_name !== undefined) {
      await client.query(
        'UPDATE biodata SET business_name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [nextName, cur.biodata_id]
      );
    }

    await client.query('COMMIT');

    const fullData = await pool.query(
      `${BUSINESS_DETAIL_SELECT} WHERE bl.id = $1`,
      [id]
    );

    res.json({
      status: 'ok',
      message: 'Business berhasil diperbarui',
      data: fullData.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        status: 'error',
        message: 'Nama business sudah terdaftar pada kategori tersebut',
        detail: err.detail,
      });
    }
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.delete('/api/businesses/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ status: 'error', message: 'ID business tidak valid' });
    }

    await client.query('BEGIN');

    await client.query(
      'UPDATE coffee_shop_profiles SET business_listing_id = NULL WHERE business_listing_id = $1',
      [id]
    );

    const deleted = await client.query(
      'DELETE FROM business_listings WHERE id = $1 RETURNING id, biodata_id, business_name',
      [id]
    );

    if (deleted.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'error', message: 'Business tidak ditemukan' });
    }

    await client.query('COMMIT');

    res.json({
      status: 'ok',
      message: 'Business berhasil dihapus',
      data: deleted.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ status: 'error', message: err.message });
  } finally {
    client.release();
  }
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
