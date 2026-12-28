import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createServices } from './release-services.mjs';

export const repository = 'nsoterop/FitQuest';
const originUrls = [
  'https://github.com/nsoterop/FitQuest.git',
  'git@github.com:nsoterop/FitQuest.git',
];
const localOnly = [
  'a399ad2db3b8eff4abfe8efbc9d6b3e25170ab9b',
  '5860520e330a2c1fc1238bad5d9030f7f2399c9c',
];
const allowancePattern =
  'account_ai_monthly_limit|account_monthly_ai_allowance|monthlyAllowanceDatabaseFixture|[$]4/account/UTC|[$]4 monthly AI allowance';
const allowancePaths = [
  'backend/src',
  'backend/.env.example',
  'mobile/src',
  'mobile/tests',
  'database',
];
export const shaPattern = /^[a-f0-9]{40}$/;

export function requireRelease(condition, message) {
  if (!condition) throw new ReleaseError(message);
}

class ReleaseError extends Error {}

export function command(root, commandName, args, options = {}) {
  const result = spawnSync(commandName, args, {
    cwd: root,
    encoding: 'utf8',
    input: options.input,
    env: {
      ...process.env,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_TERMINAL_PROMPT: '0',
      ...options.env,
    },
    timeout: options.timeout ?? 60_000,
    maxBuffer: 24 * 1024 * 1024,
  });
  if (options.allowOne && result.status === 1) return null;
  requireRelease(
    result.status === 0,
    options.error ?? `${commandName} failed. Inspect it privately before retrying.`,
  );
  return result.stdout;
}

function git(root, args, options) {
  return command(root, 'git', ['-c', 'core.fsmonitor=false', ...args], options);
}

function splitPaths(output) {
  return output.split('\0').filter(Boolean);
}

function ancestor(root, older, newer) {
  return git(root, ['merge-base', '--is-ancestor', older, newer], { allowOne: true }) !== null;
}

export function classify(paths) {
  const result = new Set();
  for (const file of paths) {
    if (/^database\/(migrations\/|setup\/(?:manifest\.json|profiles\.sql)$)/.test(file))
      result.add('migration');
    else if (/^mobile\/(ios\/|android\/|plugins\/|app\.|eas\.json$|assets\/branding\/)/.test(file))
      result.add('native');
    else if (
      /^(?:docs\/|scripts\/|backend\/src\/(?:tests|evaluation)\/|mobile\/tests\/)/.test(file) ||
      /(?:^|\/)(?:README|LICENSE|CONTRIBUTING|SECURITY|AGENTS|THIRD_PARTY_NOTICES)(?:\.md)?$/.test(
        file,
      ) ||
      /^(?:package(?:-lock)?\.json|\.gitignore|\.gitleaksignore|\.nvmrc|\.prettier(?:ignore|rc\.json)|eslint\.config\.mjs|\.github\/workflows\/checks\.yml|backend\/(?:\.env\.example|tsconfig\.test\.json)|mobile\/\.gitignore|database\/(?:package(?:-lock)?\.json|setup\/install(?:\.test)?\.mjs))$/.test(
        file,
      )
    )
      result.add('source');
    else if (file.startsWith('backend/src/shared/')) {
      result.add('backend');
      result.add('ota');
    } else if (
      /^backend\/(?:src\/|Dockerfile$|\.dockerignore$|package(?:-lock)?\.json$|tsconfig\.json$|catalog\/|certs\/)/.test(
        file,
      )
    )
      result.add('backend');
    else if (
      /^mobile\/(?:src\/|assets\/|App\.tsx$|index\.ts$|metro\.config\.js$|tsconfig\.json$|package(?:-lock)?\.json$)/.test(
        file,
      )
    )
      result.add('ota');
    else result.add('review');
  }
  return result;
}

function diff(root, base, target) {
  return splitPaths(git(root, ['diff', '--name-only', '--no-renames', '-z', base, target, '--']));
}

function policyBlocked(root, base, head) {
  for (const commit of localOnly) {
    const hash = git(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], {
      allowOne: true,
    });
    if (hash && ancestor(root, hash.trim(), head)) return true;
  }
  const staged = git(
    root,
    [
      'diff',
      '--cached',
      '--quiet',
      '--no-ext-diff',
      '-G',
      allowancePattern,
      '--',
      ...allowancePaths,
    ],
    { allowOne: true },
  );
  const history = git(root, [
    'log',
    '-m',
    '--format=%H',
    '-1',
    '-G',
    allowancePattern,
    `${base}..${head}`,
    '--',
    ...allowancePaths,
  ]);
  return staged === null || Boolean(history.trim());
}

