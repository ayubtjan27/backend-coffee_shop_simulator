const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { Pool } = require('pg');
require('dotenv').config();

const roleplayRouter = require('../roleplay');
const { ATTRIBUTE_COLUMNS, ATTRIBUTE_DEFAULTS } = require('../roleplay_attributes');

const dbUrl = process.env.ROLEPLAY_TEST_DATABASE_URL || process.env.ROLEPLAY_DATABASE_URL;

test('GET/PUT /api/roleplay/character-state persists all 32 attributes, inventory, and visual slots in Neon roleplay DB', { skip: !dbUrl }, async () => {
  const pool = new Pool({ connectionString: dbUrl });
  const app = express();
  app.use(express.json());
  app.use('/api/roleplay', roleplayRouter(pool, null));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/roleplay/character-state`;
  const token = randomBytes(32).toString('hex');
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  let createdPlayerId = null;

  try {
    // 1. Rejects missing auth
    const rUnauth = await fetch(baseUrl);
    assert.equal(rUnauth.status, 401);

    // 2. Returns 404 before first save
    const rMissing = await fetch(baseUrl, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(rMissing.status, 404);

    // 3. Rejects invalid payload
    const rBad = await fetch(baseUrl, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ quick_bag: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'] }),
    });
    assert.equal(rBad.status, 400);

    // 4. Saves all 32 attributes + inventory + equipment + costume Eye toggles + holster Eye toggles + quick_bag
    const attrs = { ...ATTRIBUTE_DEFAULTS, kecepatan_gerak: 118.5, pertahanan_fisik: 46, kemampuan_menembak: 52 };
    const payload = {
      avatar_id: 'ayub_tjan',
      character_name: 'Ayub Tjan',
      level: 5,
      attributes: attrs,
      inventory_items: {
        golok_bekasi: { tab_group: 'weapon', qty: 1, favorite: true, acquired_at: 101 },
        p3k_lengkap: { tab_group: 'items', qty: 4, favorite: false, acquired_at: 102 },
      },
      equipment_slots: { sepatu: 'sepatu_boots_lapangan', armor: 'rompi_kevlar_kota' },
      costume_slots: { jaket: { item_id: 'jaket_bomber_bekasi', visible: false } },
      holster_slots: {
        right_thigh: { item_id: 'p_1_loka9', visible: true },
        waist_right: { item_id: 'ss_n1_wira1', visible: false },
      },
      quick_bag: ['p3k_lengkap', 'golok_bekasi'],
    };

    const rPut = await fetch(baseUrl, { method: 'PUT', headers: auth, body: JSON.stringify(payload) });
    assert.equal(rPut.status, 200);
    const saved = await rPut.json();
    createdPlayerId = saved.player_id;
    assert.equal(saved.ok, true);
    assert.equal(Object.keys(saved.attributes).length, 32);
    assert.equal(saved.attributes.kecepatan_gerak, 118.5);
    assert.equal(saved.attributes.pertahanan_fisik, 46);
    assert.equal(saved.costume_slots.jaket.visible, false);
    assert.equal(saved.holster_slots.waist_right.visible, false);
    assert.deepEqual(saved.quick_bag, ['p3k_lengkap', 'golok_bekasi']);

    // 5. GET round-trip verifies real Postgres persistence
    const rGet = await fetch(baseUrl, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(rGet.status, 200);
    const loaded = await rGet.json();
    assert.equal(Object.keys(loaded.attributes).length, ATTRIBUTE_COLUMNS.length);
    assert.equal(loaded.attributes.kemampuan_menembak, 52);
    assert.equal(loaded.inventory_items.golok_bekasi.favorite, true);
    assert.equal(loaded.equipment_slots.sepatu, 'sepatu_boots_lapangan');
  } finally {
    if (createdPlayerId) {
      await pool.query('DELETE FROM roleplay.players WHERE id = $1', [createdPlayerId]);
    }
    server.close();
    await pool.end();
  }
});
