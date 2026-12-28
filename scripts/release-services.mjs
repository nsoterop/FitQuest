import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  command as runCommand,
  readMain,
  repository,
  requireRelease,
  shaPattern,
} from './release.mjs';

const renderService = 'srv-d828o7pj2pic739le3ug';
const project = 'ee3a68db-3a8a-4bed-9472-01e90acdc1da';
const runtime = '3500763d3c624db350764adaff2dac94a933129f';
const preview = 'preview';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pendingDeploys = new Set([
  'created',
  'queued',
  'build_in_progress',
  'pre_deploy_in_progress',
  'update_in_progress',
]);

function parseJson(value, label) {
  try {
    return JSON.parse(value);
  } catch {
    requireRelease(false, `${label} did not return usable JSON.`);
  }
}

async function request(url, options = {}) {
  try {
    return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch {
    requireRelease(
      false,
      'A release request failed or timed out. Reconcile any attempted operation before retrying.',
    );
  }
}

async function jsonRequest(url, options) {
  const response = await request(url, options);
  requireRelease(
    response.ok,
    `A release API returned HTTP ${response.status}. Inspect the provider privately.`,
  );
  return parseJson(await response.text(), 'Release API');
}

async function poll(label, read, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await read();
    if (result) return result;
    if (attempt < attempts - 1) await delay(10_000);
  }
  requireRelease(false, `${label} did not finish in time. Inspect the provider before retrying.`);
}

async function servedManifest() {
  const response = await request(`https://u.expo.dev/${project}`, {
    headers: {
      accept: 'multipart/mixed,application/expo+json,application/json',
      'expo-protocol-version': '1',
      'expo-platform': 'ios',
      'expo-runtime-version': runtime,
      'expo-channel-name': preview,
    },
  });
  requireRelease(response.ok, 'The build-5 preview runtime did not serve a manifest.');
  let manifest;
  let extensions;
  if (response.headers.get('content-type')?.startsWith('multipart/mixed')) {
    // Undici's FormData parser accepts the same parts and boundary as multipart/form-data.
    const contentType = response.headers
      .get('content-type')
      .replace('multipart/mixed', 'multipart/form-data');
    const parts = await new Response(response.body, {
      headers: { 'content-type': contentType },
    }).formData();
    const part = async (name) => {
      const value = parts.get(name);
      return (
        value &&
        parseJson(typeof value === 'string' ? value : await value.text(), 'Expo manifest part')
      );
    };
    manifest = await part('manifest');
    extensions = await part('extensions');
  } else {
    manifest = parseJson(await response.text(), 'Expo manifest');
  }
  requireRelease(
    uuid.test(manifest?.id) &&
      manifest.runtimeVersion === runtime &&
      manifest.extra?.eas?.projectId === project,
    'The served iOS manifest has unexpected project or runtime metadata.',
  );
  return { manifest, headers: extensions?.assetRequestHeaders ?? {} };
}

async function verifyAssets({ manifest, headers }) {
  requireRelease(
    Array.isArray(manifest.assets) && manifest.launchAsset,
    'The iOS manifest is missing its asset list or launch bundle.',
  );
  for (const asset of [manifest.launchAsset, ...manifest.assets]) {
    const url = new URL(asset.url);
    requireRelease(
      url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        ['assets.eascdn.net', 'u.expo.dev'].includes(url.hostname) &&
        /^[\w-]{43}$/.test(asset.hash) &&
        typeof asset.key === 'string',
      'A served asset has unexpected host or integrity metadata.',
    );
    const response = await request(url, { headers: headers[asset.key] });
    requireRelease(response.ok && response.body, 'An iOS update asset could not be downloaded.');
    const hash = createHash('sha256');
    for await (const bytes of response.body) hash.update(bytes);
    requireRelease(
      hash.digest('base64url') === asset.hash,
      'A served iOS asset failed SHA-256 verification.',
    );
  }
}

