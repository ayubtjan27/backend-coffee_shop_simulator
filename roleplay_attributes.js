const { randomUUID } = require('node:crypto');
const express = require('express');
const { readAuth, resolveDevice, transaction } = require('./roleplay_cloud');

const ATTRIBUTE_DEFAULTS = {
  kecepatan_gerak: 100.0,
  movement_spd: 100.0,
  kekuatan: 50.0,
  massa_otot: 48.0,
  berat_badan: 68.0,
  tinggi_badan: 173.0,
  stamina: 100.0,
  recovery: 100.0,
  daya_tahan_tubuh: 80.0,
  hp: 100.0,
  mana: 50.0,
  rasa_lapar: 100.0,
  rasa_haus: 100.0,
  rasa_kantuk: 100.0,
  exp: 0.0,
  skill_exp: 0.0,
  knowledge_exp: 0.0,
  pertahanan_fisik: 20.0,
  pertahanan_sihir: 15.0,
  kecerdasan: 60.0,
  mentalitas: 65.0,
  kebaikan: 70.0,
  kejahatan: 0.0,
  kemampuan_menembak: 25.0,
  kemampuan_pedang: 20.0,
  kemampuan_alat: 30.0,
  kemampuan_teknologi: 35.0,
  kemampuan_rohani: 40.0,
  pengalaman_bisnis: 15.0,
  pengalaman_berjualan: 20.0,
  kemampuan_strategi: 25.0,
  kemampuan_taktik: 25.0,
};

const ATTRIBUTE_COLUMNS = Object.keys(ATTRIBUTE_DEFAULTS);
const VALID_KEY = /^[a-z0-9_]{1,80}$/i;
const VALID_TABS = new Set(['weapon', 'equipment', 'kostum', 'items', 'tools', 'slot', 'bag']);
const MAX_ITEMS = 500;
const MAX_QUICK_BAG = 10;

