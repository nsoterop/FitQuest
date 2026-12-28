import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { delivery, executeRelease, inspect } from './release.mjs';
import { createServices } from './release-services.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'fitquest-release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'FitQuest Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  const write = (file, body) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body);
  };
  const commit = (message, files) => {
    git('add', '--', ...files);
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  write('.gitignore', '.cache/\n');
  const base = commit('fixture baseline', ['.gitignore']);
  git('update-ref', 'refs/remotes/origin/main', base);
  return { root, git, write, commit, base };
}

function mocks(base, remote = base) {
  const events = [];
  return {
    events,
    services: {
      main: () => remote,
      checkPublication: () => events.push('rules'),
      baselines: () => ({ backend: { id: 'live', sha: base }, ota: { id: 'update', sha: base } }),
      verify: () => events.push('verify'),
      scanMessages: () => events.push('message scan'),
      checkFingerprint: () => events.push('fingerprint'),
      checkBaselines: () => events.push('readback'),
      push: (sha) => {
        remote = sha;
        events.push('push');
      },
      checks: () => events.push('CI'),
      deploy: () => events.push('deploy'),
      publish: () => events.push('OTA'),
      report: () => {},
    },
  };
}

test('preview shows library and source scope with a read-only index and refuses dirty execution', async (t) => {
  const { root, git, write } = fixture(t);
  write('mobile/package.json', '{}');
  git('add', 'mobile/package.json');
  write('backend/src/shared/new.ts', 'export {};\n');
  write('README.md', '# New notes\n');
  const before = readFileSync(path.join(root, '.git/index'));
  const plan = inspect(root);
  assert.deepEqual(plan.staged, ['mobile/package.json']);
  assert.deepEqual(plan.scope, ['ota']);
  assert.deepEqual(plan.pendingScope, ['backend', 'ota', 'source']);
  assert.ok(
    plan.changes.some(({ path, index }) => path === 'backend/src/shared/new.ts' && index === '?'),
  );
  assert.deepEqual(readFileSync(path.join(root, '.git/index')), before);
  await assert.rejects(executeRelease(root, plan, { reviewed: plan.review }, {}), /unstaged/);
});

test('an existing schema guard permits unrelated work but changes to the allowance still block release', (t) => {
  const { root, git, write, commit } = fixture(t);
  const guard = 'database/migrations/evaluation.sql';
  write(guard, "SELECT position('account_ai_monthly_limit' in reservation_definition);\n");
  const baseline = commit('existing evaluation cap guard', [guard]);
  git('update-ref', 'refs/remotes/origin/main', baseline);
  write('README.md', 'Source only.\n');
  git('add', 'README.md');
  assert.deepEqual(inspect(root).blockers, []);
  write(guard, "SELECT 'account_ai_monthly_limit';\n");
  git('add', guard);
  assert.ok(inspect(root).blockers.some((message) => message.includes('owner-local')));
});

test('staged and squashed local-only allowance, migrations and native changes fail before services', async (t) => {
  const { root, git, base, write, commit } = fixture(t);
  write('backend/src/ai/allowance.ts', 'export const denial = "account_ai_monthly_limit";\n');
  git('add', 'backend/src/ai/allowance.ts');
  assert.ok(inspect(root).blockers.some((message) => message.includes('owner-local')));
  commit('unrelated-looking squash', ['backend/src/ai/allowance.ts']);
  git('rm', 'backend/src/ai/allowance.ts');
  git('commit', '-qm', 'hide previous change');
  assert.ok(inspect(root).blockers.some((message) => message.includes('owner-local')));
  git('reset', '--hard', base);
  write('database/migrations/new.sql', 'select 1;\n');
  write('mobile/app.json', '{}');
  const target = commit('manual work', ['database/migrations/new.sql', 'mobile/app.json']);
  const plan = inspect(root);
  assert.equal(plan.head, target);
  assert.deepEqual(plan.scope, ['migration', 'native']);
  await assert.rejects(
    executeRelease(root, plan, { reviewed: plan.review }, {}),
    /migration.*native/,
  );
});

test('release compares independent delivered graphs even with main current', (t) => {
  const { root, base, write, commit, git } = fixture(t);
  write('database/migrations/approved.sql', 'select 1;\n');
  const migrated = commit('migration already handled with backend', [
    'database/migrations/approved.sql',
  ]);
  write('mobile/App.tsx', 'export {};\n');
  const head = commit('mobile change not yet delivered', ['mobile/App.tsx']);
  git('update-ref', 'refs/remotes/origin/main', head);
  const plan = inspect(root);
  assert.deepEqual(delivery(root, plan, { backend: migrated, ota: base }), {
    backend: false,
    ota: true,
  });
  assert.throws(
    () => delivery(root, plan, { backend: base, ota: base }),
    /backend baseline.*migration/,
  );
  write('mobile/app.json', '{}');
  const native = commit('native change already delivered', ['mobile/app.json']);
  write('backend/src/server.ts', 'export {};\n');
  const backend = commit('backend change not yet delivered', ['backend/src/server.ts']);
  git('update-ref', 'refs/remotes/origin/main', backend);
  assert.deepEqual(delivery(root, inspect(root), { backend: migrated, ota: native }), {
    backend: true,
    ota: false,
  });
});