export function inspect(root) {
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const base = git(root, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'], {
    allowOne: true,
  })?.trim();
  const changes = splitPaths(
    git(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']),
  ).map((entry) => ({ index: entry[0], worktree: entry[1], path: entry.slice(3) }));
  const staged = changes
    .filter(({ index }) => index !== ' ' && index !== '?')
    .map((entry) => entry.path);
  const blockers = [];
  let commits = [];
  let paths = staged;
  if (!base) blockers.push('Cached origin/main is missing.');
  else {
    commits = git(root, ['rev-list', '--reverse', `${base}..${head}`])
      .trim()
      .split('\n')
      .filter(Boolean);
    paths = [
      ...staged,
      ...splitPaths(
        git(root, [
          'log',
          '-m',
          '--format=',
          '--name-only',
          '--no-renames',
          '-z',
          `${base}..${head}`,
        ]),
      ),
    ];
    if (!ancestor(root, base, head))
      blockers.push('HEAD is behind or diverges from cached origin/main.');
    if (policyBlocked(root, base, head))
      blockers.push('The owner-local AI allowance is in the candidate ancestry or content.');
  }
  const scope = [...classify(paths)].sort();
  for (const category of ['migration', 'native', 'review']) {
    if (scope.includes(category))
      blockers.push(`Candidate ${category} paths require separate handling.`);
  }
  if (changes.some(({ worktree, index }) => worktree !== ' ' || !' MADT'.includes(index))) {
    blockers.push('Execution requires no untracked, unstaged or conflicted paths.');
  }
  const review = createHash('sha256')
    .update(JSON.stringify([base, head, git(root, ['ls-files', '--stage', '-z']), changes]))
    .digest('hex');
  const pendingScope = [...classify(changes.map((entry) => entry.path))].sort();
  return { head, base, review, commits, changes, staged, pendingScope, scope, blockers };
}

function assertRemote(root) {
  for (const option of [['--all'], ['--push', '--all']]) {
    const urls = git(root, ['remote', 'get-url', ...option, 'origin'])
      .trim()
      .split('\n');
    requireRelease(
      urls.length === 1 && originUrls.includes(urls[0]),
      'Origin must point only to nsoterop/FitQuest.',
    );
  }
}

export function readMain(root) {
  assertRemote(root);
  const output = git(root, ['ls-remote', '--symref', 'origin', 'HEAD', 'refs/heads/main']);
  const match = output.match(/^([a-f0-9]{40})\trefs\/heads\/main$/m);
  requireRelease(
    output.includes('ref: refs/heads/main\tHEAD\n') && match,
    'Remote default branch or main revision is uncertain.',
  );
  return match[1];
}

export function delivery(root, plan, baselines) {
  const result = {};
  for (const kind of ['backend', 'ota']) {
    const base = baselines[kind];
    requireRelease(
      shaPattern.test(base) && ancestor(root, base, plan.head),
      `The delivered ${kind} source must be a known ancestor of HEAD.`,
    );
    const scope = classify([...diff(root, base, plan.head), ...plan.staged]);
    requireRelease(
      !scope.has('review') && !scope.has(kind === 'backend' ? 'migration' : 'native'),
      `The ${kind} baseline comparison found a migration, native input or unknown path. Separate review required.`,
    );
    result[kind] = scope.has(kind);
  }
  return result;
}

function attemptFile(root, operation) {
  return path.join(root, '.cache', 'fitquest-release', `${operation}.attempt`);
}

async function runOnce(root, operation, sha, execute) {
  const file = attemptFile(root, operation);
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    writeFileSync(file, `${sha}\n`, { flag: 'wx', mode: 0o600 });
  } catch {
    throw new ReleaseError(
      `A ${operation} attempt could not be reserved. Reconcile local state before retrying.`,
    );
  }
  await execute();
  rmSync(file);
}

function reserve(file, message) {
  try {
    closeSync(openSync(file, 'wx', 0o600));
  } catch {
    throw new ReleaseError(message);
  }
}

