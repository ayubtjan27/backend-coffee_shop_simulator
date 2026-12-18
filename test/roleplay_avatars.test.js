const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { avatarsRouter, validVenues, validAvatarPayload } = require('../roleplay_avatars');

function requestJson(baseUrl, reqPath, options = {}) {
  const { method = 'GET', headers = {}, body } = options;
  const payload = body !== undefined ? JSON.stringify(body) : null;
  const url = new URL(reqPath, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method,
      headers: payload
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...headers }
        : headers,
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createMockPool({ schemaReadyInitially = true } = {}) {
  let tablesReady = schemaReadyInitially;
  let bootstrapCount = 0;
  const avatars = new Map([
    ['npc_01_fajar', {
      avatar_code: 'npc_01_fajar',
      display_name: 'Fajar',
      avatar_group: 'bekasi_citizen',
      gender: 'male',
      age: 22,
      area: 'bekasi_utara',
      category: 'CAFE',
      glb_path: '',
      height_m: 1.72,
      footwear: 'shoes',
      visual_seed: 1001,
      appearance_json: {},
      is_active: true,
      venues: ['coffee_shop', 'street_corridor'],
    }],
    ['npc_08_dika', {
      avatar_code: 'npc_08_dika',
      display_name: 'Dika',
      avatar_group: 'bekasi_citizen',
      gender: 'male',
      age: 24,
      area: 'bekasi_timur',
      category: 'CAFE',
      glb_path: 'res://avatar/bekasi_npcs/npc_08_dika_24_bekasitimur_cafe.glb',
      height_m: 1.73,
      footwear: 'shoes',
      visual_seed: 1680,
      appearance_json: {},
      is_active: true,
      venues: ['coffee_shop'],
    }],
    ['npc_10_pak_slamet', {
      avatar_code: 'npc_10_pak_slamet',
      display_name: 'Pak Slamet',
      avatar_group: 'bekasi_citizen',
      gender: 'male',
      age: 58,
      area: 'bekasi_utara',
      category: 'STREET',
      glb_path: '',
      height_m: 1.65,
      footwear: 'sandals',
      visual_seed: 1874,
      appearance_json: {},
      is_active: true,
      venues: ['street_corridor', 'building_district'],
    }],
  ]);

  const query = async (sql, params = []) => {
    const trimmed = sql.trim();
    if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (trimmed.startsWith("SELECT to_regclass('roleplay.global_avatars')")) {
      return { rows: [{ avatars_ready: tablesReady, venues_ready: tablesReady }], rowCount: 1 };
    }
    if (trimmed.includes('CREATE TABLE IF NOT EXISTS roleplay.global_avatars')) {
      bootstrapCount += 1;
      tablesReady = true;
      return { rows: [], rowCount: 0 };
    }
    if (trimmed.startsWith('SELECT a.avatar_code,')) {
      const [includeInactive, category, group, venue, singleCode] = params;
      let rows = [...avatars.values()];
      if (!includeInactive) rows = rows.filter(r => r.is_active);
      if (category) rows = rows.filter(r => r.category === category);
      if (group) rows = rows.filter(r => r.avatar_group === group);
      if (venue) rows = rows.filter(r => r.venues.includes(venue));
      if (singleCode) rows = rows.filter(r => r.avatar_code === singleCode);
      rows.sort((a, b) => a.avatar_code.localeCompare(b.avatar_code));
      return { rows, rowCount: rows.length };
    }
    if (trimmed.startsWith('SELECT avatar_code FROM roleplay.global_avatars WHERE avatar_code = $1')) {
      const hit = avatars.get(params[0]);
      return { rows: hit ? [{ avatar_code: hit.avatar_code }] : [], rowCount: hit ? 1 : 0 };
    }
    if (trimmed.startsWith('SELECT avatar_code FROM roleplay.global_avatars WHERE LOWER(display_name)')) {
      const target = String(params[0]).toLowerCase();
      const skipCode = params[1];
      const conflict = [...avatars.values()].find(
        r => r.display_name.toLowerCase() === target && r.avatar_code !== skipCode,
      );
      return { rows: conflict ? [{ avatar_code: conflict.avatar_code }] : [], rowCount: conflict ? 1 : 0 };
    }
    if (trimmed.startsWith('DELETE FROM roleplay.avatar_venue_assignments')) {
      const hit = avatars.get(params[0]);
      if (hit) hit.venues = [];
      return { rows: [], rowCount: 1 };
    }
    if (trimmed.startsWith('INSERT INTO roleplay.avatar_venue_assignments')) {
      const hit = avatars.get(params[0]);
      if (hit && !hit.venues.includes(params[1])) hit.venues.push(params[1]);
      return { rows: [], rowCount: 1 };
    }
    if (trimmed.startsWith('INSERT INTO roleplay.global_avatars')) {
      const [code, displayName, group, gender, age, area, category, glbPath, heightM, footwear, visualSeed, appearanceRaw] = params;
      avatars.set(code, {
        avatar_code: code,
        display_name: displayName,
        avatar_group: group,
        gender,
        age,
        area,
        category,
        glb_path: glbPath,
        height_m: heightM,
        footwear,
        visual_seed: visualSeed,
        appearance_json: JSON.parse(appearanceRaw),
        is_active: true,
        venues: [],
      });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in mock pool: ${trimmed}`);
  };

  return {
    query,
    connect: async () => ({ query, release: () => {} }),
    getBootstrapCount: () => bootstrapCount,
  };
}

async function withServer(pool, run) {
  const app = express();
  app.use(express.json());
  app.use('/api/roleplay/avatars', avatarsRouter(pool));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('SQL seed defines 55 global avatars with zero duplicate codes or names', () => {
  const sqlPath = path.join(__dirname, '..', 'sql', 'roleplay_global_avatars.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const blockMatch = sql.match(/INSERT INTO roleplay\.global_avatars[\s\S]*?ON CONFLICT \(avatar_code\) DO NOTHING;/);
  assert.ok(blockMatch, 'Missing global_avatars seed block');
  const rowRegex = /\('(npc_\d+_[a-z0-9_]+|special_[a-z0-9_]+|tni_[a-z0-9_]+)',\s*'([^']+)'/g;
  const codes = new Set();
  const names = new Set();
  let count = 0;
  for (const match of blockMatch[0].matchAll(rowRegex)) {
    const [, code, displayName] = match;
    assert.ok(!codes.has(code), `Duplicate avatar_code in SQL seed: ${code}`);
    const lowerName = displayName.toLowerCase();
    assert.ok(!names.has(lowerName), `Duplicate display_name in SQL seed: ${displayName}`);
    codes.add(code);
    names.add(lowerName);
    count += 1;
  }
  assert.equal(count, 55, 'Expected 49 Bekasi citizens + 5 Special Avatars + 1 TNI Guard');
});

test('validators accept clean payloads and reject invalid venues or names', () => {
  assert.equal(validVenues(['coffee_shop', 'bakery_bekasi']), true);
  assert.equal(validVenues(['Invalid Space!']), false);
  assert.equal(validAvatarPayload({
    avatar_code: 'npc_50_salsa',
    display_name: 'Salsa',
    venues: ['coffee_shop', 'minimarket'],
  }), true);
  assert.equal(validAvatarPayload({ avatar_code: 'BAD CODE', display_name: 'X' }), false);
});

test('GET /api/roleplay/avatars filters by venue and PUT updates venue routing', async () => {
  const pool = createMockPool();
  const authHeader = { Authorization: 'Bearer ' + 'a'.repeat(64) };
  await withServer(pool, async baseUrl => {
    const allRes = await requestJson(baseUrl, '/api/roleplay/avatars');
    assert.equal(allRes.status, 200);
    assert.equal(allRes.body.count, 3);

    const cafeRes = await requestJson(baseUrl, '/api/roleplay/avatars?venue=coffee_shop');
    assert.equal(cafeRes.status, 200);
    assert.equal(cafeRes.body.count, 2);
    assert.deepEqual(cafeRes.body.avatars.map(a => a.display_name), ['Fajar', 'Dika']);

    const putRes = await requestJson(baseUrl, '/api/roleplay/avatars/npc_10_pak_slamet/venues', {
      method: 'PUT',
      headers: authHeader,
      body: { venues: ['coffee_shop', 'minimarket_galaxy'] },
    });
    assert.equal(putRes.status, 200);
    assert.deepEqual(putRes.body.avatar.venues, ['coffee_shop', 'minimarket_galaxy']);

    const cafeAfter = await requestJson(baseUrl, '/api/roleplay/avatars?venue=coffee_shop');
    assert.equal(cafeAfter.body.count, 3);
  });
});

test('POST /api/roleplay/avatars enforces case-insensitive unique display_name', async () => {
  const pool = createMockPool();
  const authHeader = { Authorization: 'Bearer ' + 'b'.repeat(64) };
  await withServer(pool, async baseUrl => {
    const dupRes = await requestJson(baseUrl, '/api/roleplay/avatars', {
      method: 'POST',
      headers: authHeader,
      body: {
        avatar_code: 'npc_99_fajar_clone',
        display_name: 'fajar',
        venues: ['coffee_shop'],
      },
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error, 'duplicate_avatar_name');

    const okRes = await requestJson(baseUrl, '/api/roleplay/avatars', {
      method: 'POST',
      headers: authHeader,
      body: {
        avatar_code: 'npc_50_salsa',
        display_name: 'Salsa',
        gender: 'female',
        age: 23,
        area: 'bekasi_selatan',
        category: 'CAFE',
        venues: ['coffee_shop', 'toko_roti'],
      },
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.body.avatar.display_name, 'Salsa');
    assert.deepEqual(okRes.body.avatar.venues, ['coffee_shop', 'toko_roti']);
  });
});

test('GET /api/roleplay/avatars auto-bootstraps schema once when tables are missing', async () => {
  const pool = createMockPool({ schemaReadyInitially: false });
  await withServer(pool, async baseUrl => {
    const first = await requestJson(baseUrl, '/api/roleplay/avatars');
    assert.equal(first.status, 200);
    assert.equal(pool.getBootstrapCount(), 1);

    const second = await requestJson(baseUrl, '/api/roleplay/avatars?venue=coffee_shop');
    assert.equal(second.status, 200);
    assert.equal(pool.getBootstrapCount(), 1);
  });
});