test('reviewed staged source commits exactly once and checks the exact pushed SHA before shared delivery', async (t) => {
  const { root, base, git, write } = fixture(t);
  write('backend/src/shared/value.ts', 'export const fixture = true;\n');
  git('add', 'backend/src/shared/value.ts');
  const plan = inspect(root);
  const { events, services } = mocks(base);
  const push = services.push;
  services.push = (sha) => {
    assert.equal(sha, git('rev-parse', 'HEAD'));
    assert.equal(git('rev-parse', 'HEAD^'), base);
    push(sha);
  };
  await executeRelease(
    root,
    plan,
    { reviewed: plan.review, message: 'Reviewed fixture', backend: true, ota: true },
    services,
  );
  assert.deepEqual(events, [
    'rules',
    'verify',
    'message scan',
    'fingerprint',
    'readback',
    'push',
    'CI',
    'readback',
    'deploy',
    'readback',
    'OTA',
  ]);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(existsSync(path.join(root, '.cache/fitquest-release/render.attempt')), false);
});

test('remote divergence and unapproved delivery stop before writes', async (t) => {
  const { root, base, write, commit } = fixture(t);
  write('mobile/src/view.ts', 'export {};\n');
  commit('mobile-only', ['mobile/src/view.ts']);
  const plan = inspect(root);
  const changedRemote = mocks(base, '1'.repeat(40));
  await assert.rejects(
    executeRelease(root, plan, { reviewed: plan.review }, changedRemote.services),
    /Remote main moved/,
  );
  assert.deepEqual(changedRemote.events, []);
  const { services, events } = mocks(base);
  await assert.rejects(
    executeRelease(root, plan, { reviewed: plan.review }, services),
    /requires --ota/,
  );
  assert.deepEqual(events, ['rules']);
});

test('CI failure prevents delivery and a partial Render failure prevents OTA or redeploy', async (t) => {
  const { root, base, write, commit } = fixture(t);
  write('backend/src/shared/value.ts', 'export {};\n');
  const target = commit('shared change', ['backend/src/shared/value.ts']);
  const plan = inspect(root);
  const options = { reviewed: plan.review, backend: true, ota: true };
  const first = mocks(base);
  first.services.checks = () => {
    throw new Error('fixture CI failed');
  };
  await assert.rejects(executeRelease(root, plan, options, first.services), /CI failed/);
  assert.ok(!first.events.includes('deploy') && !first.events.includes('OTA'));
  const second = mocks(base, target);
  second.services.deploy = () => {
    throw new Error('fixture deploy reply lost');
  };
  await assert.rejects(executeRelease(root, plan, options, second.services), /reply lost/);
  assert.ok(!second.events.includes('push') && !second.events.includes('OTA'));
  assert.equal(
    readFileSync(path.join(root, '.cache/fitquest-release/render.attempt'), 'utf8').trim(),
    target,
  );
  await assert.rejects(executeRelease(root, plan, options, {}), /earlier deploy or OTA attempt/);
});