export function createServices(root, scratch, command = runCommand) {
  const mobile = path.join(scratch, 'mobile');
  const localEnv = { RENDER_API_KEY: undefined, EXPO_TOKEN: undefined };
  const cliEnv = {
    CI: '1',
    GH_PROMPT_DISABLED: '1',
    EXPO_NO_DOTENV: '1',
    EXPO_NO_TELEMETRY: '1',
    EAS_NO_VCS: '',
    EXPO_OFFLINE: '',
    RENDER_API_KEY: undefined,
    ...Object.fromEntries(
      Object.keys(process.env)
        .filter((key) => key.startsWith('EXPO_PUBLIC_'))
        .map((key) => [key, undefined]),
    ),
  };
  let initialized = false;

  const gh = (args) =>
    parseJson(
      command(root, 'gh', args, {
        env: cliEnv,
        error: 'GitHub check failed. Inspect GitHub privately.',
      }),
      'GitHub',
    );
  const github = (endpoint) =>
    gh(['api', '--hostname', 'github.com', `repos/${repository}/${endpoint}`]);
  const eas = (subcommand, args, timeout = 60_000) =>
    parseJson(
      command(mobile, 'npx', ['--yes', 'eas-cli@24.9.0', subcommand, ...args, '--json'], {
        env: cliEnv,
        timeout,
        error: `EAS ${subcommand} failed. Inspect the FitQuest project privately before retrying.`,
      }),
      'EAS',
    );
  const render = (suffix = '', body) => {
    requireRelease(
      process.env.RENDER_API_KEY,
      'RENDER_API_KEY is required for verified Render readback.',
    );
    return jsonRequest(`https://api.render.com/v1/services/${renderService}${suffix}`, {
      headers: {
        authorization: `Bearer ${process.env.RENDER_API_KEY}`,
        'content-type': 'application/json',
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    });
  };

  function validateProject() {
    const config = parseJson(
      readFileSync(path.join(mobile, 'app.json'), 'utf8'),
      'Expo app config',
    ).expo;
    requireRelease(
      config?.owner === 'nsoterop' &&
        config.slug === 'fitquest' &&
        config.extra?.eas?.projectId === project &&
        config.updates?.url === `https://u.expo.dev/${project}` &&
        config.ios?.bundleIdentifier === 'com.nsoterop.fitquest.dev' &&
        config.ios.buildNumber === '5' &&
        config.runtimeVersion?.policy === 'fingerprint',
      'The checkout does not match the pinned FitQuest preview project.',
    );
  }

  function initialize() {
    if (initialized) return;
    command(root, 'git', ['clone', '--quiet', '--no-local', '--', root, scratch], {
      timeout: 180_000,
    });
    validateProject();
    command(mobile, 'npm', ['ci', '--ignore-scripts', '--no-audit'], {
      env: { ...cliEnv, ...localEnv },
      timeout: 240_000,
    });
    initialized = true;
  }

  function checkedChannel() {
    const channel = eas('channel:view', [preview, '--non-interactive']).currentPage;
    const [branch] = channel?.updateBranches ?? [];
    const map = parseJson(channel?.branchMapping, 'EAS channel mapping');
    requireRelease(
      channel.name === preview &&
        channel.updateBranches.length === 1 &&
        branch.name === preview &&
        map.version === 0 &&
        map.data?.length === 1 &&
        map.data[0].branchId === branch.id &&
        map.data[0].branchMappingLogic === 'true',
      'The preview channel does not exclusively target the preview branch.',
    );
  }

  function readUpdate(data, identifier) {
    const entry = Array.isArray(data) && data.find((update) => update.id === identifier);
    requireRelease(
      entry?.platform === 'ios' &&
        entry.branch === preview &&
        entry.runtimeVersion === runtime &&
        uuid.test(entry.id) &&
        uuid.test(entry.group) &&
        shaPattern.test(entry.gitCommitHash) &&
        !entry.isRollBackToEmbedded,
      'EAS did not confirm an iOS preview update with exact source metadata.',
    );
    return { id: entry.id, group: entry.group, sha: entry.gitCommitHash };
  }

  async function mobileBaseline() {
    initialize();
    checkedChannel();
    const { manifest } = await servedManifest();
    return readUpdate(eas('update:view', [manifest.id]), manifest.id);
  }

  async function renderBaseline() {
    const service = await render();
    const url = new URL(service.serviceDetails?.url ?? 'https://invalid.invalid');
    const { previews, pullRequestPreviewsEnabled } = service.serviceDetails ?? {};
    const previewsOff =
      (previews?.generation ?? (pullRequestPreviewsEnabled === 'no' ? 'off' : undefined)) ===
        'off' && pullRequestPreviewsEnabled !== 'yes';
    requireRelease(
      service.id === renderService &&
        service.name === 'fitquest-api' &&
        service.type === 'web_service' &&
        service.branch === 'codex/reset-backend-connectivity' &&
        [
          'https://github.com/nsoterop/FitQuest',
          'https://github.com/nsoterop/FitQuest.git',
        ].includes(service.repo) &&
        service.autoDeploy === 'no' &&
        (!service.autoDeployTrigger || service.autoDeployTrigger === 'off') &&
        previewsOff &&
        !service.serviceDetails?.preDeployCommand &&
        url.protocol === 'https:' &&
        url.hostname.endsWith('.onrender.com') &&
        url.origin === url.href.slice(0, -1),
      'Render binding, auto-deploy, pre-deploy command, or public URL requires review.',
    );
    const deploys = await render('/deploys?limit=20');
    requireRelease(
      Array.isArray(deploys) &&
        deploys.every(({ deploy }) => deploy?.status && !pendingDeploys.has(deploy.status)),
      'A Render deploy is active or its status is uncertain.',
    );
    const live = deploys
      .filter(({ deploy }) => deploy.status === 'live')
      .map(({ deploy }) => deploy);
    requireRelease(
      live.length === 1 &&
        shaPattern.test(live[0].commit?.id) &&
        /^dep-[a-z0-9]+$/.test(live[0].id),
      'Render did not report a single Live deploy with a known commit.',
    );
    return { id: live[0].id, sha: live[0].commit.id, origin: url.origin };
  }

  async function baselines() {
    const backend = await renderBaseline();
    const ota = await mobileBaseline();
    return { backend, ota };
  }

  function scanMessages(messages) {
    command(root, 'gitleaks', ['stdin', '--redact=100', '--no-banner'], {
      input: messages,
      env: {
        ...localEnv,
        PATH: `${process.env.PATH}:${path.join(root, '.cache', 'fitquest-tools')}`,
      },
      error: 'Commit message secret scan failed. Release stopped.',
    });
  }

  return {
    main: () => readMain(root),
    async checkPublication() {
      const branch = github('branches/main');
      const rules = github('rules/branches/main');
      requireRelease(
        typeof branch.protected === 'boolean' && Array.isArray(rules),
        'GitHub branch rules could not be verified.',
      );
      if (branch.protected || rules.length) {
        const head = command(root, 'git', ['branch', '--show-current']).trim();
        const matches = head
          ? gh([
              'pr',
              'list',
              '--repo',
              repository,
              '--head',
              head,
              '--base',
              'main',
              '--json',
              'number',
            ])
          : [];
        const number = matches.find((pr) => Number.isInteger(pr.number))?.number;
        requireRelease(
          false,
          number
            ? `Main is protected. Use existing PR #${number}.`
            : 'Main is protected. Use the required PR workflow.',
        );
      }
    },
    baselines,
    scanMessages,
    async checkBaselines(initial, deployed) {
      const current = await baselines();
      requireRelease(
        (deployed ? current.backend.sha === deployed : current.backend.id === initial.backend.id) &&
          current.ota.id === initial.ota.id,
        'Render Live or the served preview changed during release. Review again.',
      );
    },
    verify() {
      command(root, 'npm', ['run', 'verify'], {
        env: localEnv,
        timeout: 1_200_000,
        error: 'Local verification failed. Run npm run verify separately for details.',
      });
    },
    checkFingerprint(target) {
      initialize();
      command(scratch, 'git', ['fetch', '--quiet', '--no-tags', 'origin', target]);
      command(scratch, 'git', ['checkout', '--quiet', '--detach', target]);
      validateProject();
      command(mobile, 'npm', ['ci', '--ignore-scripts', '--no-audit'], {
        env: { ...cliEnv, ...localEnv },
        timeout: 240_000,
      });
      const fingerprint = eas(
        'fingerprint:generate',
        ['--platform', 'ios', '--environment', preview, '--non-interactive'],
        240_000,
      );
      requireRelease(
        fingerprint.hash === runtime,
        'The iOS fingerprint differs from build 5. A separately authorized native release is required.',
      );
    },
    push(target, previous) {
      command(root, 'npm', ['run', 'check:secrets'], {
        env: localEnv,
        timeout: 180_000,
        error: 'Final source secret scan failed. Publication stopped.',
      });
      const messages = command(root, 'git', ['log', '--format=%B', `${previous}..${target}`]);
      scanMessages(messages);
      requireRelease(
        readMain(root) === previous,
        'Main moved after the source scans. Review again.',
      );
      command(
        root,
        'git',
        [
          'push',
          '--no-follow-tags',
          '--recurse-submodules=no',
          'origin',
          `${target}:refs/heads/main`,
        ],
        {
          timeout: 180_000,
          error: 'Fast-forward push did not confirm success. Inspect GitHub main before retrying.',
        },
      );
    },
    async checks(target) {
      const run = await poll('GitHub Checks', () => {
        const runs = gh([
          'run',
          'list',
          '--repo',
          repository,
          '--workflow',
          'checks.yml',
          '--branch',
          'main',
          '--commit',
          target,
          '--event',
          'push',
          '--limit',
          '5',
          '--json',
          'databaseId,headSha,status,conclusion',
        ]);
        const latest = runs[0];
        if (!latest) return null;
        requireRelease(
          latest.headSha === target && Number.isSafeInteger(latest.databaseId),
          'GitHub returned an unexpected Checks run.',
        );
        if (latest.status !== 'completed') return null;
        requireRelease(latest.conclusion === 'success', 'Exact-source GitHub Checks failed.');
        return latest;
      });
      const detail = gh([
        'run',
        'view',
        String(run.databaseId),
        '--repo',
        repository,
        '--json',
        'headSha,conclusion,jobs',
      ]);
      requireRelease(
        detail.headSha === target &&
          detail.conclusion === 'success' &&
          ['quality', 'secrets'].every((name) =>
            detail.jobs?.some(
              (job) =>
                job.name === name && job.status === 'completed' && job.conclusion === 'success',
            ),
          ),
        'Exact-source quality and secrets jobs were not both verified.',
      );
    },
    async deploy(target) {
      const requested = await render('/deploys', { commitId: target });
      requireRelease(
        /^dep-[a-z0-9]+$/.test(requested.id),
        'Render did not confirm the deploy request ID.',
      );
      await poll('Render deploy', async () => {
        const deploy = await render(`/deploys/${requested.id}`);
        requireRelease(
          deploy.id === requested.id && deploy.commit?.id === target,
          'Render did not report the requested exact SHA.',
        );
        if (pendingDeploys.has(deploy.status)) return null;
        requireRelease(deploy.status === 'live', 'Render deploy ended without going Live.');
        return deploy;
      });
      const live = await renderBaseline();
      requireRelease(
        live.id === requested.id && live.sha === target,
        'The requested Render deploy is not the current Live deploy.',
      );
      const health = await jsonRequest(`${live.origin}/health`);
      const privateRoute = await request(`${live.origin}/workout-journal`);
      await privateRoute.body?.cancel();
      requireRelease(
        health.service === 'fitquest-api' &&
          health.status === 'ok' &&
          privateRoute.status === 401 &&
          /\bno-store\b/i.test(privateRoute.headers.get('cache-control') ?? ''),
        'Public health or the unsigned private-route check failed.',
      );
    },
    async publish(target) {
      requireRelease(
        command(scratch, 'git', ['rev-parse', 'HEAD']).trim() === target &&
          !command(scratch, 'git', ['status', '--porcelain', '--untracked-files=all']).trim(),
        'The isolated OTA checkout is not clean at the checked SHA.',
      );
      checkedChannel();
      const published = eas(
        'update',
        [
          '--branch',
          preview,
          '--platform',
          'ios',
          '--environment',
          preview,
          '--message',
          `FitQuest ${target}`,
          '--non-interactive',
        ],
        1_200_000,
      );
      requireRelease(
        Array.isArray(published) && published.length === 1,
        'EAS did not return one iOS update.',
      );
      const update = readUpdate(published, published[0].id);
      requireRelease(update.sha === target, 'EAS did not record the exact checked SHA.');
      const served = await poll(
        'Preview manifest',
        async () => {
          const response = await servedManifest();
          return response.manifest.id === update.id ? response : null;
        },
        12,
      );
      const confirmed = readUpdate(eas('update:view', [update.group]), served.manifest.id);
      requireRelease(
        confirmed.sha === target && confirmed.group === update.group,
        'The served preview does not match the published group and source.',
      );
      await verifyAssets(served);
      console.log(
        `Verified preview group ${update.group} and ${1 + served.manifest.assets.length} served files.`,
      );
    },
    report: (message) => console.log(message),
  };
}
