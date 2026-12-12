const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const { Pool } = require('pg');
const roleplayRouter = require('../roleplay');

const profileUrl = process.env.ROLEPLAY_TEST_DATABASE_URL;
const cafeUrl = process.env.ROLEPLAY_TEST_GAME_DATABASE_URL;
const local = url => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const token = () => randomBytes(32).toString('hex');

test('Cloud account and three-table Coffee Shop projection', {
  skip: !profileUrl || !cafeUrl,
}, async () => {
  assert(local(profileUrl) && local(cafeUrl), 'Run the writing test against local fixtures');
  const profileDb = new Pool({ connectionString: profileUrl });
  const cafeDb = new Pool({ connectionString: cafeUrl });
  const app = express();
  app.use(express.json());
  app.use('/api/roleplay', roleplayRouter(profileDb, cafeDb));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}/api/roleplay`;
    const username = 'verification_' + randomBytes(4).toString('hex');
    const primary = token();
    const secondary = token();
    async function request(path, method, identity, body, expected = 200) {
      const { status, result } = await new Promise((resolve, reject) => {
        const client = http.request(url + path, {
          method, headers: { Authorization: 'Bearer ' + identity, 'Content-Type': 'application/json' },
        }, response => {
          let data = '';
          response.setEncoding('utf8');
          response.on('data', chunk => { data += chunk; });
          response.on('end', () => resolve({ status: response.statusCode, result: JSON.parse(data) }));
          response.on('error', reject);
        });
        client.on('error', reject);
        client.end(body === undefined ? undefined : JSON.stringify(body));
      });
      assert.equal(status, expected, JSON.stringify(result));
      return result;
    }

    const signed = {
      schema_version: 1, revision: 2,
      fields: {
        player_level: 1, player_xp: 20, bartender_level: 2, bartender_xp: 16,
        is_bartender_contract_signed: true, bartender_employed: true, bartender_shift: 3,
        bartender_first_shift: [1260, 1740], bartender_chosen_at: 1270,
        bartender_last_opened_shift: 1260, bartender_tutorial_orders: 2,
        has_checkpoint: true, last_zone_id: 'coffee_shop_district', last_position: [0, 0, 4], last_rotation: 0,
        camera_mode: 'third_person_follow', world_day: 1, world_minute: 16,
        equipment: { inventory: {}, drops: {}, held: '' },
      },
    };
    assert.equal((await request('/cloud/account', 'POST', primary, { username })).username, username);
    assert.equal((await request('/cloud/account', 'GET', primary)).username, username);
    await request('/cloud/account', 'POST', secondary, { username }, 409);
    await request('/profile', 'PUT', primary, signed);
    const progress = {
      cash: 28000, reputation: 76, cups_sold: 4, player_exp: 44, business_exp: 24,
      gross_revenue: 12000, total_buyers: 3, stamina: 86, max_stamina: 100, business_level: 2,
      player_level: 2, bar_upgrade_level: 1, day_count: 2, is_open: true,
    };
    const initialCafe = { base_revision: 0, progress };
    await request('/profile/coffee-shop', 'PUT', primary, initialCafe);
    assert.equal((await request('/profile/coffee-shop', 'PUT', primary, initialCafe)).revision, 1);
    await request('/cloud/backup', 'PUT', primary, {
      revision: 2, cafe_revision: 1, world_minute: 16, equipment: signed.fields.equipment,
    });
    const { code } = await request('/cloud/pairing', 'POST', primary);
    await request('/cloud/account', 'POST', secondary, { username, code });
    await request('/cloud/account', 'POST', token(), { username, code }, 409);
    const synced = await request('/profile', 'GET', secondary);
    assert.equal(synced.fields.bartender_shift, 3);
    assert.equal(synced.fields.bartender_tutorial_orders, 2);
    assert.deepEqual(synced.fields.last_position, [0, 0, 4]);

    await request('/profile/coffee-shop', 'PUT', secondary, {
      base_revision: 1, progress: { ...progress, cash: 30000, cups_sold: 5, gross_revenue: 14000 },
    });
    const frozen = await request('/cloud/backup', 'GET', secondary);
    assert.equal(frozen.coffee_shop.progress.cash, 28000);
    const latest = await request('/cloud/backup?latest=1', 'GET', secondary);
    assert.equal(latest.coffee_shop.progress.cash, 30000);

    const { rows: [player] } = await profileDb.query('SELECT id, username FROM roleplay.players WHERE username = $1', [username]);
    assert.equal(player.username, username);
    const { rows: [mirror] } = await cafeDb.query(
      `SELECT b.display_name, pb.avatar_name, b.cash::text AS cash, pb.cash::text AS player_cash,
        c.balance::text AS balance, c.cups_sold, c.gross_revenue::text AS gross
       FROM roleplay_cafe.public_profiles m
       JOIN public.biodata b ON b.id = m.biodata_id
       JOIN public.player_biodata pb ON pb.id = m.player_biodata_id
       JOIN public.coffee_shop_profiles c ON c.biodata_id = b.id
       WHERE m.roleplay_player_id = $1`, [player.id],
    );
    assert.equal(mirror.display_name, username);
    assert.equal(mirror.avatar_name, username);
    assert.equal(Number(mirror.cash), 30000);
    assert.equal(Number(mirror.player_cash), 30000);
    assert.equal(Number(mirror.balance), 30000);
    assert.equal(mirror.cups_sold, 5);
    assert.equal(Number(mirror.gross), 14000);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await Promise.all([profileDb.end(), cafeDb.end()]);
  }
});