test('service adapters validate the linked Render branch and EAS mapping and verify exact delivered bytes', async (t) => {
  const { root, write } = fixture(t);
  const project = 'ee3a68db-3a8a-4bed-9472-01e90acdc1da';
  const runtime = '3500763d3c624db350764adaff2dac94a933129f';
  const source = 'a'.repeat(40);
  const update = {
    id: '11111111-1111-1111-1111-111111111111',
    group: '22222222-2222-2222-2222-222222222222',
    platform: 'ios',
    branch: 'preview',
    runtimeVersion: runtime,
    gitCommitHash: source,
  };
  write(
    'mobile/app.json',
    JSON.stringify({
      expo: {
        owner: 'nsoterop',
        slug: 'fitquest',
        extra: { eas: { projectId: project } },
        updates: { url: `https://u.expo.dev/${project}` },
        ios: { buildNumber: '5', bundleIdentifier: 'com.nsoterop.fitquest.dev' },
        runtimeVersion: { policy: 'fingerprint' },
      },
    }),
  );
  let previews = 'off';
  let mapping = 'true';
  let fingerprint = runtime;
  let assetBody = 'synthetic launch';
  const calls = [];
  const oldKey = process.env.RENDER_API_KEY;
  process.env.RENDER_API_KEY = 'synthetic-credential';
  t.after(() => {
    if (oldKey === undefined) delete process.env.RENDER_API_KEY;
    else process.env.RENDER_API_KEY = oldKey;
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const address = new URL(url);
    if (address.hostname === 'api.render.com') {
      if (options.method === 'POST') {
        assert.deepEqual(JSON.parse(options.body), { commitId: source });
        calls.push('POST Render');
        return Response.json({ id: 'dep-fixture' });
      }
      if (address.pathname.endsWith('/deploys')) {
        return Response.json([
          { deploy: { id: 'dep-fixture', status: 'live', commit: { id: source } } },
        ]);
      }
      if (address.pathname.endsWith('/dep-fixture')) {
        return Response.json({ id: 'dep-fixture', status: 'live', commit: { id: source } });
      }
      return Response.json({
        id: 'srv-d828o7pj2pic739le3ug',
        name: 'fitquest-api',
        type: 'web_service',
        repo: 'https://github.com/nsoterop/FitQuest',
        autoDeploy: 'no',
        autoDeployTrigger: 'off',
        branch: 'codex/reset-backend-connectivity',
        serviceDetails: { url: 'https://fixture.onrender.com', previews: { generation: previews } },
      });
    }
    if (address.hostname === 'fixture.onrender.com') {
      if (address.pathname === '/health')
        return Response.json({ service: 'fitquest-api', status: 'ok' });
      assert.equal(address.pathname, '/workout-journal');
      assert.equal(options.headers, undefined);
      return new Response(null, { status: 401, headers: { 'cache-control': 'no-store' } });
    }
    if (address.hostname === 'u.expo.dev') {
      assert.equal(options.headers['expo-runtime-version'], runtime);
      const manifest = {
        id: update.id,
        runtimeVersion: runtime,
        extra: { eas: { projectId: project } },
        assets: [],
        launchAsset: {
          key: 'launch',
          url: 'https://assets.eascdn.net/fixture',
          hash: createHash('sha256').update('synthetic launch').digest('base64url'),
        },
      };
      const parts = new FormData();
      parts.append('manifest', JSON.stringify(manifest));
      parts.append(
        'extensions',
        JSON.stringify({ assetRequestHeaders: { launch: { 'x-fixture': 'required' } } }),
      );
      const encoded = new Response(parts);
      return new Response(encoded.body, {
        headers: {
          'content-type': encoded.headers
            .get('content-type')
            .replace('multipart/form-data', 'multipart/mixed'),
        },
      });
    }
    assert.equal(address.hostname, 'assets.eascdn.net');
    assert.equal(options.headers['x-fixture'], 'required');
    return new Response(assetBody);
  });
  const run = (_directory, program, args, options) => {
    if (program === 'git') return args[0] === 'rev-parse' ? `${source}\n` : '';
    if (program === 'npm') {
      assert.equal(options.env.RENDER_API_KEY, undefined);
      assert.equal(options.env.EXPO_TOKEN, undefined);
      return '';
    }
    assert.equal(program, 'npx');
    assert.equal(args[1], 'eas-cli@24.9.0');
    const operation = args[2];
    if (operation === 'channel:view')
      return JSON.stringify({
        currentPage: {
          name: 'preview',
          updateBranches: [{ name: 'preview', id: 'preview-branch' }],
          branchMapping: JSON.stringify({
            version: 0,
            data: [{ branchId: 'preview-branch', branchMappingLogic: mapping }],
          }),
        },
      });
    if (operation === 'fingerprint:generate') return JSON.stringify({ hash: fingerprint });
    assert.ok(['update:view', 'update'].includes(operation));
    if (operation === 'update') calls.push('EAS update');
    return JSON.stringify([update]);
  };
  const services = createServices(root, root, run);
  assert.equal((await services.baselines()).ota.sha, source);
  previews = 'automatic';
  await assert.rejects(services.baselines(), /Render binding/);
  previews = 'off';
  mapping = 'fractional';
  await assert.rejects(services.baselines(), /exclusively/);
  mapping = 'true';
  fingerprint = 'different';
  assert.throws(() => services.checkFingerprint(source), /fingerprint differs/);
  fingerprint = runtime;
  services.checkFingerprint(source);
  services.verify();
  await services.deploy(source);
  await services.publish(source);
  assert.deepEqual(calls, ['POST Render', 'EAS update']);
  assetBody = 'corrupt launch';
  await assert.rejects(services.publish(source), /SHA-256 verification/);
});
