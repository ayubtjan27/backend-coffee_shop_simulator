const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const { Pool } = require('pg');
const router = require('../roleplay');

const database = process.env.ROLEPLAY_TEST_DATABASE_URL;
const token = () => randomBytes(32).toString('hex');

test('private character CRUD, concurrent edits, and Google account recovery', { skip: !database }, async () => {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(database).hostname), 'Use a local fixture');
  const pool = new Pool({ connectionString: database });
  const app = express();
  app.use(express.json());
  app.use('/api/roleplay', router(pool, pool));
  const server = app.listen(0, '127.0.0.1');
  const googleKeys = ['ROLEPLAY_GOOGLE_CLIENT_ID', 'ROLEPLAY_GOOGLE_CLIENT_SECRET', 'ROLEPLAY_GOOGLE_REDIRECT_URI'];
  const previousEnv = googleKeys.map(key => process.env[key]);
  const originalFetch = global.fetch;
  const googleSub = 'test-' + randomBytes(12).toString('hex');
  const email = `${googleSub}@example.test`;
  const username = 'test_' + randomBytes(8).toString('hex');
  const owner = token();
  const other = token();
  const profile = { username, gender: 'female', age: 26, religion: 'none' };
  let challenge;

  try {
    await once(server, 'listening');
    const root = `http://127.0.0.1:${server.address().port}/api/roleplay`;
    async function request(path, method, identity, body, expected) {
      const response = await new Promise((resolve, reject) => {
        const req = http.request(root + path, { method, headers: {
          ...(identity ? { Authorization: `Bearer ${identity}` } : {}), 'Content-Type': 'application/json',
        } }, res => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ code: res.statusCode, headers: res.headers,
            body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(data) : data }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
      if (expected !== undefined) assert.equal(response.code, expected, JSON.stringify(response.body));
      return response;
    }

    await request('/character', 'GET', null, undefined, 401);
    assert.equal((await request('/character', 'GET', owner, undefined, 200)).body.character, null);
    await request('/cloud/account', 'GET', owner, undefined, 404);
    await request('/character', 'POST', owner, { ...profile, age: 17 }, 400);
    await request('/character', 'POST', owner, { ...profile, religion: '' }, 400);
    await request('/character', 'POST', owner, { ...profile, gender: '' }, 400);

    process.env.ROLEPLAY_GOOGLE_CLIENT_ID = 'fixture-client';
    process.env.ROLEPLAY_GOOGLE_CLIENT_SECRET = 'fixture-secret';
    process.env.ROLEPLAY_GOOGLE_REDIRECT_URI = 'https://example.test/api/roleplay/auth/google/callback';
    global.fetch = async (url, options) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        assert.equal(options.body.get('code'), 'fixture-code');
        assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
        return { ok: true, json: async () => ({ access_token: 'fixture-access-token' }) };
      }
      assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
      assert.equal(options.headers.Authorization, 'Bearer fixture-access-token');
      return { ok: true, json: async () => ({ sub: googleSub, email, email_verified: true }) };
    };

    async function googleFlow(device) {
      const session = token();
      const { body } = await request('/auth/google/start', 'POST', device, { session_token: session }, 200);
      const authorization = new URL(body.authorization_url);
      assert.equal(authorization.host, 'accounts.google.com');
      assert.equal(authorization.searchParams.get('scope'), 'openid email');
      challenge = authorization.searchParams.get('code_challenge');
      const proof = { attempt: body.attempt, session_token: session };
      await request('/auth/google/finish', 'POST', device, { ...proof, session_token: token() }, 410);
      await request('/auth/google/finish', 'POST', device, proof, 202);
      const query = `?state=${authorization.searchParams.get('state')}&code=fixture-code`;
      await request('/auth/google/callback' + query, 'GET', undefined, undefined, 200);
      await request('/auth/google/callback' + query, 'GET', undefined, undefined, 410);
      const finish = await request('/auth/google/finish', 'POST', device, proof, 200);
      return { attempt: body.attempt, session, result: finish.body };
    }

    const signup = await googleFlow(owner);
    assert.deepEqual(signup.result, { status: 'registration_required', email });
    await request('/character', 'POST', other, { ...profile, google_attempt: signup.attempt }, 410);
    const created = await request('/character', 'POST', owner, { ...profile, google_attempt: signup.attempt }, 201);
    assert.equal(created.headers['cache-control'], 'no-store');
    assert.equal(created.body.email, email);
    assert.equal(created.body.username, username);
    assert.equal(created.body.character.age, 26);
    await request('/character', 'POST', other, profile, 409);
    const manual = { ...profile, username: username + 'a' };
    assert.equal((await request('/character', 'POST', other, manual, 201)).body.email, '');

    const signin = await googleFlow(token());
    assert.equal(signin.result.status, 'restore_required');
    assert.equal(signin.result.username, username);
    assert.equal((await request('/character', 'GET', signin.session, undefined, 200)).body.character.age, 26);
    const revision = created.body.character.revision;
    const [first, second] = await Promise.all([
      request('/character', 'PUT', owner, { ...profile, age: 27, revision }),
      request('/character', 'PUT', signin.session, { ...profile, age: 28, revision }),
    ]);
    assert.deepEqual([first.code, second.code].sort(), [200, 409]);
    const latest = (await request('/character', 'GET', owner, undefined, 200)).body.character.revision;
    await request(`/character?revision=${revision}`, 'DELETE', owner, undefined, 409);
    assert.equal((await request(`/character?revision=${latest}`, 'DELETE', signin.session, undefined, 200)).body.character, null);
    assert.equal((await request('/cloud/account', 'GET', owner, undefined, 200)).body.username, username);
    const recreated = (await request('/character', 'POST', owner, profile, 201)).body;
    assert.equal(recreated.email, email);
    assert.notEqual(recreated.character.revision, revision);
    assert.equal((await request('/character', 'GET', other, undefined, 200)).body.character.age, 26);
  } finally {
    global.fetch = originalFetch;
    for (const [index, key] of googleKeys.entries()) {
      if (previousEnv[index] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[index];
    }
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
});