const ENSURE_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS roleplay;
CREATE TABLE IF NOT EXISTS roleplay.player_attributes (
  player_id uuid PRIMARY KEY REFERENCES roleplay.players(id) ON DELETE CASCADE,
  avatar_id text NOT NULL DEFAULT 'ayub_tjan',
  character_name text NOT NULL DEFAULT 'Ayub Tjan',
  kecepatan_gerak double precision NOT NULL DEFAULT 100.0,
  movement_spd double precision NOT NULL DEFAULT 100.0,
  kekuatan double precision NOT NULL DEFAULT 50.0,
  massa_otot double precision NOT NULL DEFAULT 48.0,
  berat_badan double precision NOT NULL DEFAULT 68.0,
  tinggi_badan double precision NOT NULL DEFAULT 173.0,
  stamina double precision NOT NULL DEFAULT 100.0,
  recovery double precision NOT NULL DEFAULT 100.0,
  daya_tahan_tubuh double precision NOT NULL DEFAULT 80.0,
  hp double precision NOT NULL DEFAULT 100.0,
  mana double precision NOT NULL DEFAULT 50.0,
  rasa_lapar double precision NOT NULL DEFAULT 100.0,
  rasa_haus double precision NOT NULL DEFAULT 100.0,
  rasa_kantuk double precision NOT NULL DEFAULT 100.0,
  exp double precision NOT NULL DEFAULT 0.0,
  skill_exp double precision NOT NULL DEFAULT 0.0,
  knowledge_exp double precision NOT NULL DEFAULT 0.0,
  pertahanan_fisik double precision NOT NULL DEFAULT 20.0,
  pertahanan_sihir double precision NOT NULL DEFAULT 15.0,
  kecerdasan double precision NOT NULL DEFAULT 60.0,
  mentalitas double precision NOT NULL DEFAULT 65.0,
  kebaikan double precision NOT NULL DEFAULT 70.0,
  kejahatan double precision NOT NULL DEFAULT 0.0,
  kemampuan_menembak double precision NOT NULL DEFAULT 25.0,
  kemampuan_pedang double precision NOT NULL DEFAULT 20.0,
  kemampuan_alat double precision NOT NULL DEFAULT 30.0,
  kemampuan_teknologi double precision NOT NULL DEFAULT 35.0,
  kemampuan_rohani double precision NOT NULL DEFAULT 40.0,
  pengalaman_bisnis double precision NOT NULL DEFAULT 15.0,
  pengalaman_berjualan double precision NOT NULL DEFAULT 20.0,
  kemampuan_strategi double precision NOT NULL DEFAULT 25.0,
  kemampuan_taktik double precision NOT NULL DEFAULT 25.0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS roleplay.player_inventory_items (
  player_id uuid NOT NULL REFERENCES roleplay.players(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  tab_group text NOT NULL DEFAULT 'items',
  qty integer NOT NULL DEFAULT 1 CHECK (qty >= 0),
  favorite boolean NOT NULL DEFAULT false,
  acquired_at bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, item_id)
);
CREATE TABLE IF NOT EXISTS roleplay.player_gear_slots (
  player_id uuid NOT NULL REFERENCES roleplay.players(id) ON DELETE CASCADE,
  slot_kind text NOT NULL CHECK (slot_kind IN ('equipment', 'costume', 'holster', 'quick_bag')),
  slot_key text NOT NULL,
  item_id text NOT NULL DEFAULT '',
  is_visible boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, slot_kind, slot_key)
);
CREATE INDEX IF NOT EXISTS idx_rp_inv_items_player_tab ON roleplay.player_inventory_items (player_id, tab_group);
CREATE INDEX IF NOT EXISTS idx_rp_gear_slots_player_kind ON roleplay.player_gear_slots (player_id, slot_kind);
CREATE INDEX IF NOT EXISTS idx_rp_attrs_updated ON roleplay.player_attributes (updated_at DESC);
`;

const ensuredPools = new WeakMap();
function ensureTables(pool) {
  if (!ensuredPools.has(pool)) {
    const p = pool.query(ENSURE_SCHEMA_SQL).catch((err) => {
      ensuredPools.delete(pool);
      if (err && err.code === '42501') {
        return;
      }
      throw err;
    });
    ensuredPools.set(pool, p);
  }
  return ensuredPools.get(pool);
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function parseNumber(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-1e7, Math.min(1e7, n));
}

function validatePayload(body) {
  if (!isObj(body)) return false;
  if (body.attributes !== undefined && !isObj(body.attributes)) return false;
  if (body.inventory_items !== undefined) {
    if (!isObj(body.inventory_items)) return false;
    const entries = Object.entries(body.inventory_items);
    if (entries.length > MAX_ITEMS) return false;
    for (const [itemId, meta] of entries) {
      if (!VALID_KEY.test(itemId) || !isObj(meta)) return false;
      const qty = Number(meta.qty ?? 1);
      if (!Number.isFinite(qty) || qty < 0 || qty > 999999) return false;
    }
  }
  if (body.equipment_slots !== undefined && !isObj(body.equipment_slots)) return false;
  if (body.costume_slots !== undefined && !isObj(body.costume_slots)) return false;
  if (body.holster_slots !== undefined && !isObj(body.holster_slots)) return false;
  if (body.quick_bag !== undefined) {
    if (!Array.isArray(body.quick_bag) || body.quick_bag.length > MAX_QUICK_BAG) return false;
    for (const id of body.quick_bag) {
      if (typeof id !== 'string' || !VALID_KEY.test(id)) return false;
    }
  }
  return true;
}

async function readCharacterState(client, tokenHash) {
  const { rows: [row] } = await client.query(
    `SELECT p.id AS player_id, p.player_level, a.*
     FROM roleplay.players p
     JOIN roleplay.player_attributes a ON a.player_id = p.id
     WHERE p.token_hash = $1`,
    [tokenHash],
  );
  if (!row) return null;

  const [invRes, slotRes] = await Promise.all([
    client.query(
      `SELECT item_id, tab_group, qty, favorite, acquired_at
       FROM roleplay.player_inventory_items
       WHERE player_id = $1`,
      [row.player_id],
    ),
    client.query(
      `SELECT slot_kind, slot_key, item_id, is_visible
       FROM roleplay.player_gear_slots
       WHERE player_id = $1`,
      [row.player_id],
    ),
  ]);

  const attributes = {};
  for (const col of ATTRIBUTE_COLUMNS) {
    attributes[col] = Number(row[col] ?? ATTRIBUTE_DEFAULTS[col]);
  }

  const inventory_items = {};
  for (const it of invRes.rows) {
    inventory_items[it.item_id] = {
      tab_group: it.tab_group,
      qty: Number(it.qty),
      favorite: Boolean(it.favorite),
      acquired_at: Number(it.acquired_at),
    };
  }

  const equipment_slots = {};
  const costume_slots = {};
  const holster_slots = {};
  const quick_bag_pairs = [];

  for (const s of slotRes.rows) {
    if (s.slot_kind === 'equipment') {
      equipment_slots[s.slot_key] = s.item_id;
    } else if (s.slot_kind === 'costume') {
      costume_slots[s.slot_key] = { item_id: s.item_id, visible: Boolean(s.is_visible) };
    } else if (s.slot_kind === 'holster') {
      holster_slots[s.slot_key] = { item_id: s.item_id, visible: Boolean(s.is_visible) };
    } else if (s.slot_kind === 'quick_bag') {
      quick_bag_pairs.push([Number(s.slot_key) || 0, s.item_id]);
    }
  }
  quick_bag_pairs.sort((a, b) => a[0] - b[0]);

  return {
    ok: true,
    player_id: row.player_id,
    avatar_id: row.avatar_id,
    character_name: row.character_name,
    level: Number(row.player_level ?? 1),
    attributes,
    inventory_items,
    equipment_slots,
    costume_slots,
    holster_slots,
    quick_bag: quick_bag_pairs.map((p) => p[1]).filter(Boolean),
    updated_at: row.updated_at,
  };
}

function attributesRouter(pool) {
  const router = express.Router();

  router.use(readAuth, async (req, _res, next) => {
    await ensureTables(pool);
    req.roleplayTokenHash = await resolveDevice(pool, req.roleplayTokenHash);
    next();
  });

  router.get('/', async (req, res) => {
    const state = await readCharacterState(pool, req.roleplayTokenHash);
    if (!state) return res.status(404).json({ error: 'character_state_missing' });
    return res.json(state);
  });

  router.put('/', async (req, res) => {
    const body = req.body;
    if (!validatePayload(body)) {
      return res.status(400).json({ error: 'invalid_character_state' });
    }

    const avatarId = String(body.avatar_id || 'ayub_tjan').trim().slice(0, 64) || 'ayub_tjan';
    const characterName = String(body.character_name || 'Ayub Tjan').trim().slice(0, 64) || 'Ayub Tjan';
    const level = Math.max(1, Math.min(999, Math.floor(parseNumber(body.level, 1))));
    const attrs = isObj(body.attributes) ? body.attributes : {};

    const result = await transaction(pool, async (client) => {
      await client.query(
        `INSERT INTO roleplay.players (id, token_hash, sync_revision, player_level, player_xp, camera_mode)
         VALUES ($1, $2, 1, $3, 0, 'third_person_follow')
         ON CONFLICT (token_hash) DO NOTHING`,
        [randomUUID(), req.roleplayTokenHash, level],
      );
      const { rows: [player] } = await client.query(
        'SELECT id FROM roleplay.players WHERE token_hash = $1 FOR UPDATE',
        [req.roleplayTokenHash],
      );
      const playerId = player.id;

      const cols = ['player_id', 'avatar_id', 'character_name', ...ATTRIBUTE_COLUMNS];
      const vals = [
        playerId,
        avatarId,
        characterName,
        ...ATTRIBUTE_COLUMNS.map((c) => parseNumber(attrs[c], ATTRIBUTE_DEFAULTS[c])),
      ];
      const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
      const updateSet = cols.slice(1).map((c) => `${c} = EXCLUDED.${c}`).join(', ');

      await client.query(
        `INSERT INTO roleplay.player_attributes (${cols.join(', ')}, updated_at)
         VALUES (${placeholders}, now())
         ON CONFLICT (player_id) DO UPDATE SET ${updateSet}, updated_at = now()`,
        vals,
      );

      if (isObj(body.inventory_items)) {
        await client.query('DELETE FROM roleplay.player_inventory_items WHERE player_id = $1', [playerId]);
        for (const [itemId, meta] of Object.entries(body.inventory_items)) {
          const tab = VALID_TABS.has(String(meta.tab_group)) ? String(meta.tab_group) : 'items';
          const qty = Math.max(0, Math.floor(parseNumber(meta.qty, 1)));
          const fav = Boolean(meta.favorite);
          const acq = Math.max(0, Math.floor(parseNumber(meta.acquired_at, 0)));
          await client.query(
            `INSERT INTO roleplay.player_inventory_items (player_id, item_id, tab_group, qty, favorite, acquired_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, now())`,
            [playerId, itemId, tab, qty, fav, acq],
          );
        }
      }

      const hasSlots = isObj(body.equipment_slots) || isObj(body.costume_slots)
        || isObj(body.holster_slots) || Array.isArray(body.quick_bag);
      if (hasSlots) {
        await client.query('DELETE FROM roleplay.player_gear_slots WHERE player_id = $1', [playerId]);
        const upsertSlot = async (kind, key, itemId, visible = true) => {
          if (!VALID_KEY.test(String(key))) return;
          const cleanItem = typeof itemId === 'string' && itemId.length <= 80 ? itemId : '';
          await client.query(
            `INSERT INTO roleplay.player_gear_slots (player_id, slot_kind, slot_key, item_id, is_visible, updated_at)
             VALUES ($1, $2, $3, $4, $5, now())`,
            [playerId, kind, String(key), cleanItem, Boolean(visible)],
          );
        };

        if (isObj(body.equipment_slots)) {
          for (const [k, v] of Object.entries(body.equipment_slots)) {
            await upsertSlot('equipment', k, v, true);
          }
        }
        if (isObj(body.costume_slots)) {
          for (const [k, entry] of Object.entries(body.costume_slots)) {
            if (isObj(entry)) {
              await upsertSlot('costume', k, entry.item_id, entry.visible !== false);
            }
          }
        }
        if (isObj(body.holster_slots)) {
          for (const [k, entry] of Object.entries(body.holster_slots)) {
            if (isObj(entry)) {
              await upsertSlot('holster', k, entry.item_id, entry.visible !== false);
            }
          }
        }
        if (Array.isArray(body.quick_bag)) {
          for (let i = 0; i < body.quick_bag.length; i += 1) {
            await upsertSlot('quick_bag', String(i), body.quick_bag[i], true);
          }
        }
      }

      const saved = await readCharacterState(client, req.roleplayTokenHash);
      return { status: 200, body: saved };
    });

    return res.status(result.status).json(result.body);
  });

  return router;
}

module.exports = { attributesRouter, ATTRIBUTE_COLUMNS, ATTRIBUTE_DEFAULTS };