export async function executeRelease(root, plan, options, services) {
  requireRelease(!plan.blockers.length, plan.blockers.join(' '));
  requireRelease(
    options.reviewed === plan.review,
    'Supply the current preview review token after reviewing this release.',
  );
  requireRelease(
    Boolean(options.message) === Boolean(plan.staged.length),
    'Supply --message only when committing reviewed staged changes.',
  );
  requireRelease(
    !['render', 'preview'].some((kind) => existsSync(attemptFile(root, kind))),
    'An earlier deploy or OTA attempt needs reconciliation before another release.',
  );
  const remote = await services.main();
  requireRelease(
    remote === plan.base || remote === plan.head,
    'Remote main moved. Refresh the local tracking ref and review again.',
  );
  if (remote !== plan.head || plan.staged.length) await services.checkPublication();
  const initial = await services.baselines();
  const changes = delivery(root, plan, { backend: initial.backend.sha, ota: initial.ota.sha });
  requireRelease(
    !changes.backend || options.backend,
    'A backend deploy is pending. Backend delivery requires --backend and owner authority.',
  );
  requireRelease(
    !changes.ota || options.ota,
    'A preview OTA is pending. Mobile delivery requires --ota and owner authority.',
  );
  if (remote === plan.head && !plan.staged.length && !changes.backend && !changes.ota) {
    services.report('Main, Render and preview already match the applicable source graphs.');
    return;
  }

  await services.verify();
  requireRelease(
    inspect(root).review === plan.review,
    'The reviewed Git state changed during local verification.',
  );
  requireRelease(
    (await services.main()) === remote,
    'Remote main changed during local verification.',
  );
  let target = plan.head;
  if (plan.staged.length) {
    services.scanMessages(options.message);
    requireRelease(
      inspect(root).review === plan.review,
      'The reviewed index changed before commit.',
    );
    const tree = git(root, ['write-tree']).trim();
    git(root, ['commit', '-m', options.message], {
      timeout: 180_000,
      error: 'The scoped local commit failed. Inspect Git status before continuing.',
    });
    target = git(root, ['rev-parse', 'HEAD']).trim();
    requireRelease(
      git(root, ['rev-parse', 'HEAD^', 'HEAD^{tree}']).trim() === `${plan.head}\n${tree}`,
      'The created commit differs from the reviewed index or parent.',
    );
    services.report(`Created reviewed local commit ${target}.`);
  }

  function assertTree() {
    const current = inspect(root);
    requireRelease(
      current.head === target && !current.changes.length && !current.blockers.length,
      'The release checkout changed or failed its policy checks.',
    );
  }

  assertTree();
  if (changes.ota) await services.checkFingerprint(target);
  await services.checkBaselines(initial);
  requireRelease((await services.main()) === remote, 'Remote main moved before publication.');
  assertTree();
  if (remote !== target) {
    await services.push(target, remote);
    requireRelease(
      (await services.main()) === target,
      'GitHub main does not report the exact published SHA.',
    );
    services.report(`Published main at ${target}.`);
  }
  await services.checks(target);
  services.report(`Exact-source GitHub Checks passed for ${target}.`);
  await services.checkBaselines(initial);
  requireRelease((await services.main()) === target, 'Main moved during Checks. Delivery stopped.');
  assertTree();
  if (changes.backend) {
    await runOnce(root, 'render', target, () => services.deploy(target));
    services.report(`Render is Live at ${target}. Health and unsigned access checks passed.`);
  }
  if (changes.ota) {
    await services.checkBaselines(initial, changes.backend ? target : undefined);
    requireRelease(
      (await services.main()) === target,
      'Main moved before the OTA. Delivery stopped.',
    );
    assertTree();
    await runOnce(root, 'preview', target, () => services.publish(target));
    services.report(`Preview serves the verified iOS update for ${target}.`);
  }
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      execute: { type: 'boolean' },
      reviewed: { type: 'string' },
      message: { type: 'string' },
      backend: { type: 'boolean' },
      ota: { type: 'boolean' },
    },
  });
  const root = process.cwd();
  const plan = inspect(root);
  console.log(
    JSON.stringify(
      {
        mode: options.execute ? 'execute' : 'offline preview',
        ...plan,
        delivery: 'Compare the actual Render and compatible iOS preview baselines at execution.',
      },
      null,
      2,
    ),
  );
  if (!options.execute) {
    requireRelease(
      !options.reviewed && !options.message && !options.backend && !options.ota,
      'Release options require --execute.',
    );
    return;
  }
  requireRelease(!plan.blockers.length, plan.blockers.join(' '));
  requireRelease(
    options.reviewed === plan.review,
    'Supply the current preview token after reviewing the owner scope, triggers and settings.',
  );
  const state = path.join(root, '.cache', 'fitquest-release');
  mkdirSync(state, { recursive: true });
  const lock = path.join(state, 'running');
  reserve(lock, 'Another release is running or its lock requires reconciliation.');
  let scratch;
  try {
    scratch = mkdtempSync(path.join(tmpdir(), 'fitquest-release-'));
    await executeRelease(root, plan, options, createServices(root, scratch));
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    rmSync(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof ReleaseError
        ? error.message
        : 'Release stopped on an unexpected error. Inspect state privately.',
    );
    process.exitCode = 1;
  }
}
