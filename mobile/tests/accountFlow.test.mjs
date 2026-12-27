import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { beforeEach } from 'node:test';
beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-04T12:00:00Z') }));
import { registerHooks } from 'node:module';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.EXPO_PUBLIC_API_URL = 'https://fitquest-api.example';
// Existing account-flow fixtures use a separate synthetic preferences service.
let preferenceHandler = async (_url, options) => ({
  status: 200,
  json: async () => ({
    weightUnit: options?.body ? JSON.parse(options.body).weightUnit : 'lb',
    revision: options?.body ? 1 : 0,
  }),
});
let resetHandler = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ dataVersion: null, operationId: null }),
});
let flowFetch = globalThis.fetch;
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  get: () => {
    const implementation = flowFetch;
    return async (url, options) =>
      String(url).endsWith('/account-preferences')
        ? preferenceHandler(url, options)
        : /\/account\/reset(?:\/cancel)?$/.test(String(url))
          ? resetHandler(url, options)
          : implementation(url, options);
  },
  set: (fn) => {
    flowFetch = fn;
  },
});
let authListener;
const alice = {
  user: { id: 'alice', email: 'alice@example.test', email_confirmed_at: '2026-10-02T12:00:00Z' },
  access_token: 'alice-token',
};
const bob = {
  user: { id: 'bob', email: 'bob@example.test', email_confirmed_at: '2026-10-02T12:00:00Z' },
  access_token: 'bob-token',
};
let session = alice;
let restore = async () => ({ data: { session }, error: null });
let verify = async () => ({ data: { user: session?.user ?? null }, error: null });
let loginError = null;
let logoutError = null;
let signupCalls = 0;
globalThis.__fitquestSecure = new Map();
globalThis.__fitquestAppStateListeners = new Set();
globalThis.__fitquestTestClient = {
  auth: {
    onAuthStateChange: (callback) => {
      authListener = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getSession: () => restore(),
    getUser: (token) => verify(token),
    startAutoRefresh() {},
    stopAutoRefresh() {},
    signOut: async () => {
      if (logoutError) return { error: logoutError };
      session = null;
      authListener('SIGNED_OUT', null);
      return { error: null };
    },
    signInWithPassword: async () => {
      if (loginError) return { data: { session: null }, error: loginError };
      session = bob;
      authListener('SIGNED_IN', bob);
      return { data: { session: bob }, error: null };
    },
    signUp: async () => {
      signupCalls++;
      return { data: { session: null }, error: null };
    },
    setSession: async () => {
      session = alice;
      authListener('SIGNED_IN', alice);
      return { data: { session: alice }, error: null };
    },
  },
};
const native = `export const Image='Image', View='View', Text='Text', TextInput='TextInput', Pressable='Pressable', ScrollView='ScrollView', Modal='Modal', KeyboardAvoidingView='KeyboardAvoidingView';
  export const AccessibilityInfo={setAccessibilityFocus(){}};export const findNodeHandle=()=>null;
  export const Platform={OS:'ios'}; export const useWindowDimensions=()=>({width:375,height:812,fontScale:(globalThis.__fitquestFontScale??1)});
  export const StyleSheet={create:x=>x}; export const Keyboard={dismiss(){},addListener(){return {remove(){}}}};
  export const AppState={currentState:'active',addEventListener:(_event,callback)=>{globalThis.__fitquestAppStateListeners.add(callback);return {remove(){globalThis.__fitquestAppStateListeners.delete(callback)}}}};
  export const Linking={addEventListener:(_name,callback)=>{globalThis.__fitquestLinkListener=callback;return {remove(){}}},getInitialURL:async()=>null};`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native') return { url: 'fitquest-test:native', shortCircuit: true };
    if (specifier === 'expo-status-bar') return { url: 'fitquest-test:status', shortCircuit: true };
    if (specifier === 'expo-secure-store')
      return { url: 'fitquest-test:secure', shortCircuit: true };
    if (specifier === 'react-native-safe-area-context')
      return { url: 'fitquest-test:safe', shortCircuit: true };
    if (specifier === './supabase' && context.parentURL?.endsWith('/AccountPanel.tsx'))
      return { url: 'fitquest-test:auth', shortCircuit: true };
    if (
      specifier.endsWith('.js') &&
      specifier.startsWith('.') &&
      context.parentURL?.includes('/backend/src/')
    ) {
      const url = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(url))) return next(url.href, context);
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const base = new URL(specifier, context.parentURL);
      for (const extension of ['.ts', '.tsx']) {
        const url = `${base.href}${extension}`;
        if (existsSync(fileURLToPath(url))) return next(url, context);
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.png'))
      return {
        format: 'module',
        source: `export default ${JSON.stringify(url)};`,
        shortCircuit: true,
      };
    if (url === 'fitquest-test:native')
      return { format: 'module', source: native, shortCircuit: true };
    if (url === 'fitquest-test:status')
      return {
        format: 'module',
        source: "export const StatusBar='StatusBar';",
        shortCircuit: true,
      };
    if (url === 'fitquest-test:secure')
      return {
        format: 'module',
        source: `export const WHEN_UNLOCKED_THIS_DEVICE_ONLY=1;
      export async function getItemAsync(k){return globalThis.__fitquestSecure.get(k)??null}
      export async function setItemAsync(k,v){if(globalThis.__fitquestSecureFailure)throw Error('synthetic storage failure');globalThis.__fitquestSecure.set(k,v)}
      export async function deleteItemAsync(k){globalThis.__fitquestSecure.delete(k)}`,
        shortCircuit: true,
      };
    if (url === 'fitquest-test:safe')
      return {
        format: 'module',
        source:
          "export const SafeAreaProvider='SafeAreaProvider', SafeAreaView='SafeAreaView'; export const useSafeAreaInsets=()=>({top:62,bottom:34,left:0,right:0});",
        shortCircuit: true,
      };
    if (url === 'fitquest-test:auth')
      return {
        format: 'module',
        source: 'export const supabase=globalThis.__fitquestTestClient;',
        shortCircuit: true,
      };
    if (url.endsWith('.tsx') || (url.includes('/backend/src/') && url.endsWith('.ts')))
      return {
        format: 'module',
        source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
          fileName: fileURLToPath(url),
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const { ProfileIntakeForm } = await import('../src/features/account/ProfileIntakeForm.tsx');
const { BirthdayPicker } = await import('../src/features/account/BirthdayPicker.tsx');
const { AccountPanel } = await import('../src/features/account/AccountPanel.tsx');
const { default: App } = await import('../App.tsx');
const { OnboardingScreen } = await import('../src/features/onboarding/OnboardingScreen.tsx');
const { TrainingScreen } = await import('../src/features/training/TrainingScreen.tsx');
const { parsePlainOutline } = await import('../../backend/src/features/planning/plainOutline.ts');
const { privateDrafts } = await import('../src/features/onboarding/onboardingDraftStorage.ts');
const payload = {
  firstName: 'Alex',
  lastName: 'Example',
  height: { value: 68, unit: 'in' },
  age: 29,
  weight: { value: 155.5, unit: 'lb' },
  gender: 'Prefer not to say',
  ageCapturedAt: '2026-10-02T12:00:00Z',
  updatedAt: '2026-10-02T12:00:00Z',
};
const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
};
function input(screen, label) {
  return (
    screen.root
      .findAllByProps({ accessibilityLabel: label })
      .filter((n) => typeof n.type === 'string')
      .at(-1) ?? screen.root.findByProps({ accessibilityLabel: label })
  );
}
function text(screen) {
  return JSON.stringify(screen.toJSON());
}
const press = (screen, label) => input(screen, label).props.onPress();
async function exerciseInfoText(screen, name) {
  await act(async () => press(screen, `Information for ${name}`));
  const content = renderedTrainingText(screen);
  await act(async () => press(screen, `Close information for ${name}`));
  return content;
}
async function chooseBirthday(screen, date) {
  const [year, month, day] = date.split('-').map(Number);
  const monthName = new Date(Date.UTC(year, month - 1, day)).toLocaleString('en-US', {
    month: 'long',
    timeZone: 'UTC',
  });
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, `Year ${year}`));
  await act(async () => press(screen, `Month ${monthName}`));
  await act(async () => press(screen, `Day ${day}`));
  await act(async () => press(screen, 'Done'));
}
async function signOutThroughAccount(screen) {
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Sign out'));
  assert.ok(input(screen, 'Stay signed in'));
  await act(async () => {
    press(screen, 'Confirm sign out');
    await flush();
  });
}
function resetAuth(next = null) {
  session = next;
  loginError = logoutError = null;
  signupCalls = 0;
  restore = async () => ({ data: { session }, error: null });
  verify = async () => ({ data: { user: session?.user ?? null }, error: null });
}
async function mount(Component = AccountPanel) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Component));
    await flush();
  });
  return screen;
}
async function credentials(screen) {
  await act(async () => {
    input(screen, 'Email').props.onChangeText('bob@example.test');
    input(screen, 'Password').props.onChangeText('synthetic-password');
  });
}

test('profile loading hides the form; failed save keeps fields and confirmed save opens onboarding', async () => {
  let deliver;
  globalThis.fetch = async () =>
    new Promise((resolve) => {
      deliver = resolve;
    });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(ProfileIntakeForm, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
      }),
    );
    await flush();
  });
  assert.ok(text(screen).includes('Loading your saved progress'));
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    deliver({ status: 200, json: async () => ({ profile: null }) });
    await flush();
  });
  await act(async () => {
    input(screen, 'First name').props.onChangeText(' Renée ');
  });
  for (const [label, value] of [
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155.5'],
  ]) {
    await act(async () => {
      input(screen, label).props.onChangeText(value);
    });
  }
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  globalThis.fetch = async () => ({ status: 503, json: async () => ({}) });
  await act(async () => {
    input(screen, 'Submit profile').props.onPress();
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, ' Renée ');
  assert.equal(text(screen).includes('Hi '), false);
  let finishSave;
  globalThis.fetch = async (_url, options) => {
    if (options.method === 'GET')
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    assert.equal(JSON.parse(options.body).firstName, 'Renée');
    assert.equal(JSON.parse(options.body).birthday, '1997-01-01');
    return new Promise((resolve) => {
      finishSave = resolve;
    });
  };
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(text(screen).includes('Hi '), false);
  await act(async () => {
    finishSave({ status: 200, json: async () => ({ message: 'User Data Saved' }) });
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => screen.unmount());
});

test('actual account screen clears profile on logout and rejects old response after Bob signs in', async () => {
  resetAuth(alice);
  const requests = [];
  globalThis.fetch = async (_url, options) =>
    new Promise((resolve) => requests.push({ resolve, token: options.headers.Authorization }));
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(AccountPanel));
    await flush();
  });
  assert.equal(requests[0].token, 'Bearer alice-token');
  assert.ok(text(screen).includes('Loading your saved progress'));
  await signOutThroughAccount(screen);
  assert.equal(text(screen).includes('Private Alice Draft'), false);
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    input(screen, 'Email').props.onChangeText('bob@example.test');
    input(screen, 'Password').props.onChangeText('synthetic-password');
  });
  const signIn = screen.root
    .findAllByType('Pressable')
    .find((x) => x.findByType('Text').children.join('') === 'Sign in');
  await act(async () => {
    signIn.props.onPress();
    await flush();
  });
  assert.equal(requests[1].token, 'Bearer bob-token');
  await act(async () => {
    requests[1].resolve({ status: 200, json: async () => ({ profile: null }) });
    requests[0].resolve({ status: 200, json: async () => ({ profile: payload }) });
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(text(screen).includes('Alex'), false);
  await act(async () => screen.unmount());
});

test('app opens at sign in, offers a signup switch, with a single padded page shell and no developer connection label', async () => {
  resetAuth();
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ service: 'fitquest-api', status: 'ok' }),
  });
  const screen = await mount(App);
  assert.ok(input(screen, 'Sign in'));
  assert.ok(input(screen, 'Switch to create account'));
  assert.equal(text(screen).includes('First name'), false);
  const words = screen.root
    .findAllByType('Text')
    .map((x) => x.children.join(''))
    .join('|');
  assert.equal(words.includes('Backend:'), false);
  assert.equal(screen.root.findAllByType('ScrollView').length, 1);
  assert.equal(screen.root.findAllByType('KeyboardAvoidingView').length, 1);
  assert.equal(words.includes('Welcome to FitQuest.'), false);
  await act(async () => {
    press(screen, 'Switch to create account');
  });
  assert.ok(input(screen, 'Create account'));
  assert.ok(input(screen, 'Switch to sign in'));
  assert.equal(input(screen, 'Password').props.textContentType, 'newPassword');
  await act(async () => screen.unmount());
});

test('signup waits for confirmation; an authenticated confirmation link opens the empty profile form', async () => {
  resetAuth();
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;
    return { status: 200, json: async () => ({ profile: null }) };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Switch to create account');
  });
  await credentials(screen);
  await act(async () => {
    press(screen, 'Create account');
    await flush();
  });
  assert.equal(signupCalls, 1);
  assert.equal(reads, 0);
  assert.equal(text(screen).includes('First name'), false);
  assert.ok(text(screen).includes('Check your inbox'));
  assert.equal(screen.root.findAllByType('TextInput').length, 0);
  await act(async () => {
    globalThis.__fitquestLinkListener({
      url: 'fitquest-dev://auth#access_token=alice-token&refresh_token=synthetic-refresh',
    });
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(reads, 1);
  await act(async () => screen.unmount());
});

test('incorrect credentials and unconfirmed email keep the profile hidden with clear feedback', async () => {
  for (const [code, feedback] of [
    ['invalid_credentials', 'Check your email and password'],
    ['email_not_confirmed', 'Confirm your email'],
  ]) {
    resetAuth();
    loginError = { code };
    let reads = 0;
    globalThis.fetch = async () => {
      reads++;
      throw Error('Unexpected profile read');
    };
    const screen = await mount();
    await credentials(screen);
    await act(async () => {
      press(screen, 'Sign in');
      await flush();
    });
    assert.ok(text(screen).includes(feedback));
    assert.equal(text(screen).includes('First name'), false);
    assert.equal(reads, 0);
    await act(async () => screen.unmount());
  }
});

test('reopen verifies the stored session before displaying and restoring only its saved profile', async () => {
  resetAuth(alice);
  let finishVerification;
  let reads = 0;
  verify = async () =>
    new Promise((resolve) => {
      finishVerification = resolve;
    });
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    reads++;
    return { status: 200, json: async () => ({ profile: payload }) };
  };
  const screen = await mount();
  assert.ok(text(screen).includes('Restoring your session'));
  assert.equal(reads, 0);
  assert.equal(text(screen).includes('First name'), false);
  await act(async () => {
    finishVerification({ data: { user: alice.user }, error: null });
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(text(screen).includes('First name'), false);
  assert.equal(reads, 1);
  assert.equal(text(screen).includes('Switch to create account'), false);
  await act(async () => screen.unmount());
});

test('a rejected, mismatched or unconfirmed restored session never displays private inputs', async () => {
  for (const result of [
    { data: { user: null }, error: { code: 'invalid_token' } },
    { data: { user: bob.user }, error: null },
    { data: { user: { ...alice.user, email_confirmed_at: null } }, error: null },
  ]) {
    resetAuth(alice);
    verify = async () => result;
    let reads = 0;
    globalThis.fetch = async () => {
      reads++;
      throw Error('Unexpected profile read');
    };
    const screen = await mount();
    assert.ok(input(screen, 'Sign in'));
    assert.equal(text(screen).includes('First name'), false);
    assert.equal(reads, 0);
    await act(async () => screen.unmount());
  }
});

test('late initial session restoration cannot replace a newer signed-in account', async () => {
  resetAuth();
  let finishRestore;
  let restoreCalls = 0;
  restore = async () =>
    ++restoreCalls === 1
      ? new Promise((resolve) => {
          finishRestore = resolve;
        })
      : { data: { session }, error: null };
  const tokens = [];
  globalThis.fetch = async (_url, options) => {
    tokens.push(options.headers.Authorization);
    return { status: 200, json: async () => ({ profile: null }) };
  };
  const screen = await mount();
  await act(async () => {
    session = bob;
    authListener('SIGNED_IN', bob);
    await flush();
  });
  await act(async () => {
    finishRestore({ data: { session: alice }, error: null });
    await flush();
  });
  assert.deepEqual(tokens, ['Bearer bob-token']);
  assert.equal(text(screen).includes('alice@example.test'), false);
  await act(async () => screen.unmount());
});

test('session refresh keeps onboarding; signing out clears it before another account opens its form', async () => {
  resetAuth(alice);
  let reads = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    reads++;
    return { status: 200, json: async () => ({ profile: payload }) };
  };
  const screen = await mount();
  await act(async () => {
    session = { ...alice, access_token: 'refreshed-token' };
    authListener('TOKEN_REFRESHED', session);
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  assert.equal(reads, 1);
  await signOutThroughAccount(screen);
  assert.equal(text(screen).includes('Hi Alex'), false);
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ profile: null }) });
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, '');
  assert.equal(text(screen).includes('Hi Alex'), false);
  await act(async () => screen.unmount());
});

test('backend session rejection clears the form and returns to sign in', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 401, json: async () => ({}) });
  const screen = await mount();
  assert.ok(input(screen, 'Sign in'));
  assert.equal(text(screen).includes('First name'), false);
  assert.ok(text(screen).includes('Your session ended'));
  assert.equal(session, null);
  await act(async () => screen.unmount());
});

test('failed profile read cannot open the greeting or empty form; retry opens onboarding', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 503, json: async () => ({}) });
  const screen = await mount();
  assert.equal(text(screen).includes('Hi '), false);
  assert.equal(text(screen).includes('First name'), false);
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  await act(async () => {
    press(screen, 'Retry profile loading');
    await flush();
  });
  assert.equal(
    screen.root.findByProps({ accessibilityRole: 'header' }).children.join(''),
    'Before we begin',
  );
  await act(async () => screen.unmount());
});

test('failed sign out cannot revive private state from later auth notifications', async () => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ profile: payload }) });
  const screen = await mount();
  logoutError = { code: 'network' };
  await signOutThroughAccount(screen);
  await act(async () => {
    authListener('SIGNED_IN', alice);
    await flush();
  });
  assert.equal(text(screen).includes('First name'), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length, 0);
  const retry = screen.root
    .findAllByType('Pressable')
    .find((x) => x.findByType('Text').children.join('') === 'Retry sign out');
  logoutError = null;
  await act(async () => {
    retry.props.onPress();
    await flush();
  });
  assert.equal(input(screen, 'Sign in').props.disabled, false);
  assert.equal(session, null);
  await act(async () => screen.unmount());
});

const onboardingFixture = () => ({
  id: 'aaaaaaaa-1111-4111-8111-111111111111',
  revision: 0,
  state: 'collecting',
  confirmedRevision: null,
  context: {
    items: [
      {
        id: 'i1',
        topic: 'Goal',
        value: 'Coordination',
        origin: 'user_report',
        review: 'unreviewed',
        source: 'm1',
        quote: 'Coordination',
        supersedes: null,
        recordedAt: '2026-10-02T12:00:00Z',
      },
    ],
    skipped: [],
    readiness: 'needs_clarification',
    limitations: ['Current activity unknown'],
  },
  turns: [],
  profileChanged: false,
  generationEnabled: false,
  opening: 'What would you like to improve?',
  disclosure: 'Provisional retention details.',
  disclosureVersion: 'onboarding-planning-v2',
});
async function mountOnboarding(props = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(OnboardingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        ...props,
      }),
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  return screen;
}
test('disclosure precedes a minimal conversation; structured context is never silently confirmed', async () => {
  resetAuth(alice);
  let saved = { ...onboardingFixture(), generationEnabled: true };
  let commands = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) commands.push(JSON.parse(options.body));
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  assert.ok(text(screen).includes('adults 18+'));
  assert.ok(text(screen).includes('OpenAI'));
  assert.ok(text(screen).includes('Provider retention'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length, 0);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.ok(text(screen).includes(saved.opening));
  for (const extra of [
    'Review understanding',
    'Your understanding',
    'Current activity unknown',
    'Athlete report',
    'Provisional retention',
    'Refresh conversation',
    'Skip this topic',
    'Delete conversation',
    'Draft saved',
    'Confirm this understanding',
  ])
    assert.equal(text(screen).includes(extra), false, extra);
  assert.deepEqual(
    screen.root
      .findAllByType('Pressable')
      .map((x) => x.props.accessibilityLabel)
      .filter((x) => x !== 'Sign out'),
    ['Back to onboarding', 'Account', 'Conversation options', 'Send'],
  );
  assert.equal(commands.length, 0);
  assert.equal(saved.state, 'collecting');
  await act(async () => screen.unmount());
});
test('lost response retains an encrypted operation; reopen replays the same ID rather than sending a new message', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = onboardingFixture();
  let sent = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const command = JSON.parse(options.body);
      sent.push(command);
      throw Error('synthetic lost response');
    }
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('My schedule varies');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    press(screen, 'Send');
    await flush();
  });
  assert.equal(sent.length, 1);
  assert.ok(text(screen).includes('Try again'));
  assert.equal((await privateDrafts.read('alice')).pending.operationId, sent[0].operationId);
  assert.equal(await privateDrafts.read('bob'), null);
  await act(async () => screen.unmount());
  screen = await mountOnboarding();
  assert.equal(input(screen, 'Onboarding message').props.value, 'My schedule varies');
  assert.equal(text(screen).includes('Recovered your secure device draft'), false);
  globalThis.fetch = async (_url, options) => {
    const command = JSON.parse(options.body);
    sent.push(command);
    return {
      status: 200,
      json: async () => ({
        ...saved,
        revision: 1,
        turns: [
          {
            id: 'turn',
            sequence: 1,
            message: command.text,
            reply: null,
            questionTopic: null,
            state: 'failed',
            error: 'ai_disabled',
          },
        ],
      }),
    };
  };
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(sent[1].operationId, sent[0].operationId);
  assert.equal(sent.length, 2);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.ok(text(screen).includes('AI replies are unavailable'));
  await act(async () => screen.unmount());
});
test('corrections are ordinary messages; secure write failure prevents dispatch', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = { ...onboardingFixture(), generationEnabled: true };
  const commands = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      saved = {
        ...saved,
        revision: saved.revision + 1,
        turns: [
          {
            id: 't',
            sequence: 1,
            message: c.text,
            reply: 'What matters most?',
            questionTopic: 'Goals',
            state: 'completed',
            error: null,
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText(
      'Actually, balance and coordination matter equally.',
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands[0].kind, 'message');
  assert.equal(commands[0].text, 'Actually, balance and coordination matter equally.');
  assert.ok(text(screen).includes('What matters most?'));
  assert.equal(text(screen).includes('Draft saved'), false);
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Private unsent draft');
    await flush();
  });
  globalThis.__fitquestSecureFailure = true;
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.ok(text(screen).includes('Could not save your answer on this device'));
  assert.ok(input(screen, 'Try again'));
  globalThis.__fitquestSecureFailure = false;
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(commands.length, 2);
  assert.equal(commands[1].text, 'Private unsent draft');
  await act(async () => screen.unmount());
});
test('persisted replies and an unsent draft reopen quietly; navigation stays in the secondary menu', async () => {
  globalThis.__fitquestSecure.clear();
  let closed = 0;
  const saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'I enjoy tennis',
        reply: 'What would you like to improve in tennis?',
        questionTopic: 'Goals',
        state: 'completed',
        error: null,
      },
    ],
  };
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(options);
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('My serve');
    await flush();
  });
  await act(async () => screen.unmount());
  screen = await mountOnboarding({
    onClose() {
      closed++;
    },
  });
  assert.ok(text(screen).includes(saved.turns[0].reply));
  assert.equal(input(screen, 'Onboarding message').props.value, 'My serve');
  assert.equal(text(screen).includes('Draft saved'), false);
  assert.equal(text(screen).includes('Try again'), false);
  assert.ok(requests.every((r) => !JSON.parse(r.body).kind));
  await act(async () => {
    press(screen, 'Conversation options');
  });
  assert.ok(input(screen, 'Delete conversation'));
  await act(async () => {
    press(screen, 'Back to onboarding');
  });
  assert.equal(closed, 1);
  await act(async () => screen.unmount());
});
test('failed and pending replies have only the needed recovery action and never retry automatically', async () => {
  globalThis.__fitquestSecure.clear();
  let commands = [];
  let saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'Tennis',
        reply: null,
        questionTopic: null,
        state: 'pending',
        error: null,
      },
    ],
  };
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      saved = {
        ...saved,
        turns: [{ ...saved.turns[0], state: 'failed', error: 'provider_error' }],
      };
    if (url.endsWith('/commands')) {
      commands.push(JSON.parse(options.body));
      saved = {
        ...saved,
        turns: [
          {
            ...saved.turns[0],
            state: 'completed',
            error: null,
            reply: 'What would you like to improve?',
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  assert.ok(text(screen).includes('Thinking'));
  assert.ok(input(screen, 'Check for reply'));
  assert.equal(input(screen, 'Onboarding message').props.editable, false);
  assert.equal(commands.length, 0);
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(commands.length, 0);
  assert.ok(input(screen, 'Retry reply'));
  assert.ok(text(screen).includes('Your answer is saved'));
  await act(async () => {
    press(screen, 'Retry reply');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].kind, 'retry');
  assert.equal(commands[0].turnId, 't');
  assert.equal(text(screen).includes('Retry reply'), false);
  assert.equal(text(screen).includes('Check for reply'), false);
  assert.equal(input(screen, 'Onboarding message').props.editable, true);
  await act(async () => screen.unmount());
});
test('sign out clears onboarding UI and encrypted draft; late response cannot populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  let complete;
  let saved = onboardingFixture();
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile'))
      return {
        status: 200,
        json: async () => ({
          profile: options.headers.Authorization === 'Bearer alice-token' ? payload : null,
        }),
      };
    if (url.endsWith('/commands'))
      return new Promise((resolve) => {
        complete = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Private Alice goal');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(await privateDrafts.read('alice'));
  await signOutThroughAccount(screen);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.equal(text(screen).includes('Private Alice'), false);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    complete({
      status: 200,
      json: async () => ({
        ...saved,
        turns: [
          {
            id: 't',
            sequence: 1,
            message: 'Private Alice goal',
            reply: 'Private reply',
            questionTopic: null,
            state: 'completed',
            error: null,
          },
        ],
      }),
    });
    await flush();
  });
  assert.equal(text(screen).includes('Private Alice'), false);
  assert.equal(text(screen).includes('Private reply'), false);
  assert.equal(input(screen, 'First name').props.value, '');
  await act(async () => screen.unmount());
});
test('onboarding session rejection returns to sign in; explicit deletion removes local draft and leaves profile flow', async () => {
  resetAuth(alice);
  globalThis.fetch = async (url) =>
    url.endsWith('/profile')
      ? { status: 200, json: async () => ({ profile: payload }) }
      : url.endsWith('/training')
        ? { status: 200, json: async () => ({ summary: null, plans: [] }) }
        : { status: 401, json: async () => ({}) };
  let screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.ok(input(screen, 'Sign in'));
  await act(async () => screen.unmount());
  globalThis.__fitquestSecure.clear();
  let closed = 0;
  let saved = onboardingFixture();
  let late;
  globalThis.fetch = async (url, options) =>
    url.endsWith('/commands')
      ? new Promise((resolve) => {
          late = resolve;
        })
      : { status: options.method === 'DELETE' ? 204 : 200, json: async () => saved };
  screen = await mountOnboarding({
    onClose() {
      closed++;
    },
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Unsent goal');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  await act(async () => {
    press(screen, 'Conversation options');
  });
  await act(async () => {
    press(screen, 'Delete conversation');
  });
  assert.ok(text(screen).includes('Your profile and account remain'));
  await act(async () => {
    press(screen, 'Delete conversation permanently');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => {
    late({ status: 200, json: async () => saved });
    await flush();
  });
  assert.equal(text(screen).includes('Unsent goal'), false);
  await act(async () => screen.unmount());
});

test('explicit context rejection preserves editable draft and permits a shorter conversational answer', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = onboardingFixture();
  let reject = true;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const command = JSON.parse(options.body);
      sent.push(command);
      if (reject) return { status: 422, json: async () => ({ code: 'context_limit' }) };
      saved = {
        ...saved,
        revision: saved.revision + 1,
        ...(command.kind === 'confirm'
          ? { state: 'confirmed', confirmedRevision: command.reviewedRevision }
          : {}),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText(
      'A detailed answer I may need to shorten',
    );
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(text(screen).includes('This answer was not saved'));
  assert.equal(
    input(screen, 'Onboarding message').props.value,
    'A detailed answer I may need to shorten',
  );
  assert.equal(input(screen, 'Onboarding message').props.editable, true);
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(text(screen).includes('Try again'), false);
  reject = false;
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Keep both goals.');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  assert.equal(sent[1].expectedRevision, 0);
  assert.ok(sent.every((c) => c.kind === 'message'));
  assert.equal(saved.state, 'collecting');
  await act(async () => screen.unmount());
});

test('revision conflict reloads saved replies before resending the preserved answer', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = { ...onboardingFixture(), generationEnabled: true };
  const sent = [];
  let reject = true;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') saved = { ...saved, revision: 2 };
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      if (reject) return { status: 409, json: async () => ({ code: 'revision_conflict' }) };
      saved = { ...saved, revision: 3 };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding();
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Keep tennis first');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(input(screen, 'Send').props.disabled, true);
  assert.ok(input(screen, 'Check for reply'));
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(sent.length, 1);
  assert.equal(input(screen, 'Onboarding message').props.value, 'Keep tennis first');
  reject = false;
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(sent[1].expectedRevision, 2);
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  await act(async () => screen.unmount());
});

const deletionReceipt = (id) => ({
  id,
  deleted: true,
  message:
    'Onboarding finished. This conversation and its understanding have been deleted. Your profile is unchanged.',
});
test('completion waits for the server, clears draft/transcript, returns to greeting and next start is fresh', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  let saved = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 't',
        sequence: 1,
        message: 'Private tennis report',
        reply: 'Recap: tennis first. Reply Looks good to finish.',
        questionTopic: 'Onboarding recap',
        state: 'completed',
        error: null,
      },
    ],
  };
  let complete;
  let commands = 0;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      commands++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  const oldInput = input(screen, 'Onboarding message').props.onChangeText;
  await act(async () => {
    oldInput('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(text(screen).includes('Onboarding finished'), false);
  assert.ok(await privateDrafts.read('alice'));
  await act(async () => {
    complete({ status: 200, json: async () => deletionReceipt(saved.id) });
    await flush();
  });
  assert.ok(text(screen).includes('Before we begin'));
  assert.ok(text(screen).includes('Onboarding finished'));
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => {
    oldInput('late private draft');
    await flush();
  });
  assert.equal(await privateDrafts.read('alice'), null);
  saved = { ...onboardingFixture(), id: 'bbbbbbbb-1111-4111-8111-111111111111' };
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.equal(commands, 1);
  await act(async () => screen.unmount());
});
test('failed device cleanup hides deleted content and retries only local cleanup before closing', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  let closed = 0,
    commands = 0,
    fail = true;
  const drafts = {
    ...privateDrafts,
    clear: async (...args) => {
      if (fail) throw Error('synthetic secure deletion failure');
      return privateDrafts.clear(...args);
    },
  };
  globalThis.fetch = async (url) => {
    if (url.endsWith('/commands')) {
      commands++;
      return { status: 200, json: async () => deletionReceipt(saved.id) };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding({
    drafts,
    onClose() {
      closed++;
    },
  });
  const late = input(screen, 'Onboarding message').props.onChangeText;
  await act(async () => {
    late('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(closed, 0);
  assert.ok(input(screen, 'Finish cleanup'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length, 0);
  await act(async () => {
    late('Do not resurrect deleted draft');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).text, 'Looks good');
  fail = false;
  await act(async () => {
    press(screen, 'Finish cleanup');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(commands, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});
test('failed server deletion retains the pending operation; retry uses the same ID and a lost committed response recovers from not_found', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  const sent = [];
  let closed = '';
  let step = 0;
  globalThis.fetch = async (url, options) => {
    if (!url.endsWith('/commands')) return { status: 200, json: async () => saved };
    sent.push(JSON.parse(options.body));
    step++;
    if (step === 1) return { status: 503, json: async () => ({ code: 'unavailable' }) };
    if (step === 2) throw Error('deletion committed, response lost');
    return { status: 404, json: async () => ({ code: 'not_found' }) };
  };
  const screen = await mountOnboarding({
    onClose(message) {
      closed = message;
    },
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(closed, '');
  assert.ok(input(screen, 'Try again'));
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(closed, '');
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(closed, 'This conversation is no longer stored.');
  assert.equal(await privateDrafts.read('alice'), null);
  assert.ok(sent.every((x) => x.operationId === sent[0].operationId && x.kind === 'message'));
  await act(async () => screen.unmount());
});
test('reopen after completion cleanup discards an old pending draft and does not replay it against a fresh conversation', async () => {
  globalThis.__fitquestSecure.clear();
  const old = onboardingFixture();
  const next = { ...old, id: 'bbbbbbbb-1111-4111-8111-111111111111' };
  await privateDrafts.write('alice', {
    conversationId: old.id,
    text: 'Looks good',
    pending: { operationId: 'old', expectedRevision: 4, kind: 'message', text: 'Looks good' },
    savedAt: Date.now(),
  });
  let commands = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/commands')) commands++;
    return { status: 200, json: async () => next };
  };
  const screen = await mountOnboarding();
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  assert.equal(text(screen).includes('Try again'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.equal(commands, 0);
  await act(async () => screen.unmount());
});
test('a completion receipt arriving after account switch cannot close or populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = onboardingFixture();
  let complete;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands'))
      return new Promise((resolve) => {
        complete = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Looks good');
    await flush();
  });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  await signOutThroughAccount(screen);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    complete({ status: 200, json: async () => deletionReceipt(saved.id) });
    await flush();
  });
  assert.equal(text(screen).includes('Onboarding finished'), false);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

const grantedPlanningConsent = () => ({
  version: 'openai-workout-nutrition-v1',
  scope: 'weekly-workout-nutrition-profile',
  granted: true,
  revision: 1,
  updatedAt: '2026-10-04T12:00:00Z',
});
const trainingState = () => ({
  consent: grantedPlanningConsent(),
  summary: {
    revision: 1,
    timeZone: 'America/New_York',
    document: ['goals', 'availability', 'equipment', 'experience', 'limitations'].map(
      (category) => ({
        category,
        text: `Synthetic ${category}`,
        origin: category === 'limitations' ? 'unknown' : 'user_report',
      }),
    ),
  },
  plans: [
    {
      id: 'cccccccc-1111-4111-8111-111111111111',
      summaryRevision: 1,
      timeZone: 'America/New_York',
      dates: Array.from({ length: 7 }, (_, i) => `2026-10-${String(4 + i).padStart(2, '0')}`),
      catalogVersion: 'fitquest-2026-10-03-v1',
      outline: null,
      days: [],
      jobs: [],
    },
  ],
});
function trainingServer(initial = trainingState()) {
  let saved = initial;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({
      url,
      method: options.method,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (url.endsWith('/training/summary')) {
      const b = JSON.parse(options.body);
      saved = {
        ...saved,
        summary: {
          revision: saved.summary.revision + 1,
          timeZone: b.timeZone,
          document: b.document,
        },
      };
    }
    if (url.endsWith('/training/generate')) {
      const b = JSON.parse(options.body);
      const p = saved.plans[0];
      if (b.target === 'week') {
        p.outline ??= { days: p.dates.map((date) => ({ date, sessions: [] })), coverage: [] };
        p.jobs = [{ target: 'week', status: 'completed', error: null, attemptId: 'week-attempt' }];
        for (const date of p.dates)
          if (!p.days.some((d) => d.date === date))
            p.days.push({
              date,
              detail: {
                date,
                coverage: [],
                sessions: [],
                activities: {},
                catalogVersion: p.catalogVersion,
              },
            });
      } else
        p.days.push({
          date: b.target,
          detail: {
            date: b.target,
            coverage: [],
            sessions: [],
            activities: {},
            catalogVersion: p.catalogVersion,
          },
        });
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  return {
    requests,
    get saved() {
      return saved;
    },
  };
}
async function mountTraining(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(TrainingScreen, {
        initialTab: 'week',
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        ...extra,
      }),
    );
    await flush();
  });
  return screen;
}

async function choosePlan(screen, twice = false) {
  await act(async () => {
    press(screen, 'Use this plan');
    if (twice) press(screen, 'Use this plan');
    await flush();
  });
  if (screen.root.findAllByProps({ accessibilityLabel: 'Week' }).length)
    await act(async () => press(screen, 'Week'));
}
const hasTrainingAccess = (screen) =>
  screen.root
    .findAllByType('Pressable')
    .some((n) => n.props.accessibilityRole === 'tab' && n.props.accessibilityLabel === 'Nutrition');
function renderedTrainingText(screen) {
  const visit = (node) =>
    typeof node === 'string'
      ? node
      : Array.isArray(node)
        ? node.map(visit).join('')
        : node
          ? (node.children ?? []).map(visit).join('') + (node.type === 'Text' ? '\n' : '')
          : '';
  return visit(screen.toJSON());
}
function overviewUiState() {
  const s = reviewUiState(),
    p = s.plans[0];
  p.outlineFirst = true;
  p.confirmedOutlineRevision = null;
  p.outline.days[0].sessions[0] = {
    focus: 'Easy walking',
    activityIds: [],
    timing: 'morning',
    estimatedMinutes: 12,
  };
  p.days = [];
  p.jobs = [{ target: 'outline', status: 'completed', error: null, attemptId: 'outline-attempt' }];
  return s;
}
test('outline-first renders no exercises until explicit confirmation; two generation calls and free completed reopen', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0],
    ready = structuredClone(p.outline),
    requests = [];
  p.outline = null;
  p.planRevision = 0;
  p.jobs = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/generate')) {
      if (body.target === 'outline') {
        p.outline = ready;
        p.planRevision = 1;
        p.jobs = [
          { target: 'outline', status: 'completed', error: null, attemptId: 'outline-attempt' },
        ];
      } else {
        assert.equal(body.target, 'week');
        assert.equal(body.confirmOutline, true);
        assert.equal(body.planRevision, 1);
        p.days = reviewUiState().plans[0].days;
        p.reviewState = 'accepted';
        p.confirmedOutlineRevision = 1;
        p.jobs.push({
          target: 'details:1',
          status: 'completed',
          error: null,
          attemptId: 'detail-attempt',
        });
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert.match(renderedTrainingText(screen), /Your training/);
  assert.match(renderedTrainingText(screen), /Easy walking[\s\S]*Morning[\s\S]*About 12 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —|Complete weekly plan/);
  const rendered = { overview: screen.toJSON(), overviewText: renderedTrainingText(screen) };
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 2);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Use this plan/);
  rendered.details = screen.toJSON();
  rendered.detailsText = renderedTrainingText(screen);
  if (process.env.FITQUEST_RENDER_CAPTURE)
    writeFileSync(process.env.FITQUEST_RENDER_CAPTURE, JSON.stringify(rendered, null, 2));
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 2);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  await act(async () => screen.unmount());
});
test('outline feedback is reviewed before confirmation and cannot silently create workout details', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0],
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/review')) {
      p.planRevision = 2;
      p.outline.days[0].sessions[0].estimatedMinutes = 10;
      p.reviewNote = 'The first session is shorter.';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Make the first day shorter.'),
  );
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /About 10 min/);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  assert.equal(p.days.length, 0);
  await act(async () => screen.unmount());
});
test('failed or pending workout creation resumes the outline, with explicit retry and no automatic dispatch', async () => {
  for (const status of ['failed', 'pending']) {
    const saved = overviewUiState(),
      p = saved.plans[0];
    p.confirmedOutlineRevision = 1;
    p.jobs.push({
      target: 'details:1',
      status,
      error: status === 'failed' ? 'outline_conflict' : null,
      attemptId: 'detail-failed',
    });
    p.reviewNote = 'The catalog cannot support this equipment requirement.';
    const server = trainingServer(saved),
      screen = await mountTraining({ generateOnOpen: true });
    assert.equal(server.requests.length, 1);
    assert.match(renderedTrainingText(screen), /About 12 min/);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —/);
    if (status === 'failed') {
      assert.match(renderedTrainingText(screen), /equipment requirement/);
      await act(async () => {
        press(screen, 'Retry creating workouts');
        await flush();
      });
      if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
      const sent = server.requests.find((r) => r.url.endsWith('/generate'));
      assert.equal(sent.body.retryAttempt, 'detail-failed');
      assert.equal(sent.body.confirmOutline, true);
    } else
      assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
    await act(async () => screen.unmount());
  }
});
function reviewUiState() {
  const s = trainingState(),
    p = s.plans[0];
  p.reviewState = 'draft';
  p.planRevision = 1;
  p.reviewNote = null;
  p.reviewQuestion = null;
  p.outline = {
    days: p.dates.map((date, i) => ({
      date,
      sessions: i === 0 ? [{ focus: 'Easy walking', activityIds: ['FQ-ACT-00148'] }] : [],
    })),
    coverage: [],
  };
  p.days = p.dates.map((date, i) => ({
    date,
    detail: {
      date,
      coverage: [],
      catalogVersion: p.catalogVersion,
      activities:
        i === 0
          ? {
              'FQ-ACT-00148': {
                name: 'Outdoor walking',
                instructions: 'Synthetic hidden instructions',
              },
            }
          : {},
      sessions:
        i === 0
          ? [
              {
                timing: 'morning',
                estimatedMinutes: 12,
                intervals: [],
                activities: [
                  {
                    id: 'FQ-ACT-00148',
                    phase: 'main',
                    sets: 1,
                    measure: 'seconds',
                    amount: 600,
                    effort: 'easy',
                    restSeconds: 0,
                    load: 'none',
                    loadKg: null,
                    side: 'both',
                  },
                ],
              },
            ]
          : [],
    },
  }));
  p.jobs = [{ target: 'week', status: 'completed', error: null, attemptId: 'initial-week' }];
  return s;
}
test('draft overview renders actual saved dates, timing, focus and approximate minutes with one feedback box; acceptance reveals minimal details', async () => {
  const saved = reviewUiState(),
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body, method: options.method });
    if (url.endsWith('/accept')) saved.plans[0].reviewState = 'accepted';
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  let visible = text(screen);
  assert.match(visible, /Your training/);
  assert.match(visible, /Morning/);
  assert.match(visible, /Easy walking/);
  assert.match(visible, /About /);
  assert.match(visible, /12/);
  assert.doesNotMatch(visible, /Outdoor walking —|Synthetic hidden instructions/);
  for (const date of saved.plans[0].dates) assert.ok(visible.includes(date));
  assert.equal(screen.root.findAllByType('TextInput').length, 1);
  assert.equal(typeof input(screen, 'Plan feedback').props.onFocus, 'function');
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await choosePlan(screen);
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Outdoor walking — 10 min \(easy\)/);
  assert.doesNotMatch(text(screen), /hidden instructions/);
  assert.deepEqual(requests.find((r) => r.url.endsWith('/accept')).body, {
    planId: saved.plans[0].id,
    summaryRevision: 1,
    planRevision: 1,
  });
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.equal(
    requests.filter((r) => r.url.endsWith('/review') || r.url.endsWith('/generate')).length,
    0,
  );
  assert.equal(requests.filter((r) => r.method === 'POST').length, 1);
  await act(async () => screen.unmount());
});
test('yes-but feedback cannot accept a plan and updated overview uses the returned saved session changes', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0],
    requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/review')) {
      p.days[0].detail.sessions[0].activities[0].amount = 300;
      p.days[0].detail.sessions[0].estimatedMinutes = 7;
      p.days[0].detail.sessions.push({
        ...structuredClone(p.days[0].detail.sessions[0]),
        timing: 'evening',
        estimatedMinutes: 8,
      });
      p.outline.days[0].sessions.push({ focus: 'Easy walking', activityIds: ['FQ-ACT-00148'] });
      p.planRevision = 2;
      p.reviewNote = 'The first day now has two shorter walking sessions.';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText(
      'Yes, but split the first day into shorter sessions.',
    ),
  );
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(requests.filter((r) => r.url.endsWith('/accept')).length, 0);
  assert.equal(
    requests.find((r) => r.url.endsWith('/review')).body.feedback,
    'Yes, but split the first day into shorter sessions.',
  );
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  assert.match(text(screen), /Evening/);
  assert.match(text(screen), /two shorter walking/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => screen.unmount());
});
test('failed and pending review resume from the server, preserve the old draft and require explicit retry', async () => {
  for (const status of ['failed', 'pending']) {
    const saved = reviewUiState(),
      p = saved.plans[0],
      feedback = 'Keep the first day; adjust the second.';
    p.jobs.push({
      target: 'review:1',
      status,
      error: status === 'failed' ? 'provider_error' : null,
      attemptId: 'review-attempt',
      feedback,
    });
    const server = trainingServer(saved),
      screen = await mountTraining();
    assert.equal(server.requests.length, 1);
    assert.equal(input(screen, 'Plan feedback').props.value, feedback);
    assert.match(text(screen), /Your training/);
    assert.equal(input(screen, 'Use this plan').props.disabled, true);
    if (status === 'failed') {
      await act(async () => {
        press(screen, 'Retry changes');
        await flush();
      });
      const request = server.requests.find((r) => r.url.endsWith('/review'));
      assert.equal(request.body.retryAttempt, 'review-attempt');
      assert.equal(request.body.planRevision, 1);
    } else {
      assert.equal(input(screen, 'Plan feedback').props.editable, false);
      assert.equal(input(screen, 'Update this week').props.disabled, true);
      assert.match(text(screen), /Generation in progress/);
    }
    assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
    await act(async () => screen.unmount());
  }
});
test('conflict question appears once beside feedback without discarding saved overview or enabling stale acceptance', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0];
  p.planRevision = 2;
  p.reviewQuestion = 'Should the first day stay unchanged or may it change?';
  p.reviewNote = 'Your earlier draft is unchanged.';
  trainingServer(saved);
  const screen = await mountTraining();
  assert.equal(text(screen).split(p.reviewQuestion).length - 1, 1);
  assert.match(text(screen), /Easy walking/);
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  await act(async () => screen.unmount());
});
test('review reply cannot cross an account switch, and a session-ended response calls the existing session handler', async () => {
  const saved = reviewUiState();
  let deliver,
    signal,
    ended = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/review')) {
      signal = options.signal;
      return new Promise((resolve) => (deliver = resolve));
    }
    return {
      status: 200,
      json: async () =>
        options.headers.Authorization === 'Bearer bob-token' ? { summary: null, plans: [] } : saved,
    };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Two shorter sessions please.'),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  await act(async () => {
    screen.update(
      React.createElement(TrainingScreen, {
        initialTab: 'week',
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.equal(signal.aborted, true);
  assert.doesNotMatch(text(screen), /Easy walking/);
  await act(async () => {
    deliver({ status: 200, json: async () => saved });
    await flush();
  });
  assert.doesNotMatch(text(screen), /Easy walking|Two shorter/);
  await act(async () => screen.unmount());
  globalThis.fetch = async (url) =>
    url.endsWith('/review')
      ? { status: 401, json: async () => ({}) }
      : { status: 200, json: async () => saved };
  const signedOut = await mountTraining({
    onSessionEnded() {
      ended++;
    },
  });
  await act(async () =>
    input(signedOut, 'Plan feedback').props.onChangeText('Shorter sessions please.'),
  );
  await act(async () => {
    press(signedOut, 'Update this week');
    await flush();
  });
  assert.equal(ended, 1);
  await act(async () => signedOut.unmount());
});
test('old plans remain readable without acceptance claims, forced regeneration or review controls', async () => {
  const saved = reviewUiState();
  saved.plans[0].reviewState = 'legacy';
  saved.plans[0].planRevision = 0;
  const server = trainingServer(saved),
    screen = await mountTraining();
  assert.match(text(screen), /acceptance was not recorded/);
  assert.match(text(screen), /Outdoor walking —/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Use this plan' }).length, 0);
  assert.equal(server.requests.length, 1);
  await act(async () => screen.unmount());
});
test('reload after a lost review response clears only the submitted feedback and does not charge for another revision', async () => {
  const saved = reviewUiState(),
    p = saved.plans[0],
    requests = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method });
    if (url.endsWith('/review') && lost) {
      lost = false;
      p.planRevision = 2;
      p.reviewNote = 'The requested change is saved.';
      throw Error('Synthetic lost response after commit');
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText('Make the walk shorter.'),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, 'Make the walk shorter.');
  await act(async () => {
    press(
      screen,
      screen.root.findAllByProps({ accessibilityLabel: 'Check status' }).length
        ? 'Check status'
        : 'Reload saved training',
    );
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, '');
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  assert.equal(requests.filter((r) => r.method === 'POST').length, 1);
  await act(async () => screen.unmount());
});
test('greeting hides training during the authoritative check, after failure and for an unfinished account', async () => {
  resetAuth(alice);
  let deliver;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    return new Promise((resolve) => {
      deliver = resolve;
    });
  };
  const screen = await mount();
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    deliver({ status: 503, json: async () => ({}) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    press(screen, 'Retry loading saved progress');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => {
    deliver({ status: 200, json: async () => ({ summary: null, plans: [] }) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.ok(requests.every((r) => r.method === 'GET'));
  assert.equal(requests.filter((r) => r.url.endsWith('/training')).length, 2);
  await act(async () => screen.unmount());
});
test('a newly saved profile and an unconfirmed recap do not grant training access', async () => {
  resetAuth(alice);
  let profile = null;
  const chat = onboardingFixture();
  chat.context.readiness = 'ready';
  chat.turns = [
    {
      id: 'recap',
      sequence: 1,
      message: 'Here are my goals and context.',
      reply: 'Your recap. Does that capture what matters?',
      questionTopic: 'Onboarding recap',
      state: 'completed',
      error: null,
    },
  ];
  let reads = 0;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/profile-intake')) {
      profile = payload;
      return { status: 200, json: async () => ({ message: 'User Data Saved' }) };
    }
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile }) };
    if (url.endsWith('/training')) {
      reads++;
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    }
    return { status: 200, json: async () => chat };
  };
  const screen = await mount();
  for (const [label, value] of [
    ['First name', 'Alex'],
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155'],
  ])
    await act(async () => input(screen, label).props.onChangeText(value));
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(reads, 1);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  await act(async () => press(screen, 'Conversation options'));
  await act(async () => {
    press(screen, 'Back to onboarding');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(reads, 2);
  await act(async () => screen.unmount());
});

test('completion status 401 ends the session without exposing training', async () => {
  resetAuth(alice);
  globalThis.fetch = async (url) => ({
    status: url.endsWith('/profile') ? 200 : 401,
    json: async () => ({ profile: payload }),
  });
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), false);
  assert.ok(input(screen, 'Sign in'));
  await act(async () => screen.unmount());
});

test('completion opens planning only after committed summary receipt and local draft cleanup, then requests the entire week once', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const mock = trainingServer();
  const trainingFetch = globalThis.fetch;
  const saved = { ...onboardingFixture(), generationEnabled: true };
  let completed = false;
  globalThis.fetch = async (url, options) => {
    if (url.includes('/training')) {
      if (!completed) return { status: 200, json: async () => ({ summary: null, plans: [] }) };
      assert.equal(await privateDrafts.read('alice'), null);
      return trainingFetch(url, options);
    }
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      completed = true;
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => input(screen, 'Onboarding message').props.onChangeText('Looks good'));
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.ok(text(screen).includes('Your training'));
  assert.equal(text(screen).includes('Private tennis report'), false);
  assert.deepEqual(
    mock.requests.filter((r) => r.url.endsWith('/generate')).map((r) => r.body.target),
    ['week'],
  );
  assert.equal(mock.saved.plans[0].days.length, 7);
  assert.equal(
    screen.root
      .findAllByType('Text')
      .filter((n) => n.children.join('') === 'Rest — no prescribed session.').length,
    7,
  );
  assert.doesNotMatch(text(screen), /Generate 2026|Details not generated|Week incomplete/);
  await act(async () => screen.unmount());
});

test('training reopen only reads saved records, one explicit action completes a partial week and edits preserve it', async () => {
  const initial = trainingState(),
    p = initial.plans[0];
  p.outline = { days: p.dates.map((date) => ({ date, sessions: [] })), coverage: [] };
  const server = trainingServer(initial),
    screen = await mountTraining();
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].method, 'GET');
  assert.match(text(screen), /Your training/);
  assert.doesNotMatch(text(screen), /Generate 2026/);
  await act(async () => {
    press(screen, 'Complete weekly plan');
    await flush();
  });
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 1);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Training summary' }).length, 0);
  assert.equal(server.saved.plans[0].days.length, 7);
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => screen.unmount());
  const reopened = await mountTraining();
  assert.ok(text(reopened).includes('2026-10-05'));
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => reopened.unmount());
});

test('failed training generation has explicit retry and summary remains; an unmounted late response cannot revive private state', async () => {
  const initial = trainingState();
  initial.plans[0].jobs = [
    { target: 'week', status: 'failed', error: 'provider_error', attemptId: 'failed-attempt' },
  ];
  const server = trainingServer(initial),
    screen = await mountTraining();
  assert.equal(server.requests.length, 1);
  assert.ok(text(screen).includes('Synthetic') === false);
  await act(async () => {
    press(screen, 'Retry weekly plan');
    await flush();
  });
  assert.equal(
    server.requests.find((r) => r.url.endsWith('/generate')).body.retryAttempt,
    'failed-attempt',
  );
  await act(async () => screen.unmount());
  let deliver,
    closed = 0;
  globalThis.fetch = async () => new Promise((resolve) => (deliver = resolve));
  const late = await mountTraining({
    onClose() {
      closed++;
    },
  });
  await act(async () => late.unmount());
  await act(async () => {
    deliver({ status: 200, json: async () => initial });
    await flush();
  });
  assert.equal(closed, 0);
});

test('saved training reopen clears a completed conversation draft but preserves a newer unfinished draft', async () => {
  globalThis.__fitquestSecure.clear();
  const initial = trainingState();
  initial.summary.sourceConversation = 'completed-old';
  await privateDrafts.write('alice', {
    conversationId: 'completed-old',
    text: 'old private draft',
    pending: null,
    savedAt: Date.now(),
  });
  trainingServer(initial);
  const screen = await mountTraining();
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
  await privateDrafts.write('alice', {
    conversationId: 'new-unfinished',
    text: 'keep this draft',
    pending: null,
    savedAt: Date.now(),
  });
  trainingServer(initial);
  const again = await mountTraining();
  assert.equal((await privateDrafts.read('alice')).text, 'keep this draft');
  await act(async () => again.unmount());
});

test('legacy exercise rows retain exact quantities and rest without inferring intervals', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  const labels = ['Upper body', 'Lower body', 'Mobility', 'Easy cardio', 'Tennis practice'];
  p.outline = {
    coverage: [],
    days: p.dates.map((date, i) => ({
      date,
      sessions:
        i < 5
          ? [
              {
                focus: labels[i],
                activityIds:
                  i === 0
                    ? ['FQ-ACT-00008', 'FQ-ACT-00148', 'FQ-ACT-00112', 'FQ-ACT-00084']
                    : ['FQ-ACT-00148'],
              },
            ]
          : [],
    })),
  };
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const activities = Object.fromEntries(
    ['FQ-ACT-00008', 'FQ-ACT-00148', 'FQ-ACT-00112', 'FQ-ACT-00084'].map((id) => {
      const a = catalog.activities.find((a) => a['Activity ID'] === id);
      return [
        id,
        {
          name: a['Exercise name'],
          instructions: a['Instructions'],
          loadConvention: a['Load convention'],
          setup: a['Setup to record'],
        },
      ];
    }),
  );
  const prescription = {
    phase: 'main',
    sets: 3,
    measure: 'repetitions',
    amount: 8,
    effort: 'moderate',
    restSeconds: 60,
    load: 'kg',
    loadKg: 9.0718474,
    side: 'each',
  };
  p.days = [
    {
      date: p.dates[0],
      detail: {
        date: p.dates[0],
        catalogVersion: p.catalogVersion,
        coverage: [],
        activities,
        sessions: [
          {
            activities: [
              { ...prescription, id: 'FQ-ACT-00008' },
              {
                ...prescription,
                id: 'FQ-ACT-00148',
                sets: 1,
                measure: 'meters',
                amount: 1609,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00112',
                sets: 2,
                measure: 'seconds',
                amount: 30,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00148',
                sets: 1,
                measure: 'seconds',
                amount: 1200,
                load: 'none',
                loadKg: null,
                side: 'both',
              },
              {
                ...prescription,
                id: 'FQ-ACT-00084',
                sets: 1,
                measure: 'count',
                amount: 12,
                load: 'none',
                loadKg: null,
                side: 'each',
              },
            ],
          },
        ],
      },
    },
  ];
  const mock = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  const rows = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .filter((x) => x.includes(' — ') && !x.startsWith('Rest'));
  assert.deepEqual(rows, [
    `${activities['FQ-ACT-00008'].name} — 3 × 8 per side (moderate); 60 sec rest between sets`,
    `${activities['FQ-ACT-00148'].name} — 1609 m (moderate)`,
    `${activities['FQ-ACT-00112'].name} — 2 × 30 sec (moderate); 60 sec rest between sets`,
    `${activities['FQ-ACT-00148'].name} — 20 min (moderate)`,
    `${activities['FQ-ACT-00084'].name} — 12 counts per side (moderate)`,
  ]);
  for (const entry of Object.values(activities)) {
    assert.equal(visible.includes(entry.instructions), false);
    assert.equal(visible.includes(entry.setup), false);
    assert.equal(visible.includes(entry.loadConvention), false);
  }
  assert.doesNotMatch(rows.join('\n'), /main|warmup|cooldown|effort|Setup|review|reference|20 lb/);
  assert.doesNotMatch(visible, /1609 meters|9\.0718474 kg/);
  for (const [i, weekday] of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].entries()) {
    assert.ok(visible.includes(`${weekday}, ${p.dates[i]}`));
    assert.ok(visible.includes(labels[i]));
  }
  assert.ok(visible.includes('Friday, 2026-10-09'));
  assert.ok(visible.includes('Rest — no planned session.'));
  assert.equal(mock.requests.length, 1);
  await act(async () => screen.unmount());
});

test('oversized unpublished outline shows accurate recovery and retries only on an explicit press', async () => {
  const saved = trainingState();
  saved.plans[0].jobs = [
    {
      target: 'week',
      status: 'failed',
      error: 'planning_context_limit',
      attemptId: 'oversized-attempt',
    },
  ];
  const mock = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /request exceeds the generation limit/);
  assert.doesNotMatch(visible, /Shorten your training summary/);
  assert.equal(mock.requests.length, 1);
  assert.ok(input(screen, 'Retry weekly plan'));
  await act(async () => {
    press(screen, 'Retry weekly plan');
    await flush();
  });
  const requests = mock.requests.filter((r) => r.url.endsWith('/generate'));
  assert.equal(requests[0].body.retryAttempt, 'oversized-attempt');
  assert.deepEqual(
    requests.map((r) => r.body.target),
    ['week'],
  );
  await act(async () => screen.unmount());
});

test('new and legacy clarification blocks render one action, never seven coverage-limited workouts or automatic paid requests', async () => {
  for (const legacy of [false, true]) {
    const saved = trainingState(),
      p = saved.plans[0];
    p.outline = {
      days: p.dates.map((date) => ({ date, sessions: [] })),
      coverage: legacy ? ['limitations_need_clarification'] : [],
      ...(legacy
        ? {}
        : {
            clarification: {
              question: 'Does the shoulder discomfort occur only when serving overhead?',
              reason: 'This determines which movements to avoid.',
            },
          }),
    };
    let selected;
    const server = trainingServer(saved),
      screen = await mountTraining({
        onClarify: (request) => {
          selected = request;
        },
      });
    assert.doesNotMatch(text(screen), /Coverage limited|Rest —|Correct the summary|7 days/);
    assert.ok(input(screen, 'Continue clarification'));
    assert.equal(server.requests.length, 1);
    if (!legacy) assert.match(text(screen), /Does the shoulder/);
    await act(async () => press(screen, 'Continue clarification'));
    assert.deepEqual(selected, { planId: p.id, summaryRevision: 1, target: 'outline' });
    assert.equal(server.requests.length, 1);
    await act(async () => screen.unmount());
  }
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['missing_catalog_coverage'],
  };
  trainingServer(saved);
  const screen = await mountTraining({
    onClarify() {
      throw Error('Catalog gap is not an unanswered question');
    },
  });
  assert.match(text(screen), /catalog does not cover/);
  assert.doesNotMatch(text(screen), /Continue clarification|Coverage limited|Rest —/);
  await act(async () => screen.unmount());
});

test('training clarification opens the existing minimal conversation, restores its draft and finishes with saved-summary cleanup', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const state = trainingState(),
    p = state.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  const conversation = {
    ...onboardingFixture(),
    generationEnabled: true,
    turns: [
      {
        id: 'recovery-turn',
        sequence: 1,
        message: 'Review my saved summary for the clarification needed to plan.',
        reply: 'Does the shoulder discomfort occur only when serving overhead?',
        questionTopic: 'Planning clarification',
        state: 'completed',
        error: null,
      },
    ],
  };
  await privateDrafts.write('alice', {
    conversationId: conversation.id,
    text: 'Only serving overhead.',
    pending: null,
    savedAt: Date.now(),
  });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification'))
      return { status: 200, json: async () => conversation };
    if (url.endsWith('/commands'))
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(conversation.id), summarySaved: true }),
      };
    return { status: 200, json: async () => state };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  assert.match(text(screen), /Does the shoulder/);
  assert.doesNotMatch(text(screen), /Before we begin|Continue to onboarding/);
  assert.equal(input(screen, 'Onboarding message').props.value, 'Only serving overhead.');
  const clarification = requests.filter((r) => r.url.endsWith('/training/clarification'));
  assert.equal(clarification.length, 1);
  assert.deepEqual(clarification[0].body, { planId: p.id, summaryRevision: 1, target: 'outline' });
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(
    requests.find((r) => r.url.endsWith('/commands')).body.text,
    'Only serving overhead.',
  );
  assert.equal(await privateDrafts.read('alice'), null);
  assert.match(text(screen), /Your training/);
  await act(async () => screen.unmount());
});

test('a clarification arriving after sign-out cannot populate the next account', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  let deliver;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification'))
      return new Promise((resolve) => {
        deliver = resolve;
      });
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  await signOutThroughAccount(screen);
  await credentials(screen);
  await act(async () => {
    press(screen, 'Sign in');
    await flush();
  });
  await act(async () => {
    deliver({ status: 200, json: async () => onboardingFixture() });
    await flush();
  });
  assert.doesNotMatch(text(screen), /Private tennis report|Onboarding message/);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});

test('clarification entry accepts a completion receipt, retries lost cleanup response, and opens saved training after draft deletion', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = {
    days: p.dates.map((date) => ({ date, sessions: [] })),
    coverage: ['limitations_need_clarification'],
  };
  const old = onboardingFixture();
  await privateDrafts.write('alice', {
    conversationId: old.id,
    text: 'Looks good',
    pending: {
      operationId: 'completed-operation',
      expectedRevision: 4,
      kind: 'message',
      text: 'Looks good',
    },
    savedAt: Date.now(),
  });
  const updated = structuredClone(saved);
  updated.summary.revision = 2;
  updated.summary.sourceConversation = old.id;
  updated.plans.unshift({
    ...structuredClone(p),
    id: 'dddddddd-1111-4111-8111-111111111111',
    summaryRevision: 2,
    outline: { coverage: [], days: p.dates.map((date) => ({ date, sessions: [] })) },
    days: [
      {
        date: p.dates[0],
        detail: {
          date: p.dates[0],
          coverage: [],
          sessions: [],
          activities: {},
          catalogVersion: p.catalogVersion,
        },
      },
    ],
  });
  let completed = false,
    entries = 0;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/training/clarification')) {
      entries++;
      completed = true;
      if (entries === 1) throw Error('Lost completion receipt');
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(old.id), summarySaved: true }),
      };
    }
    if (url.endsWith('/training')) {
      if (completed) assert.equal(await privateDrafts.read('alice'), null);
      return { status: 200, json: async () => (completed ? updated : saved) };
    }
    throw Error('Completion recovery must not send another answer or generate again');
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue clarification');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).text, 'Looks good');
  assert.ok(input(screen, 'Load clarification'));
  await act(async () => {
    press(screen, 'Load clarification');
    await flush();
  });
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Rest — no prescribed session/);
  assert.equal(await privateDrafts.read('alice'), null);
  const entriesSent = requests.filter((r) => r.url.endsWith('/training/clarification'));
  assert.equal(entriesSent.length, 2);
  assert.deepEqual(entriesSent[0].body, entriesSent[1].body);
  assert.equal(
    requests.some((r) => r.url.endsWith('/commands') || r.url.endsWith('/generate')),
    false,
  );
  await act(async () => screen.unmount());
});

test('replayed completion never automatically retries failed/pending work or backfills a saved partial week', async () => {
  for (const kind of ['failed', 'pending', 'partial']) {
    const saved = trainingState(),
      p = saved.plans[0];
    if (kind === 'partial')
      p.outline = { coverage: [], days: p.dates.map((date) => ({ date, sessions: [] })) };
    else
      p.jobs = [
        {
          target: 'week',
          status: kind,
          error: kind === 'failed' ? 'incomplete' : null,
          attemptId: 'existing-attempt',
        },
      ];
    const mock = trainingServer(saved),
      screen = await mountTraining({ generateOnOpen: true });
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0].method, 'GET');
    assert.match(text(screen), /Your training/);
    assert.doesNotMatch(text(screen), /7 days|Generate 2026/);
    if (kind === 'pending')
      assert.doesNotMatch(
        text(screen),
        /Retry weekly plan|Complete weekly plan|Generate weekly plan/,
      );
    await act(async () => screen.unmount());
  }
});

test('weekly request double press sends once; a completed backfill hides obsolete daily failure notices', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  p.outline = { coverage: [], days: p.dates.map((date) => ({ date, sessions: [] })) };
  p.jobs = [
    { target: p.dates[0], status: 'failed', error: 'provider_error', attemptId: 'old-daily' },
  ];
  const mock = trainingServer(saved),
    original = globalThis.fetch;
  let finish;
  globalThis.fetch = async (url, options) =>
    url.endsWith('/generate')
      ? new Promise((resolve) => {
          finish = async () => resolve(await original(url, options));
        })
      : original(url, options);
  const screen = await mountTraining();
  await act(async () => {
    press(screen, 'Complete weekly plan');
    press(screen, 'Complete weekly plan');
    await flush();
  });
  await act(async () => {
    await finish();
    await flush();
  });
  assert.equal(mock.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert.match(text(screen), /Sunday/);
  assert.doesNotMatch(
    text(screen),
    /Generation did not finish|Details not generated|Week incomplete/,
  );
  await act(async () => screen.unmount());
});

test('rendered distributed sessions retain phases, exact distances, optional work and paired recovery counts', async () => {
  const saved = trainingState(),
    p = saved.plans[0];
  const names = {
    'FQ-ACT-00148': 'Outdoor walking',
    'FQ-ACT-00145': 'Standing-start acceleration',
    'FQ-ACT-00112': 'Standing arm circles',
  };
  const activities = Object.fromEntries(
    Object.entries(names).map(([id, name]) => [
      id,
      { name, instructions: 'Synthetic instructions hidden' },
    ]),
  );
  const base = {
    id: 'FQ-ACT-00148',
    phase: 'main',
    sets: 1,
    measure: 'seconds',
    amount: 60,
    effort: 'easy',
    restSeconds: 0,
    load: 'none',
    loadKg: null,
    side: 'both',
    distanceTarget: null,
  };
  const session = {
    timing: 'morning',
    intervals: [{ workIndex: 1, recoveryIndex: 2, recoveries: 'between' }],
    activities: [
      { ...base, phase: 'warmup', amount: 300 },
      {
        ...base,
        id: 'FQ-ACT-00145',
        sets: 4,
        measure: 'meters',
        amount: 20,
        effort: 'moderate',
        distanceTarget: { unit: 'm', value: 20 },
      },
      { ...base, sets: 3 },
      { ...base, phase: 'cooldown', amount: 180 },
      {
        ...base,
        phase: 'optional',
        amount: 3000,
        measure: 'meters',
        distanceTarget: { unit: 'km', value: 3 },
      },
    ],
  };
  p.outline = {
    qualityVersion: 2,
    units: 'imperial',
    goalDecisions: [
      {
        sourceIndex: 0,
        goal: 'Acceleration',
        status: 'introductory',
        reason: 'Controlled technique practice using an established skill.',
        evidence: [{ date: p.dates[0], sessionIndex: 0, activityIndex: 1 }],
      },
    ],
    coverage: [],
    days: p.dates.map((date, i) => ({
      date,
      sessions:
        i === 0
          ? [
              { focus: 'Acceleration technique', activityIds: Object.keys(names) },
              { focus: 'Mobility', activityIds: ['FQ-ACT-00112'] },
            ]
          : [],
    })),
  };
  p.days = [
    {
      date: p.dates[0],
      detail: {
        date: p.dates[0],
        catalogVersion: p.catalogVersion,
        coverage: [],
        activities,
        sessions: [
          session,
          {
            timing: 'evening',
            intervals: [],
            activities: [{ ...base, id: 'FQ-ACT-00112', amount: 30 }],
          },
        ],
      },
    },
  ];
  trainingServer(saved);
  const screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /Acceleration technique\nMorning/);
  assert.match(visible, /Mobility\nEvening/);
  assert.match(
    visible,
    /Warm-up\nOutdoor walking — 5 min \(easy\)\nMain\n4 rounds: Standing-start acceleration — 20 m \(moderate\) → Outdoor walking — 1 min easy recovery \(3 recoveries; none after last round\)\nCool-down\nOutdoor walking — 3 min \(easy\)\nOptional\nOutdoor walking — 1\.864 mi/,
  );
  assert.doesNotMatch(visible, /2 miles|0\.01|Synthetic instructions/);
  assert.equal((visible.match(/4 rounds:/g) ?? []).length, 1);
  console.log('Synthetic rendered plan:\n' + visible.slice(0, 3000));
  await act(async () => screen.unmount());
  const { sessionRows, quantity, validSessionMeaning } =
    await import('../src/features/training/trainingPresentation.ts');
  assert.equal(
    quantity({
      ...base,
      measure: 'meters',
      amount: 3218.688,
      distanceTarget: { unit: 'mi', value: 2 },
    }),
    '2 miles',
  );
  assert.equal(quantity({ ...base, measure: 'meters', amount: 3000 }), '3000 m');
  assert.equal(quantity({ ...base, amount: 30, side: 'each' }), '30 sec per side');
  assert.equal(
    quantity({
      ...base,
      measure: 'meters',
      amount: 18.288,
      distanceTarget: { unit: 'yd', value: 20 },
    }),
    '20 yd',
  );
  const after = structuredClone(session);
  after.intervals[0].recoveries = 'after_each';
  after.activities[2].sets = 4;
  assert.ok(validSessionMeaning(after));
  assert.match(sessionRows(after, activities)[1].text, /4 recoveries; after every round/);
  after.activities[2].sets = 3;
  assert.equal(validSessionMeaning(after), false);
  const legacy = structuredClone(session);
  delete legacy.intervals;
  delete legacy.timing;
  assert.equal(sessionRows(legacy, activities).length, 5);
  assert.doesNotMatch(
    sessionRows(legacy, activities)
      .map((x) => x.text)
      .join('\n'),
    /rounds:|→|recoveries/,
  );
});

test('recorded synthetic live week renders all seven days, exact miles and goal exceptions without dispatch on reopen', async () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../backend/fixtures/planningQualityLiveFixture.json', import.meta.url),
      'utf8',
    ),
  );
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const saved = trainingState(),
    p = saved.plans[0],
    w = fixture.week;
  p.dates = fixture.planningInput.dates;
  saved.summary.document = fixture.planningInput.summary;
  p.outline = {
    qualityVersion: 2,
    units: w.units,
    goalDecisions: w.goalDecisions,
    coverage: [],
    days: w.days.map((d) => ({
      date: d.date,
      sessions: d.sessions.map((s) => ({
        focus: s.focus,
        activityIds: [...new Set(s.activities.map((a) => a.id))],
      })),
    })),
  };
  p.days = w.days.map((d) => ({
    date: d.date,
    detail: {
      date: d.date,
      clarification: null,
      coverage: [],
      catalogVersion: p.catalogVersion,
      sessions: d.sessions.map(({ focus, ...s }) => s),
      activities: Object.fromEntries(
        d.sessions
          .flatMap((s) => s.activities)
          .map((a) => {
            const c = catalog.activities.find((c) => c['Activity ID'] === a.id);
            return [a.id, { name: c['Exercise name'], instructions: c['Instructions'] }];
          }),
      ),
    },
  }));
  const server = trainingServer(saved),
    screen = await mountTraining();
  const visible = screen.root
    .findAllByType('Text')
    .map((n) => n.children.join(''))
    .join('\n');
  assert.match(visible, /Sunday/);
  assert.equal((visible.match(/Outdoor walking — 1 mile/g) ?? []).length, 3);
  assert.equal((visible.match(/Rest — no prescribed session/g) ?? []).length, 4);
  assert.equal((visible.match(/\nMorning\n/g) ?? []).length, 3);
  assert.equal((visible.match(/Shoulder mobility\nEvening/g) ?? []).length, 3);
  assert.match(visible, /Learning acceleration technique:.*run-out/);
  assert.doesNotMatch(visible, /Details not generated|0\.99|1\.01|Standing-start acceleration —/);
  assert.equal(server.requests.length, 1);
  console.log('Recorded synthetic live rendering:\n' + visible);
  await act(async () => screen.unmount());
});

test('standalone and active-recovery speed rows preserve the prescribed effort rather than the session label', async () => {
  const { sessionRows } = await import('../src/features/training/trainingPresentation.ts');
  const names = {
    'FQ-ACT-00145': { name: 'Standing-start acceleration' },
    'FQ-ACT-00148': { name: 'Outdoor walking' },
  };
  const base = {
    id: 'FQ-ACT-00145',
    phase: 'main',
    sets: 4,
    measure: 'meters',
    amount: 20,
    effort: 'moderate',
    restSeconds: 120,
    load: 'none',
    loadKg: null,
    side: 'both',
    distanceTarget: { unit: 'm', value: 20 },
  };
  for (const effort of ['moderate', 'challenging']) {
    const work = { ...base, effort };
    const plain = sessionRows({ activities: [work] }, names)[0].text;
    assert.equal(
      plain,
      `Standing-start acceleration — 4 × 20 m (${effort}); 120 sec rest between sets`,
    );
    const paired = sessionRows(
      {
        intervals: [{ workIndex: 0, recoveryIndex: 1, recoveries: 'between' }],
        activities: [
          { ...work, restSeconds: 0 },
          {
            ...base,
            id: 'FQ-ACT-00148',
            sets: 3,
            measure: 'seconds',
            amount: 60,
            effort: 'easy',
            restSeconds: 0,
            distanceTarget: null,
          },
        ],
      },
      names,
    )[0].text;
    assert.ok(paired.includes(`20 m (${effort}) →`));
    assert.ok(paired.includes('1 min easy recovery (3 recoveries; none after last round)'));
    console.log('Corrected standalone speed row: ' + plain);
  }
  assert.match(
    sessionRows(
      { activities: [{ ...base, measure: 'count', amount: 6, distanceTarget: null }] },
      names,
    )[0].text,
    /6 counts \(moderate\)/,
  );
  const legacy = { ...base };
  delete legacy.effort;
  assert.doesNotMatch(
    sessionRows({ activities: [legacy] }, names)[0].text,
    /moderate|challenging|undefined/,
  );
});

test('actual synthetic revised week renders compact overview then exact rep ranges, RIR and distances on acceptance', async () => {
  const record = JSON.parse(
    readFileSync(new URL('../../backend/fixtures/coaching-v1.json', import.meta.url), 'utf8'),
  ).results.find((r) => r.stage === 'review-repair');
  const catalog = JSON.parse(
    readFileSync(new URL('../../backend/catalog/fitquest-v1.json', import.meta.url), 'utf8'),
  );
  const saved = reviewUiState(),
    p = saved.plans[0],
    w = record.raw.week;
  saved.summary.document = record.input.summary;
  saved.summary.preferences = [];
  p.dates = w.days.map((d) => d.date);
  p.planRevision = 2;
  p.catalogVersion = catalog.version;
  p.reviewNote = record.raw.reply;
  p.outline = {
    qualityVersion: 2,
    units: w.units,
    goalDecisions: w.goalDecisions,
    arrangementNote: w.arrangementNote,
    clarification: null,
    coverage: [],
    days: w.days.map((d) => ({
      date: d.date,
      sessions: d.sessions.map((s) => ({
        focus: s.focus,
        activityIds: [...new Set(s.activities.map((a) => a.id))],
      })),
    })),
  };
  p.days = w.days.map((d) => ({
    date: d.date,
    detail: {
      date: d.date,
      coverage: [],
      clarification: null,
      catalogVersion: catalog.version,
      sessions: d.sessions.map(({ focus, ...s }) => s),
      activities: Object.fromEntries(
        d.sessions
          .flatMap((s) => s.activities)
          .map((a) => {
            const source = catalog.activities.find((x) => x['Activity ID'] === a.id);
            return [a.id, { name: source['Exercise name'], instructions: source.Instructions }];
          }),
      ),
    },
  }));
  const requests = [];
  globalThis.fetch = async (url, _options) => {
    requests.push(url);
    if (url.endsWith('/accept')) p.reviewState = 'accepted';
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.match(text(screen), /Morning/);
  assert.match(text(screen), /Evening/);
  assert.doesNotMatch(text(screen), /2 × 8–10/);
  await choosePlan(screen);
  let visible = text(screen);
  assert.match(visible, /Kneeling push-up — 2 × 8–10 · 3 RIR/);
  assert.match(visible, /Outdoor walking — 0.7 miles \(easy\)/);
  assert.match(visible, /Standing-start acceleration — 4 × 20 yd \(moderate\)/);
  assert.doesNotMatch(visible, /Hands-elevated push-up —|Place your hands|Support yourself/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(text(screen), /Your training/);
  assert.equal(
    requests.filter((url) => url.endsWith('/review') || url.endsWith('/generate')).length,
    0,
  );
  await act(async () => screen.unmount());
});

function readyRecapFixture(revision = 2) {
  const base = onboardingFixture();
  return {
    ...base,
    revision,
    confirmableRevision: revision,
    generationEnabled: true,
    context: { ...base.context, readiness: 'ready_with_limits' },
    turns: [
      {
        id: 'recap',
        sequence: 1,
        message: 'Synthetic goals and schedule.',
        reply: 'Recap: two flexible sessions. Send changes, or choose Continue.',
        questionTopic: 'Onboarding recap',
        state: 'completed',
        error: null,
      },
    ],
  };
}
test('ready recap Continue sits below clarification input, preserves unsent corrections and confirms the updated revision once', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = readyRecapFixture(),
    resolveConfirm;
  const commands = [];
  let closed = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (c.kind === 'confirm')
        return new Promise((resolve) => {
          resolveConfirm = resolve;
        });
      saved = {
        ...readyRecapFixture(4),
        turns: [
          ...saved.turns,
          {
            ...saved.turns[0],
            id: 'updated',
            sequence: 2,
            message: c.text,
            reply: 'Updated recap: one flexible session. Choose Continue.',
          },
        ],
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mountOnboarding({
    onClose(_message, summarySaved) {
      assert.equal(summarySaved, true);
      closed++;
    },
  });
  const view = screen.root
    .findAllByType('View')
    .find((v) =>
      v.children.some((c) => typeof c === 'object' && c.props.accessibilityLabel === 'Continue'),
    );
  const continueIndex = view.children.findIndex(
    (c) => typeof c === 'object' && c.props.accessibilityLabel === 'Continue',
  );
  const inputIndex = view.children.findIndex(
    (c) =>
      typeof c === 'object' &&
      c.findAllByProps({ accessibilityLabel: 'Onboarding message' }).length,
  );
  assert.ok(inputIndex >= 0 && continueIndex > inputIndex);
  assert.equal(input(screen, 'Continue').props.disabled, false);
  if (process.env.FITQUEST_CONTINUE_RENDER_CAPTURE)
    writeFileSync(
      process.env.FITQUEST_CONTINUE_RENDER_CAPTURE,
      JSON.stringify(screen.toJSON(), null, 2),
    );
  const oldContinue = input(screen, 'Continue').props.onPress;
  await act(async () => {
    input(screen, 'Onboarding message').props.onChangeText('Only one session.');
    oldContinue();
    await flush();
  });
  assert.equal(commands.length, 0);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  assert.equal(commands[0].kind, 'message');
  assert.match(text(screen), /Updated recap/);
  assert.equal(input(screen, 'Onboarding message').props.value, '');
  await act(async () => {
    oldContinue();
    await flush();
  });
  assert.equal(commands.length, 1);
  await act(async () => {
    press(screen, 'Continue');
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(commands.length, 2);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  assert.equal(commands[1].kind, 'confirm');
  assert.equal(commands[1].expectedRevision, 4);
  assert.equal(commands[1].reviewedRevision, 4);
  assert.equal('text' in commands[1], false);
  assert.equal(closed, 0);
  await act(async () => {
    resolveConfirm({
      status: 200,
      json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
    });
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  assert.doesNotMatch(text(screen), /Synthetic goals|Updated recap/);
  await act(async () => screen.unmount());
});
test('Continue fails closed for old-server responses, ordinary questions, essential clarification, stale readiness, profile change and failed or pending work', async () => {
  for (const patch of [
    { confirmableRevision: undefined },
    { confirmableRevision: null },
    { context: { ...readyRecapFixture().context, readiness: 'needs_clarification' } },
    { profileChanged: true },
    { turns: [] },
    ...['pending', 'failed'].map((state) => ({
      turns: [{ ...readyRecapFixture().turns[0], state }],
    })),
    { turns: [{ ...readyRecapFixture().turns[0], questionTopic: 'Equipment' }] },
    { turns: [{ ...readyRecapFixture().turns[0], reply: null }] },
  ]) {
    globalThis.__fitquestSecure.clear();
    const saved = { ...readyRecapFixture(), ...patch };
    globalThis.fetch = async () => ({ status: 200, json: async () => saved });
    const screen = await mountOnboarding();
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Continue' }).length, 0);
    await act(async () => screen.unmount());
  }
});
test('Continue lost response reuses its operation, reopens through a read receipt, and waits for device cleanup before closing', async () => {
  globalThis.__fitquestSecure.clear();
  const saved = readyRecapFixture(),
    sent = [];
  let committed = false,
    closed = 0,
    failCleanup = false;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      committed = true;
      throw Error('lost committed reply');
    }
    if (options.method === 'GET' && committed)
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
      };
    return { status: 200, json: async () => saved };
  };
  const drafts = {
    ...privateDrafts,
    clear: async (...args) => {
      if (failCleanup) throw Error('local cleanup failed');
      return privateDrafts.clear(...args);
    },
  };
  const props = {
    drafts,
    onClose(_message, saved) {
      assert.equal(saved, true);
      closed++;
    },
  };
  let screen = await mountOnboarding(props);
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(closed, 0);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.deepEqual(sent[0], sent[1]);
  assert.equal((await privateDrafts.read('alice')).pending.kind, 'confirm');
  await act(async () => screen.unmount());
  failCleanup = true;
  screen = await mountOnboarding(props);
  assert.equal(sent.length, 2);
  assert.equal(closed, 0);
  assert.ok(input(screen, 'Finish cleanup'));
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  failCleanup = false;
  await act(async () => {
    press(screen, 'Finish cleanup');
    await flush();
  });
  assert.equal(closed, 1);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});
test('rejected Continue reloads the current recap before a new confirmation and account changes abort late completion', async () => {
  globalThis.__fitquestSecure.clear();
  let saved = readyRecapFixture(),
    reject = true,
    deliver;
  const sent = [];
  let closed = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') saved = readyRecapFixture(4);
    if (url.endsWith('/commands')) {
      sent.push(JSON.parse(options.body));
      if (reject) return { status: 409, json: async () => ({ code: 'review_changed' }) };
      return new Promise((resolve) => {
        deliver = resolve;
      });
    }
    return { status: 200, json: async () => saved };
  };
  const props = {
    userId: 'alice',
    accessToken: async () => 'alice-token',
    onClose() {
      closed++;
    },
  };
  const screen = await mountOnboarding(props);
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal((await privateDrafts.read('alice')).pending, null);
  assert.equal(input(screen, 'Continue').props.disabled, true);
  await act(async () => {
    press(screen, 'Check for reply');
    await flush();
  });
  assert.equal(input(screen, 'Continue').props.disabled, false);
  reject = false;
  await act(async () => {
    press(screen, 'Continue');
    await flush();
  });
  assert.equal(sent[1].reviewedRevision, 4);
  assert.notEqual(sent[0].operationId, sent[1].operationId);
  await act(async () => {
    screen.update(
      React.createElement(OnboardingScreen, {
        ...props,
        userId: 'bob',
        accessToken: async () => 'bob-token',
      }),
    );
    await flush();
  });
  assert.ok(input(screen, 'Continue to onboarding'));
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  await act(async () => {
    deliver({
      status: 200,
      json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
    });
    await flush();
  });
  assert.equal(closed, 0);
  assert.equal(await privateDrafts.read('bob'), null);
  await act(async () => screen.unmount());
});
test('Continue completion opens existing outline generation once after saved-summary cleanup, with free training reopen', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = readyRecapFixture(),
    training = overviewUiState();
  const outline = training.plans[0].outline;
  training.summary.sourceConversation = saved.id;
  Object.assign(training.plans[0], { outline: null, jobs: [], days: [], planRevision: 0 });
  let completed = false,
    confirmations = 0,
    generations = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.endsWith('/commands')) {
      assert.equal(JSON.parse(options.body).kind, 'confirm');
      confirmations++;
      completed = true;
      return {
        status: 200,
        json: async () => ({ ...deletionReceipt(saved.id), summarySaved: true }),
      };
    }
    if (url.includes('/training')) {
      if (url.endsWith('/generate')) {
        assert.equal(await privateDrafts.read('alice'), null);
        assert.equal(JSON.parse(options.body).target, 'outline');
        generations++;
        Object.assign(training.plans[0], {
          outline,
          planRevision: 1,
          jobs: [{ target: 'outline', status: 'completed', attemptId: 'synthetic', error: null }],
        });
      }
      return {
        status: 200,
        json: async () => (completed ? training : { summary: null, plans: [] }),
      };
    }
    return { status: 200, json: async () => saved };
  };
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    press(screen, 'Continue');
    press(screen, 'Continue');
    await flush();
    await flush();
  });
  assert.equal(confirmations, 1);
  assert.equal(generations, 1);
  assert.ok(input(screen, 'Create workouts from this older outline'));
  await act(async () => screen.unmount());
  const reopened = await mount();
  assert.equal(generations, 1);
  await act(async () => reopened.unmount());
  await act(async () => screen.unmount());
});
test('ready clarification recovery offers the same Continue control; outline confirmation stays blocked after an uncertain request until reload', async () => {
  globalThis.__fitquestSecure.clear();
  const ready = readyRecapFixture();
  globalThis.fetch = async () => ({ status: 200, json: async () => ready });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(OnboardingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        recovery: { summaryRevision: 1, planId: 'synthetic', target: 'outline' },
      }),
    );
    await flush();
  });
  assert.equal(input(screen, 'Continue').props.disabled, false);
  await act(async () => screen.unmount());
  const saved = overviewUiState();
  let attempts = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/generate')) {
      attempts++;
      throw Error('lost response');
    }
    return { status: 200, json: async () => saved };
  };
  screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(attempts, 1);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  await act(async () => {
    press(
      screen,
      screen.root.findAllByProps({ accessibilityLabel: 'Check status' }).length
        ? 'Check status'
        : 'Reload saved training',
    );
    await flush();
  });
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  await act(async () => screen.unmount());
});
test('legacy Sunday ranges retain training and saved nutrition data without exposing nutrition UI', async () => {
  for (const count of [1, 3, 7])
    for (const status of ['estimate', 'deferred']) {
      const saved = overviewUiState(),
        p = saved.plans[0];
      p.dates = Array.from(
        { length: count },
        (_, i) => `2026-10-${String(12 - count + i).padStart(2, '0')}`,
      );
      p.outline.days = p.dates.map((date, i) => ({
        date,
        sessions:
          i === 0
            ? [{ focus: 'Easy walking', activityIds: [], timing: 'morning', estimatedMinutes: 12 }]
            : [],
      }));
      p.outline.nutrition = {
        status,
        calories: status === 'estimate' ? 2400 : null,
        proteinGrams: status === 'estimate' ? 120 : null,
        carbohydrateGrams: status === 'estimate' ? 318 : null,
        fatGrams: status === 'estimate' ? 72 : null,
        basis: status === 'estimate' ? 'mifflin-st-jeor-v1' : null,
        rationale: 'Supports mixed goals without prescribing meals.',
        assumptions: 'Starting estimate with reported inputs.',
        reason: status === 'deferred' ? 'Nutrition inputs remain unknown.' : null,
      };
      const server = trainingServer(saved);
      let screen = await mountTraining();
      let visible = renderedTrainingText(screen);
      assert.match(visible, /Your training/);
      assert.match(visible, /Easy walking[\s\S]*Morning[\s\S]*About 12 min/);
      assert(visible.includes(p.dates.at(-1)));
      assert.doesNotMatch(visible, /2400 kcal|Protein 120 g|Nutrition targets/);
      assert.equal(server.saved.plans[0].outline.nutrition.status, status);
      assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
      await act(async () => screen.unmount());
      screen = await mountTraining();
      assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
      assert(renderedTrainingText(screen).includes(p.dates.at(-1)));
      await act(async () => screen.unmount());
    }
});

const fixedQuestions = [
  'What would you like to achieve with your training?',
  'What does your current activity or training look like?',
  'What equipment and training facilities do you have access to?',
  "What would you like your training schedule to look like—days available, time per session, and whether you're open to multiple sessions per day? You can leave the arrangement up to the coach.",
  'Are there any injuries, pain, medical restrictions or other limitations your plan should account for? “None” is fine.',
];
const fixedFixture = () => ({
  ...onboardingFixture(),
  intakeQuestions: fixedQuestions,
  context: { ...onboardingFixture().context, items: [], intake: { version: 1, answers: [] } },
});
test('fixed intake reveals exactly five questions progressively, edits/resumes verbatim, and only final Continue to sharing completes', async () => {
  resetAuth(alice);
  let saved = fixedFixture(),
    commands = [],
    creates = [],
    closed = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (c.kind === 'confirm')
        return {
          status: 200,
          json: async () => ({
            id: saved.id,
            deleted: true,
            summarySaved: true,
            message: 'Answers saved.',
          }),
        };
      assert.equal(c.kind, 'edit');
      saved = structuredClone(saved);
      saved.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
      saved.revision++;
    } else if (options.method === 'POST') creates.push(JSON.parse(options.body));
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding({ onClose: (...args) => closed.push(args) });
  assert.equal(creates[0].intakeVersion, 1);
  assert.equal(commands.length, 0);
  const answers = [
    'Strong and mobile. ' + 'Exact details '.repeat(35),
    'Walk twice weekly.',
    'Floor and route.',
    'No preference',
    'None',
  ];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) assert.equal(text(screen).includes(fixedQuestions[j]), j === i);
    assert.equal(
      screen.root.findAllByProps({ accessibilityLabel: 'Continue to sharing' }).length,
      0,
    );
    const field = input(screen, `Answer ${i + 1}`);
    assert(field.props.onFocus);
    assert(field.props.onContentSizeChange);
    assert.equal(field.props.multiline, true);
    assert.equal(Object.assign({}, ...field.props.style).maxHeight, 180);
    await act(async () => field.props.onChangeText(answers[i]));
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(commands.length, 5);
  assert(commands.every((c) => c.kind === 'edit'));
  assert(!text(screen).includes('Onboarding recap'));
  assert(!text(screen).includes('Nutrition'));
  assert.equal(input(screen, 'Continue to sharing').props.disabled, false);
  await act(async () => {
    press(screen, 'Edit answer 2');
  });
  await act(async () =>
    input(screen, 'Answer 2').props.onChangeText('Changed activity, still unsent.'),
  );
  assert.equal(input(screen, 'Continue to sharing').props.disabled, true);
  await flush();
  await act(async () => screen.unmount());
  screen = await mountOnboarding({ onClose: (...args) => closed.push(args) });
  assert.equal(input(screen, 'Answer 2').props.value, 'Changed activity, still unsent.');
  assert.equal(commands.length, 5);
  await act(async () => {
    press(screen, 'Save answer');
    await flush();
  });
  assert.equal(saved.context.intake.answers[1], 'Changed activity, still unsent.');
  assert.equal(saved.context.intake.answers[0], answers[0]);
  await act(async () => {
    press(screen, 'Continue to sharing');
    await flush();
  });
  assert.equal(commands.filter((c) => c.kind === 'confirm').length, 1);
  assert.equal(closed[0][1], true);
  assert.equal(await privateDrafts.read('alice'), null);
  await act(async () => screen.unmount());
});
test('fixed intake pending answer retries the same operation, and account switch cannot show prior answers', async () => {
  resetAuth(alice);
  let saved = fixedFixture(),
    sent = [],
    fail = true;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/commands')) {
      const c = JSON.parse(options.body);
      sent.push(c);
      if (fail) throw Error('connection lost');
      saved = {
        ...saved,
        revision: 1,
        context: { ...saved.context, intake: { version: 1, answers: [c.value] } },
      };
    }
    return { status: 200, json: async () => saved };
  };
  let screen = await mountOnboarding();
  await act(async () => input(screen, 'Answer 1').props.onChangeText('Synthetic goals'));
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  fail = false;
  await act(async () => {
    press(screen, 'Try again');
    await flush();
  });
  assert.equal(sent[0].operationId, sent[1].operationId);
  assert.equal(saved.context.intake.answers[0], 'Synthetic goals');
  await act(async () => {
    screen.update(
      React.createElement(OnboardingScreen, {
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.doesNotMatch(text(screen), /Synthetic goals/);
  await act(async () => screen.unmount());
});
test('plain outlines render separate cards and failed-response recovery stays explicit, retain four sessions/ranges and never generate on reopen', async () => {
  const saved = overviewUiState(),
    p = saved.plans[0];
  p.dates = ['2026-10-11'];
  const raw = 'Sunday\nFour optional practice sessions, each about 15–25 minutes.';
  p.outline = {
    sourceFormat: 'plain-v1',
    originalResponse: raw,
    coverage: [],
    clarification: null,
    days: [
      {
        date: p.dates[0],
        sessions: Array.from({ length: 4 }, (_, i) => ({
          focus: `Session ${i + 1}`,
          activityIds: [],
          timing: null,
          plain: {
            sourceText: `Optional session ${i + 1} · 15–25 minutes`,
            goal: `Goal ${i + 1}`,
            durationText: '15–25 minutes',
            durationRange: { min: 15, max: 25 },
            timingText: null,
            optional: true,
          },
        })),
      },
    ],
  };
  saved.summary.document = saved.summary.document.slice(0, 5).map((f, i) => ({
    ...f,
    intakeIndex: i,
    text: i === 0 ? 'Faithful answer '.repeat(40) : f.text,
    goals: undefined,
  }));
  const server = trainingServer(saved);
  let screen = await mountTraining();
  assert(!renderedTrainingText(screen).includes(raw));
  assert.match(renderedTrainingText(screen), /Goal 1/);
  assert.match(renderedTrainingText(screen), /About 15–25 minutes/);
  assert.equal(
    screen.root.findAll(
      (n) => n.props.accessibilityLabel?.startsWith('Session ') && n.type === 'View',
    ).length,
    4,
  );
  assert(!renderedTrainingText(screen).includes('About undefined'));
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
  await act(async () => screen.unmount());
  p.outline = null;
  p.planRevision = 0;
  p.jobs = [
    {
      target: 'outline',
      status: 'failed',
      error: 'outline_conversion',
      attemptId: 'synthetic-failure',
      rawResponse: 'Synthetic unparseable response',
    },
  ];
  trainingServer(saved);
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Response saved for recovery — not a usable plan/);
  assert.doesNotMatch(renderedTrainingText(screen), /Synthetic unparseable response/);
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Create workouts from this older outline' })
      .length,
    0,
  );
  await act(async () => screen.unmount());
});

const calendarDates = Array.from(
  { length: 7 },
  (_, i) => `2026-10-${String(5 + i).padStart(2, '0')}`,
);
const calendarResponse = calendarDates
  .map(
    (date, i) =>
      `### ${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}, ${date}\n${[2, 5].includes(i) ? 'Rest day\nGoal: Recovery' : `- Session 1: ${i === 6 ? 'Optional ' : ''}Practice ${i + 1}\n  Goal: Build steady capacity\n  Time: 20–30 minutes${i < 2 ? '\n- Session 2: Easy walking\n  Goal: Gentle conditioning\n  Timing: Evening\n  Time: 15–20 min' : ''}`}`,
  )
  .join('\n\n');
function calendarState() {
  const saved = overviewUiState(),
    p = saved.plans[0];
  p.dates = [...calendarDates];
  p.outline = parsePlainOutline(calendarResponse, p.dates);
  return saved;
}
function calendarDetails(plan) {
  const example = reviewUiState().plans[0].days[0].detail;
  plan.days = plan.outline.days.map((d) => ({
    date: d.date,
    detail: {
      ...structuredClone(example),
      date: d.date,
      sessions: d.sessions.map((s) => ({
        ...structuredClone(example.sessions[0]),
        timing: s.timing,
        estimatedMinutes: s.plain.durationRange.min,
      })),
    },
  }));
  plan.reviewState = 'accepted';
  plan.confirmedOutlineRevision = plan.planRevision;
  plan.jobs.push({
    target: `details:${plan.planRevision}`,
    status: 'completed',
    attemptId: 'calendar-details',
    error: null,
  });
}
test('legacy outlines and workouts retain every saved date before, during and after the range', async (t) => {
  for (const count of [1, 3, 7])
    for (const accepted of [false, true])
      for (const now of ['2026-10-01T12:00:00Z', '2026-10-07T12:00:00Z', '2027-01-04T12:00:00Z']) {
        t.mock.timers.setTime(new Date(now).getTime());
        const saved = calendarState(),
          p = saved.plans[0];
        p.dates = p.dates.slice(-count);
        p.outline.days = p.outline.days.slice(-count);
        if (accepted) calendarDetails(p);
        const original = structuredClone(p),
          server = trainingServer(saved);
        let screen = await mountTraining();
        for (const reopening of [false, true]) {
          if (reopening) {
            await act(async () => screen.unmount());
            screen = await mountTraining();
          }
          const labels = screen.root
            .findAll(
              (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Training day '),
            )
            .map((n) => n.props.accessibilityLabel.slice(13));
          assert.deepEqual(labels, p.dates);
          const visible = renderedTrainingText(screen);
          assert(!visible.includes(calendarResponse));
          assert.match(visible, /About 20–30 minutes/);
          assert.match(visible, /Build steady capacity/);
          assert.match(visible, /Optional session/);
          assert.doesNotMatch(visible, /No remaining days/);
          if (count > 1) assert.match(visible, /Rest day/);
          if (accepted) {
            assert.doesNotMatch(visible, /days? · America/);
            assert.match(visible, /Outdoor walking/);
          } else {
            assert.doesNotMatch(visible, /Outdoor walking/);
            assert.equal(
              input(screen, 'Create workouts from this older outline').props.disabled,
              false,
            );
            assert.equal(
              screen.root.findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Session '),
              ).length,
              p.outline.days.reduce((n, d) => n + d.sessions.length, 0),
            );
          }
          assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
          assert.deepEqual(saved.plans[0], original);
        }
        await act(async () => screen.unmount());
      }
});
test('five answers to actual parsed cards, Use this plan creates all seven saved days once, then exercises and free reopen', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  resetAuth(alice);
  let intake = fixedFixture(),
    completed = false,
    answers = 0,
    outlines = 0,
    details = 0;
  const saved = calendarState(),
    plan = saved.plans[0];
  plan.outline = null;
  plan.planRevision = 0;
  plan.jobs = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/onboarding')) {
      if (url.endsWith('/commands')) {
        const c = JSON.parse(options.body);
        if (c.kind === 'confirm') {
          completed = true;
          return {
            status: 200,
            json: async () => ({ ...deletionReceipt(intake.id), summarySaved: true }),
          };
        }
        assert.equal(c.kind, 'edit');
        answers++;
        intake = structuredClone(intake);
        intake.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
        intake.revision++;
        assert.equal(outlines + details, 0);
      }
      return { status: 200, json: async () => structuredClone(intake) };
    }
    if (url.endsWith('/generate')) {
      const b = JSON.parse(options.body);
      if (b.target === 'outline') {
        outlines++;
        plan.outline = parsePlainOutline(calendarResponse, calendarDates);
        plan.planRevision = 1;
        plan.jobs = [
          { target: 'outline', status: 'completed', attemptId: 'calendar-outline', error: null },
        ];
      } else {
        assert.equal(b.target, 'week');
        assert.equal(b.confirmOutline, true);
        assert.equal(b.planRevision, 1);
        assert.equal(plan.outline.days.length, 7);
        details++;
        calendarDetails(plan);
      }
    }
    return {
      status: 200,
      json: async () => (completed ? structuredClone(saved) : { summary: null, plans: [] }),
    };
  };
  let screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  for (const [i, answer] of [
    'Stronger',
    'Walk weekly',
    'Floor and route',
    'Five days; coach chooses',
    'None',
  ].entries()) {
    await act(async () => input(screen, `Answer ${i + 1}`).props.onChangeText(answer));
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(answers, 5);
  assert.equal(outlines, 0);
  await act(async () => {
    press(screen, 'Continue to sharing');
    await flush();
    await flush();
  });
  assert.equal(outlines, 1);
  assert.equal(details, 0);
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, false);
  assert.match(renderedTrainingText(screen), /Tuesday/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(details, 1);
  assert.equal(plan.days.length, 7);
  assert.match(renderedTrainingText(screen), /Outdoor walking — 10 min/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => screen.unmount());
  const reopened = await mount();
  await act(async () => press(reopened, 'Week'));
  assert.equal(outlines, 1);
  assert.equal(details, 1);
  assert.match(renderedTrainingText(reopened), /Outdoor walking/);
  await act(async () => reopened.unmount());
  await act(async () => screen.unmount());
});

test('plain outline workouts fail recoverably, retry the same dated week explicitly, and stale revision needs reload', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  const saved = calendarState(),
    p = saved.plans[0],
    original = structuredClone(p.outline);
  let calls = 0,
    stale = false;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/generate')) {
      const body = JSON.parse(options.body);
      requests.push(body);
      calls++;
      if (stale) return { status: 409, json: async () => ({ code: 'plan_changed' }) };
      if (calls === 1) {
        p.jobs.push({
          target: 'details:1',
          status: 'failed',
          error: 'incomplete',
          attemptId: 'failed-detail',
        });
        p.confirmedOutlineRevision = 1;
      } else {
        assert.equal(body.retryAttempt, 'failed-detail');
        p.jobs = p.jobs.filter((j) => j.target !== 'details:1');
        calendarDetails(p);
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 1);
  assert.deepEqual(p.outline, original);
  assert.equal(p.days.length, 0);
  assert.equal(input(screen, 'Retry creating workouts').props.disabled, false);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking —/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 1);
  await act(async () => {
    press(screen, 'Retry creating workouts');
    press(screen, 'Retry creating workouts');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 2);
  assert.equal(p.days.length, 7);
  assert.deepEqual(p.outline, original);
  assert.match(renderedTrainingText(screen), /Outdoor walking —/);
  assert.equal(requests[1].planId, requests[0].planId);
  assert.equal(requests[1].planRevision, requests[0].planRevision);
  await act(async () => screen.unmount());
  p.days = [];
  p.reviewState = 'draft';
  p.confirmedOutlineRevision = null;
  p.jobs = p.jobs.filter((j) => j.target === 'outline');
  stale = true;
  screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(input(screen, 'Create workouts from this older outline').props.disabled, true);
  assert.match(renderedTrainingText(screen), /This plan changed/);
  assert.deepEqual(p.outline, original);
  await act(async () => screen.unmount());
});

test('actual detail wire and validators feed mobile exercises; safe validation failure preserves cards until explicit retry', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  const { prepareWeek, checkWeek } =
    await import('../../backend/src/features/planning/weeklyPlanning.ts');
  const { plainDetailReply, checkSyntheticWire } =
    await import('../../backend/src/tests/fixtures/plainDetailFixture.ts');
  const { savedDetail } = await import('../../backend/src/features/planning/planningDomain.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const { validationFailureCode } =
    await import('../../backend/src/features/planning/planningValidation.ts');
  const { trainingError } = await import('../src/features/training/trainingApi.ts');
  const saved = calendarState(),
    p = saved.plans[0],
    original = structuredClone(p.outline);
  let calls = 0;
  saved.summary.document = intakeSummary({
    version: 1,
    answers: [
      'Strength and walking',
      'Walking weekly',
      'Clear floor, firm raised support and a route',
      'Coach chooses; several sessions can fit',
      'None',
    ],
  });
  const provider = { model: 'synthetic', cost: () => 10 };
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/generate')) {
      calls++;
      const request = JSON.parse(options.body);
      assert.equal(request.confirmOutline, true);
      assert.equal(request.planRevision, 1);
      const i = {
        kind: 'week',
        outlineFirst: true,
        draftReview: true,
        qualityVersion: 2,
        dates: p.dates,
        outline: p.outline,
        summary: saved.summary.document,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      const body = prepareWeek(provider, i).body,
        raw = plainDetailReply(JSON.parse(JSON.parse(body).input));
      checkSyntheticWire(body, raw);
      if (calls === 1) raw.days[0].sessions[0].activities[2].rir = 3;
      else assert.equal(request.retryAttempt, 'detail-validation-1');
      try {
        const checked = checkWeek(raw, i);
        p.outline = checked.outline;
        p.days = checked.details.map((d) => ({ date: d.date, detail: savedDetail(d) }));
        p.reviewState = 'accepted';
        p.jobs = [
          {
            target: 'details:1',
            status: 'completed',
            error: null,
            attemptId: 'detail-validation-2',
          },
        ];
      } catch (error) {
        p.jobs = [
          {
            target: 'details:1',
            status: 'failed',
            error: validationFailureCode(error),
            attemptId: 'detail-validation-1',
          },
        ];
      }
      p.confirmedOutlineRevision = 1;
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  await act(async () => {
    press(screen, 'Create workouts from this older outline');
    press(screen, 'Create workouts from this older outline');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 1);
  assert.equal(p.jobs[0].error, 'invalid_plan:rir:0:0:2');
  assert.deepEqual(p.outline, original);
  assert.equal(p.days.length, 0);
  assert.match(renderedTrainingText(screen), /repetitions-in-reserve target check/);
  assert.doesNotMatch(renderedTrainingText(screen), /invalid_plan|:0:0:2/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 1);
  await act(async () => {
    press(screen, 'Retry creating workouts');
    press(screen, 'Retry creating workouts');
    await flush();
  });
  if (hasTrainingAccess(screen)) await act(async () => press(screen, 'Week'));
  assert.equal(calls, 2);
  assert.equal(p.days.length, 7);
  assert.equal(p.reviewState, 'accepted');
  assert.deepEqual(p.outline.days, original.days);
  assert.match(renderedTrainingText(screen), /Standing arm circles/);
  assert.match(renderedTrainingText(screen), /3 RIR/);
  assert.match(renderedTrainingText(screen), /Optional/);
  assert.match(renderedTrainingText(screen), /Monday/);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(calls, 2);
  assert.match(renderedTrainingText(screen), /Standing arm circles/);
  await act(async () => screen.unmount());
  assert(!trainingError('invalid_plan:private_health_text:0').includes('private_health_text'));
});

test('complete canonical draft renders only overview through reload; one generation, free acceptance reveals exact saved revision', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T16:00:00Z').getTime());
  const { completeFixture, completeOutlineFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { checkComplete, prepareComplete, completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { encodeCompleteWire } =
    await import('../../backend/src/features/planning/completePlanWire.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const { planDates } = await import('../../backend/src/features/planning/trainingSummary.ts');
  const dates = planDates('America/New_York', new Date()),
    saved = trainingState(),
    p = saved.plans[0];
  saved.summary.document = intakeSummary({ version: 1, answers: syntheticAnswers });
  Object.assign(p, {
    dates,
    schemaVersion: 'complete-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    overview: null,
    activityNames: {},
    acceptedAt: null,
  });
  let canonical,
    dispatches = 0,
    accepts = 0,
    revisionRequests = 0;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body, method: options.method });
    if (url.endsWith('/generate')) {
      assert.equal(body.target, 'week');
      assert.equal(body.confirmOutline, undefined);
      dispatches++;
      const planning = {
        kind: 'week',
        schemaVersion: p.schemaVersion,
        summary: saved.summary.document,
        dates,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      const request = JSON.parse(
        prepareComplete(
          { model: 'mock', cost: () => 10 },
          { ...planning, completeOutlineText: completeOutlineFixture(completeFixture(dates)) },
        ).body,
      );
      assert.equal(request.text.format.name, 'complete_week_units_v2');
      const result = checkComplete(
        encodeCompleteWire({ result: { kind: 'plan', plan: completeFixture(dates) } }),
        planning,
      );
      canonical = result.result.plan;
      p.overview = planOverview(canonical);
      p.completeReady = true;
      p.planRevision = 1;
      p.jobs = [
        { target: 'week', status: 'completed', attemptId: 'complete-attempt', error: null },
      ];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      assert.equal(body.planRevision, p.planRevision);
      p.reviewState = 'accepted';
      p.completePlan = structuredClone(canonical);
      p.activityNames = completeActivities(canonical);
      p.acceptedAt = '2026-10-06T16:00:00Z';
    }
    if (url.endsWith('/review')) {
      revisionRequests++;
      canonical.days[1].sessions[0].durationMinutes = { min: 10, max: 15 };
      p.planRevision++;
      p.overview = planOverview(canonical);
      p.reviewState = 'draft';
      p.completePlan = null;
      p.activityNames = {};
      p.acceptedAt = null;
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(dispatches, 1);
  assert.equal(accepts, 0);
  assert.match(renderedTrainingText(screen), /Steady practice/);
  assert.match(renderedTrainingText(screen), /About 20–30 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round|recoveries/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => {
    input(screen, 'Plan feedback').props.onChangeText('Unsent correction');
    await flush();
  });
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(dispatches, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
  await choosePlan(screen, true);
  assert.equal(accepts, 1);
  assert.equal(dispatches, 1);
  assert.match(renderedTrainingText(screen), /Outdoor walking · 60–90 sec/);
  assert.match(renderedTrainingText(screen), /Between rounds \(2 recoveries\): Rest 30–45 sec/);
  assert.match(renderedTrainingText(screen), /Monday/);
  assert.deepEqual(p.completePlan, canonical);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Outdoor walking/);
  assert.equal(dispatches, 1);
  assert.equal(accepts, 1);
  await act(async () =>
    input(screen, 'Plan feedback').props.onChangeText(
      'Shorten Tuesday; keep the other days unchanged.',
    ),
  );
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(revisionRequests, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
  assert.match(renderedTrainingText(screen), /About 10–15 min/);
  assert.equal(input(screen, 'Use this plan').props.disabled, false);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking/);
  await choosePlan(screen);
  assert.equal(dispatches, 1);
  assert.equal(accepts, 2);
  assert.equal(revisionRequests, 1);
  assert.match(renderedTrainingText(screen), /Outdoor walking/);
  assert.equal(requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  assert(!requests.some((r) => r.body?.target === 'outline' || r.body?.confirmOutline));
  await act(async () => screen.unmount());
  // A malformed draft response carrying exercises is rejected, never rendered.
  p.reviewState = 'draft';
  p.acceptedAt = null;
  screen = await mountTraining();
  assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|Steady practice/);
  await act(async () => screen.unmount());
});

test('complete exercise rows preserve per-side ranges, loads and effort without verbose catalog descriptions', async () => {
  const { exerciseText } = await import('../src/features/training/CompleteWeekView.tsx');
  const e = {
    activityId: 'FQ-ACT-00046',
    target: { kind: 'repetitions', reps: { min: 8, max: 12 } },
    perSide: true,
    load: { value: 10, unit: 'lb' },
    loadInstruction: null,
    effort: { rpe: null, rir: { min: 2, max: 3 }, cue: null },
  };
  assert.equal(
    exerciseText(e, {
      'FQ-ACT-00046': {
        name: 'Standing dumbbell biceps curl',
        loadConvention: 'Load per dumbbell (lb or kg)',
      },
    }),
    'Standing dumbbell biceps curl · 8–12 reps · each side · 10 lb per dumbbell · 2–3 RIR',
  );
  e.target = { kind: 'distance', distance: { min: 0.1, max: 0.25 }, unit: 'mi' };
  e.effort = null;
  e.load = null;
  e.perSide = false;
  assert.match(exerciseText(e, {}), /0.1–0.25 mi/);
});

test('explicit wire minutes and event-count aliases render canonical doses after acceptance and free reopen', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { unitWireFixture, completeOutlineFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { checkComplete, prepareComplete, completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`),
    saved = trainingState(),
    p = saved.plans[0];
  saved.summary.document = intakeSummary({ version: 1, answers: syntheticAnswers });
  Object.assign(p, {
    dates,
    schemaVersion: 'complete-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    overview: null,
    activityNames: {},
    acceptedAt: null,
  });
  let dispatches = 0,
    accepts = 0,
    canonical;
  globalThis.fetch = async (url, _options) => {
    if (url.endsWith('/generate')) {
      dispatches++;
      const context = {
        kind: 'week',
        summary: saved.summary.document,
        dates,
        profile: { age: 30, heightInches: 68, weightLb: 155 },
      };
      assert.equal(
        JSON.parse(
          prepareComplete(
            { model: 'mock', cost: () => 10 },
            {
              ...context,
              completeOutlineText: completeOutlineFixture(unitWireFixture(dates).expected),
            },
          ).body,
        ).text.format.name,
        'complete_week_units_v2',
      );
      const fixture = unitWireFixture(dates);
      canonical = checkComplete(fixture.wire, context).result.plan;
      assert.deepEqual(canonical, fixture.expected);
      p.overview = planOverview(canonical);
      p.completeReady = true;
      p.planRevision = 1;
      p.jobs = [{ target: 'week', status: 'completed', attemptId: 'unit-attempt', error: null }];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      p.reviewState = 'accepted';
      p.completePlan = structuredClone(canonical);
      p.activityNames = completeActivities(canonical);
      p.acceptedAt = '2026-10-05T16:00:00Z';
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(dispatches, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /120–180 sec|5–8 count|Medicine-ball/);
  await choosePlan(screen);
  let rendered = renderedTrainingText(screen);
  assert.match(rendered, /Outdoor walking · 120–180 sec/);
  assert.match(rendered, /Between rounds \(2 recoveries\): Outdoor walking · 30–60 sec/);
  assert.match(rendered, /Rest 30–45 sec/);
  assert.match(rendered, /5–8 count · each side · 8\.82 lbs/);
  assert.match(rendered, /Optional session/);
  assert.match(rendered, /Evening/);
  assert.match(rendered, /Rest — no planned session/);
  assert.deepEqual(p.completePlan, canonical);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(dispatches, 1);
  assert.equal(accepts, 1);
  assert.match(renderedTrainingText(screen), /120–180 sec/);
  await act(async () => screen.unmount());
  // A saved pre-change 2-second target remains 2 seconds; no value-based guessing.
  p.completePlan.days[1].sessions[0].blocks[0].exercises[0].target.seconds = { min: 2, max: 2 };
  screen = await mountTraining();
  assert.match(renderedTrainingText(screen), /Outdoor walking · 2 sec/);
  assert.equal(dispatches, 1);
  await act(async () => screen.unmount());
});

test('complete pending and accepted views show the whole saved week across dates and free reopen', async (t) => {
  const { completeFixture } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { completeActivities } =
    await import('../../backend/src/features/planning/completePlanning.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const ranges = [
    calendarDates,
    [
      '2026-03-02',
      '2026-03-03',
      '2026-03-04',
      '2026-03-05',
      '2026-03-06',
      '2026-03-07',
      '2026-03-08',
    ],
    [
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ],
  ];
  for (const dates of ranges)
    for (const timeZone of ['America/New_York', 'Pacific/Kiritimati'])
      for (const offset of [-7, 0, 3, 6, 14])
        for (const accepted of [false, true]) {
          t.mock.timers.setTime(new Date(dates[0] + 'T12:00:00Z').getTime() + offset * 86400000);
          const saved = trainingState(),
            p = saved.plans[0],
            canonical = completeFixture(dates);
          Object.assign(p, {
            dates,
            timeZone,
            schemaVersion: 'complete-week-v1',
            outlineFirst: false,
            reviewState: accepted ? 'accepted' : 'draft',
            planRevision: 1,
            completeReady: true,
            completePlan: accepted ? canonical : null,
            overview: planOverview(canonical),
            activityNames: accepted ? completeActivities(canonical) : {},
            acceptedAt: accepted ? '2026-03-01T12:00:00Z' : null,
            jobs: [{ target: 'week', status: 'completed', attemptId: 'saved', error: null }],
          });
          const original = structuredClone(p),
            server = trainingServer(saved);
          let screen = await mountTraining({ generateOnOpen: true });
          for (const reopening of [false, true]) {
            if (reopening) {
              await act(async () => screen.unmount());
              screen = await mountTraining();
            }
            const labels = screen.root
              .findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Training day '),
              )
              .map((n) => n.props.accessibilityLabel.slice(13));
            assert.deepEqual(labels, dates);
            assert.equal(
              screen.root.findAll(
                (n) => n.type === 'View' && n.props.accessibilityLabel?.startsWith('Session '),
              ).length,
              canonical.days.reduce((n, d) => n + d.sessions.length, 0),
            );
            const visible = renderedTrainingText(screen);
            assert.match(visible, /Sunday/);
            assert.match(visible, /Optional session/);
            assert.match(visible, /About 20–30 min/);
            assert.match(visible, /Rest — no planned session/);
            assert.doesNotMatch(visible, /No remaining days/);
            if (accepted) assert.match(visible, /Outdoor walking/);
            else {
              assert.doesNotMatch(visible, /Outdoor walking|targets per round|recoveries/);
              assert.equal(input(screen, 'Use this plan').props.disabled, false);
            }
            assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
            assert.deepEqual(p, original);
          }
          await act(async () => screen.unmount());
        }
});

test('two-stage failures reopen without dispatch and offer only the explicit stage retry with its saved attempt', async () => {
  const { completeFixture, syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { planOverview } = await import('../../backend/src/shared/completePlanContract.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  for (const stage of ['outline', 'workouts']) {
    const saved = trainingState(),
      p = saved.plans[0],
      requests = [];
    saved.summary.document = intakeSummary({ version: 1, answers: syntheticAnswers });
    Object.assign(p, {
      schemaVersion: 'complete-week-v1',
      outlineFirst: false,
      reviewState: 'draft',
      planRevision: 0,
      completeReady: false,
      completePlan: null,
      overview: null,
      activityNames: {},
      acceptedAt: null,
      jobs: [
        {
          target: 'week',
          stage,
          status: 'failed',
          error: stage === 'outline' ? 'outline_conversion' : 'outlined_schedule_changed',
          attemptId: `${stage}-failed`,
        },
      ],
    });
    globalThis.fetch = async (url, options) => {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, body });
      return { status: 200, json: async () => structuredClone(saved) };
    };
    let screen = await mountTraining();
    assert.equal(requests.filter((r) => r.body).length, 0);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
    assert.match(
      renderedTrainingText(screen),
      stage === 'outline' ? /No workouts were requested/ : /Your outline is saved/,
    );
    await act(async () => screen.unmount());
    screen = await mountTraining();
    assert.equal(requests.filter((r) => r.body).length, 0);
    await act(async () => {
      press(screen, stage === 'outline' ? 'Retry plan outline' : 'Retry workouts');
      await flush();
    });
    assert.deepEqual(
      requests.filter((r) => r.body).map((r) => r.body.retryAttempt),
      [`${stage}-failed`],
    );
    await act(async () => screen.unmount());
    // Failed revisions preserve the saved overview and never reveal an unaccepted draft's exercises.
    p.planRevision = 1;
    p.completeReady = true;
    p.overview = planOverview(completeFixture(p.dates));
    p.jobs = [
      {
        target: 'review:1',
        stage,
        status: 'failed',
        error: 'provider_error',
        attemptId: `${stage}-revision`,
        feedback: 'Keep the saved week and change only timing.',
      },
    ];
    requests.length = 0;
    screen = await mountTraining();
    assert.match(renderedTrainingText(screen), /Steady practice/);
    assert.doesNotMatch(renderedTrainingText(screen), /Outdoor walking|targets per round/);
    assert.equal(requests.filter((r) => r.body).length, 0);
    await act(async () => {
      press(screen, 'Retry changes');
      await flush();
    });
    assert.equal(requests.find((r) => r.body)?.body.retryAttempt, `${stage}-revision`);
    await act(async () => screen.unmount());
  }
});

test('document weeks show titles and times before acceptance, reveal safe Markdown only after free acceptance, and protect revisions/reload', async () => {
  const { documentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { syntheticAnswers } =
    await import('../../backend/src/tests/fixtures/completePlanFixture.ts');
  const { intakeSummary } = await import('../../backend/src/features/onboarding/fixedIntake.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates),
    requests = [];
  saved.summary.document = intakeSummary({ version: 1, answers: syntheticAnswers });
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 0,
    completeReady: false,
    completePlan: null,
    documentPlan: null,
    documentOverview: null,
    acceptedAt: null,
  });
  let generates = 0,
    accepts = 0,
    reviews = 0,
    failReview = true;
  globalThis.fetch = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith('/generate')) {
      generates++;
      p.completeReady = true;
      p.planRevision = 1;
      p.documentOverview = documentOverview(canonical);
      p.jobs = [
        { target: 'week', stage: null, status: 'completed', error: null, attemptId: 'doc-initial' },
      ];
    }
    if (url.endsWith('/accept')) {
      accepts++;
      assert.equal(body.planRevision, p.planRevision);
      p.reviewState = 'accepted';
      p.documentPlan = structuredClone(canonical);
      p.acceptedAt = '2026-10-09T18:00:00Z';
    }
    if (url.endsWith('/review')) {
      reviews++;
      assert.equal(body.planRevision, 1);
      if (failReview)
        p.jobs.push({
          target: 'review:1',
          stage: null,
          status: 'failed',
          error: 'invalid_document',
          attemptId: 'doc-failed',
          feedback: body.feedback,
        });
      else {
        assert.equal(body.retryAttempt, 'doc-failed');
        canonical.days[1].sessions[0].workoutMarkdown =
          '## Revised\n- Gentle floor flow for **10 minutes**.';
        p.planRevision = 2;
        p.reviewState = 'draft';
        p.documentPlan = null;
        p.acceptedAt = null;
        p.documentOverview = documentOverview(canonical);
        p.jobs = p.jobs.filter((j) => j.target !== 'review:1');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining({ generateOnOpen: true });
  assert.equal(generates, 1);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Skill and strength/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Later easy practice/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /10–15 min/);
  assert.doesNotMatch(renderedTrainingText(screen), /Evening|Optional session/);
  assert.match(renderedTrainingText(screen).replace(/\s+/g, ' '), /Rest — no planned session/);
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Cushion balance|catalog activities|two requests/i,
  );
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Unsent change'));
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.equal(generates, 1);
  assert.doesNotMatch(renderedTrainingText(screen).replace(/\s+/g, ' '), /Crab reach/);
  await choosePlan(screen, true);
  assert.equal(accepts, 1);
  assert.equal(generates, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  await act(async () => press(screen, 'Information for Skill and strength'));
  assert.match(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach: 3 sets of 5–8 per side/,
  );
  assert.match(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Rest 45–60 seconds between sets/,
  );
  await act(async () => screen.unmount());
  screen = await mountTraining();
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.equal(generates, 1);
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Change Tuesday only.'));
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(reviews, 1);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  await act(async () => screen.unmount());
  screen = await mountTraining();
  await act(async () => press(screen, 'Week'));
  assert.equal(reviews, 1);
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Cushion balance/);
  await act(async () => press(screen, 'Back to week'));
  failReview = false;
  await act(async () => {
    press(screen, 'Retry changes');
    await flush();
  });
  assert.equal(reviews, 2);
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Gentle floor flow/,
  );
  await act(async () => screen.unmount());
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Crab reach|Gentle floor flow/,
  );
  await choosePlan(screen);
  assert.equal(accepts, 2);
  assert.equal(generates, 1);
  assert.equal(reviews, 2);
  await act(async () => press(screen, 'Session 1 on 2026-10-06'));
  assert.match(
    (await exerciseInfoText(screen, 'Skill and strength')).replace(/\s+/g, ' '),
    /Gentle floor flow for 10 minutes/,
  );
  await act(async () => screen.unmount());
  // Even a malformed server response cannot leak a draft's Markdown through either API field.
  p.reviewState = 'draft';
  p.acceptedAt = null;
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Gentle floor flow|Crab reach|Skill and strength/,
  );
  await act(async () => screen.unmount());
  p.documentPlan = null;
  p.documentOverview.days[0].sessions[0].workoutMarkdown = 'Secret draft prose';
  screen = await mountTraining();
  assert.doesNotMatch(
    renderedTrainingText(screen).replace(/\s+/g, ' '),
    /Secret draft prose|Skill and strength/,
  );
  await act(async () => screen.unmount());
});

test('workout Markdown is readable text only; HTML, links, images and code cannot execute or request remote content', async () => {
  const { WorkoutMarkdown } = await import('../src/features/training/WorkoutMarkdown.tsx');
  const requests = [];
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw Error('No network expected');
  };
  const source =
    '## Warm-up\n- **Easy walk** for 3 minutes.\n1. Reach *gently* for `30 seconds`.\n![tracking](https://example.invalid/pixel)\n[Open](javascript:alert(1))\n<img src="https://example.invalid/image" onerror="alert(1)">\n<script>alert(1)</script>\n```html\n<iframe src="https://example.invalid"></iframe>\n```';
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(WorkoutMarkdown, { source }));
  });
  const rendered = renderedTrainingText(screen).replace(/\s+/g, ' ');
  assert.match(rendered, /Warm-up/);
  assert.match(rendered, /Easy walk for 3 minutes/);
  assert.match(rendered, /Reach gently for 30 seconds/);
  assert.doesNotMatch(rendered, /\*\*Easy|\[tracking\]/);
  assert.equal(requests.length, 0);
  for (const node of screen.root.findAll(() => true)) {
    assert(!['Image', 'WebView', 'iframe', 'script'].includes(node.type));
    assert.equal(node.props.onPress, undefined);
    assert.equal(node.props.dangerouslySetInnerHTML, undefined);
  }
  await act(async () => screen.unmount());
});

test('Today follows saved session order, retains date on workout back, resets focus on date change and distinguishes rest/outside', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'accepted',
    planRevision: 1,
    completeReady: true,
    documentPlan: canonical,
    documentOverview: documentOverview(canonical),
    acceptedAt: '2026-10-05T15:00:00Z',
  });
  const server = trainingServer(saved),
    screen = await mountTraining({ initialTab: 'today' });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Today\./);
  assert.ok(input(screen, 'View workout: Skill and strength'));
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(
    (await exerciseInfoText(screen, 'Later easy practice')).replace(/\s+/g, ' '),
    /Easy dance practice/,
  );
  await act(async () => press(screen, 'Back to day'));
  assert.ok(input(screen, 'View workout: Later easy practice'));
  await act(async () => press(screen, 'Select 2026-10-06'));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.match(renderedTrainingText(screen), /Tue, Oct 6\./);
  assert.doesNotMatch(renderedTrainingText(screen), /Today\./);
  await act(async () => press(screen, 'Select 2026-10-07'));
  assert.match(renderedTrainingText(screen), /A rest day/);
  await act(async () => press(screen, 'Week'));
  assert.equal(
    screen.root.findAllByType('Pressable').filter((x) => x.props.accessibilityRole === 'tab')
      .length,
    4,
  );
  assert.equal(screen.root.findAllByType('ScrollView').length, 1);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => screen.unmount());
  t.mock.timers.setTime(new Date('2026-10-15T16:00:00Z').getTime());
  const later = await mountTraining({ initialTab: 'today' });
  t.after(async () => act(async () => later.unmount()));
  assert.match(renderedTrainingText(later), /Outside your saved week/);
  assert.doesNotMatch(renderedTrainingText(later), /A rest day/);
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 0);
  await act(async () => later.unmount());
});

test('unknown acceptance and stale changes block mutations until status read, preserve feedback, and never reveal draft prose', async () => {
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const canonical = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: 'draft',
    planRevision: 1,
    completeReady: true,
    documentPlan: null,
    documentOverview: documentOverview(canonical),
    acceptedAt: null,
  });
  let posts = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
      posts++;
      if (url.endsWith('/accept')) throw Error('Lost result');
      return { status: 409, json: async () => ({ code: 'plan_changed' }) };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(posts, 1);
  assert.ok(input(screen, 'Check status'));
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  await act(async () => input(screen, 'Plan feedback').props.onChangeText('Keep my exact draft.'));
  await act(async () => {
    press(screen, 'Update this week');
    await flush();
  });
  assert.equal(posts, 2);
  assert.equal(input(screen, 'Update this week').props.disabled, true);
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(input(screen, 'Plan feedback').props.value, 'Keep my exact draft.');
  assert.equal(input(screen, 'Use this plan').props.disabled, true);
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Back to onboarding' }).length, 0);
  assert.equal(input(screen, 'Plan feedback').props.value, 'Keep my exact draft.');
  assert.equal(posts, 2);
  await act(async () => screen.unmount());
});

test('account navigation preserves intake text, saved profile is read-only, and sign-out cancellation preserves the session', async () => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = fixedFixture();
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile')
        ? { profile: payload }
        : url.includes('/onboarding')
          ? saved
          : { summary: null, plans: [] },
  });
  const screen = await mount();
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  await act(async () => {
    input(screen, 'Answer 1').props.onChangeText('Exact unsent goals.');
    await flush();
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Saved profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Age as recorded|AGE AS RECORDED/);
  assert.equal(
    screen.root
      .findAllByType('TextInput')
      .filter((x) => x.props.accessibilityLabel === 'Age (years)').length,
    0,
  );
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Sign out'));
  await act(async () => press(screen, 'Stay signed in'));
  assert.equal(session.user.id, 'alice');
  await act(async () => press(screen, 'Back'));
  assert.equal(input(screen, 'Answer 1').props.value, 'Exact unsent goals.');
  assert.equal((await privateDrafts.read('alice')).text, 'Exact unsent goals.');
  await act(async () => screen.unmount());
});

const { NutritionScreen, FoodTrends: _FoodTrends } =
  await import('../src/features/nutrition/NutritionScreen.tsx');
const { privateFoodDrafts } = await import('../src/features/onboarding/onboardingDraftStorage.ts');
const { foodWeek } = await import('../../backend/src/shared/foodContract.ts');
const { libraryFromEntry } = await import('../../backend/src/shared/foodContract.ts');
const { foodFixture } = await import('../../backend/src/tests/fixtures/foodFixture.ts');
const foodDay = '2026-10-04';
function emptyFood() {
  return { dates: foodWeek(foodDay), today: foodDay, entries: [], days: [] };
}
async function mountFood(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(NutritionScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onTab: () => {},
        ...extra,
      }),
    );
    await flush();
    await flush();
  });
  return screen;
}
test('saved meal picker adds multiple portions together, preserves the date and returns to the diary', async (t) => {
  globalThis.__fitquestSecure.clear();
  const items = ['Test lunch', 'Test snack'].map((name, i) => ({
    id: i ? '55555555-5555-4555-8555-555555555555' : '66666666-6666-4666-8666-666666666666',
    revision: i + 1,
    document: { ...libraryFromEntry(foodFixture()), name, defaultServings: 1 },
  }));
  const posts = [];
  const state = emptyFood();
  let response;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const reply = (result) => ({ status: 200, json: async () => structuredClone(result) });
    if (options.method === 'GET') {
      if (path.endsWith('/food-library')) return reply({ items });
      if (path.endsWith('/operations/' + response?.id)) return reply(response);
      return reply(state);
    }
    const command = JSON.parse(options.body);
    posts.push(command);
    assert.ok(path.endsWith('/food-library/commands'));
    state.entries = command.items.map((i, index) => ({
      id: items[index].id,
      revision: 1,
      document: {
        ...foodFixture(),
        name: items[index].document.name,
        date: command.date,
        servings: i.servings,
      },
      createdAt: '2026-10-03T12:00:00Z',
      updatedAt: '2026-10-03T12:00:00Z',
      deletedAt: null,
      undoUntil: null,
    }));
    response = { id: command.operationId, libraryId: items[0].id, entryId: state.entries[0].id };
    throw Error('Lost confirmation');
  };
  let screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const diary = renderedTrainingText(screen);
  assert.match(diary, /Your meals\s*Log a meal/);
  assert.doesNotMatch(diary, /Tell AI what I ate|Add manually|Enter manually/);
  await tap('Change diary date');
  await tap('2026-10-03');
  await tap('Log a meal');
  assert.ok(input(screen, 'What I ate'));
  assert.ok(input(screen, 'Review with AI'));
  assert.ok(input(screen, 'Enter manually'));
  await act(async () => input(screen, 'What I ate').props.onChangeText('Unsent description'));
  await tap('Add from saved meals & recipes');
  await tap('Back to meal');
  assert.equal(input(screen, 'What I ate').props.value, 'Unsent description');
  await tap('Add from saved meals & recipes');
  const controls = screen.root.findAllByType('Pressable').map((n) => n.props.accessibilityLabel);
  assert.deepEqual(controls, ['Back to meal', 'Test lunch', 'Test snack', 'Add to diary']);
  assert.equal(input(screen, 'Add to diary').props.disabled, true);
  await tap('Test lunch');
  await tap('Test snack');
  await act(async () => input(screen, 'Servings for Test snack').props.onChangeText('0'));
  assert.equal(input(screen, 'Add to diary').props.disabled, true);
  await act(async () => input(screen, 'Servings for Test snack').props.onChangeText('0.5'));
  assert.equal(posts.length, 0);
  await tap('Add to diary');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].kind, 'logBatch');
  assert.equal(posts[0].date, '2026-10-03');
  assert.deepEqual(
    posts[0].items,
    items.map((item, i) => ({
      libraryId: item.id,
      expectedRevision: item.revision,
      servings: i ? 0.5 : 1,
    })),
  );
  await act(async () => screen.unmount());
  screen = await mountFood();
  await tap('Change diary date');
  await tap('2026-10-03');
  await tap('Log a meal');
  await tap('Add from saved meals & recipes');
  await tap('Check saved meals');
  assert.equal(posts.length, 1);
  assert.ok(input(screen, 'Log a meal'));
  assert.ok(input(screen, 'Open Test lunch'));
  assert.ok(input(screen, 'Open Test snack'));
  assert.equal((await privateFoodDrafts.read('alice')).message, 'Unsent description');
});
test('nutrition manual entry preserves unknowns, saves once and past-day trends update without completion writes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = emptyFood(),
    ops = new Map();
  let interpretations = 0,
    posts = 0;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    assert.equal(options.headers['X-FitQuest-Food'], '1');
    if (options.method === 'GET') {
      if (!url.includes('/operations/')) state.today = new Date().toISOString().slice(0, 10);
      return {
        status: 200,
        json: async () =>
          structuredClone(url.includes('/operations/') ? ops.get(url.split('/').at(-1)) : state),
      };
    }
    posts++;
    const cmd = JSON.parse(options.body);
    if (cmd.kind === 'interpret') interpretations++;
    const op = {
      id: cmd.operationId,
      status: 'completed',
      error: null,
      candidate: null,
      entryId: '33333333-3333-4333-8333-333333333333',
    };
    if (cmd.kind === 'save') {
      state.entries = [
        {
          id: op.entryId,
          revision: 1,
          document: cmd.document,
          createdAt: '2026-10-04T12:00:00Z',
          updatedAt: '2026-10-04T12:00:00Z',
          deletedAt: null,
          undoUntil: null,
        },
      ];
      state.days = [{ date: foodDay, revision: 1, complete: false }];
    }
    ops.set(op.id, op);
    return { status: 200, json: async () => op };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Calories Logged/);
  assert.equal(input(screen, 'Change diary date').props.accessibilityValue.text, '2026-10-04');
  await act(async () => press(screen, 'Change diary date'));
  assert.equal(input(screen, '2026-10-05').props.disabled, true);
  assert.equal(input(screen, 'Today, 2026-10-04').props.accessibilityState.selected, true);
  await act(async () => press(screen, 'Change diary date'));
  assert.doesNotMatch(text(screen), /Diary date ·|Today · partial logged intake|No food logged/);
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => press(screen, 'Enter manually'));
  for (const [label, value] of [
    ['Meal name', 'Synthetic lunch'],
    ['Food 1', 'Test sandwich'],
    ['Portion 1', '1 sandwich'],
    ['Calories 1 (kcal, optional)', '420.25'],
    ['Protein 1 (g, optional)', '22'],
    ['Fiber 1 (g, optional)', '3.5'],
    ['Total sugar 1 (g, optional)', '0'],
  ])
    await act(async () => {
      input(screen, label).props.onChangeText(value);
      await flush();
    });
  assert.equal(input(screen, 'Add to food diary').props.disabled, false);
  await act(async () => {
    press(screen, 'Add to food diary');
    await flush();
    await flush();
  });
  assert.equal(posts, 1);
  assert.equal(interpretations, 0);
  assert.equal(state.entries[0].document.items[0].nutrients.carbs.value, null);
  assert.match(text(screen), /420.3|420\.3/);
  assert.match(text(screen), /Fiber: 3\.5 g/);
  assert.match(text(screen), /Total sugar: 0 g/);
  await act(async () => press(screen, 'Open Synthetic lunch'));
  assert.match(text(screen), /Fiber: 3\.5 g/);
  assert.match(text(screen), /Total sugar: 0 g/);
  await act(async () => press(screen, 'Food diary'));
  assert.doesNotMatch(text(screen), /Mark day complete|Reopen this day/);
  await act(async () => {
    t.mock.timers.setTime(new Date('2026-10-05T12:00:00Z').getTime());
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-04');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Weekly trends'));
  assert.match(text(screen), /qualifying logged past/);
  assert.match(text(screen), /No known logged past-day data/);
  assert.equal(posts, 1);
});
test('food lost save response checks existing operation and never reinterprets; a draft survives navigation and reopen', async (t) => {
  globalThis.__fitquestSecure.clear();
  const state = emptyFood();
  let savedOp;
  let posts = 0;
  let statusReads = 0;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    if (options.method === 'GET') {
      if (url.includes('/operations/') && ++statusReads === 1)
        throw Error('Synthetic status read temporarily unavailable');
      return { status: 200, json: async () => (url.includes('/operations/') ? savedOp : state) };
    }
    posts++;
    const cmd = JSON.parse(options.body);
    savedOp = {
      id: cmd.operationId,
      status: 'completed',
      error: null,
      candidate: { intent: 'unclear', question: 'How much pasta did you eat?', document: null },
      entryId: null,
    };
    throw Error('lost response');
  };
  let screen = await mountFood();
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => {
    input(screen, 'What I ate').props.onChangeText('I had pasta.');
    await flush();
  });
  await act(async () => press(screen, 'Food diary'));
  assert.match(text(screen), /Log a meal/);
  await act(async () => screen.unmount());
  screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Log a meal'));
  assert.equal(input(screen, 'What I ate').props.value, 'I had pasta.');
  await act(async () => {
    press(screen, 'Review with AI');
    await flush();
  });
  assert.equal(posts, 1);
  assert.equal(input(screen, 'Review with AI').props.disabled, true);
  await act(async () => {
    press(screen, 'Check food status');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /How much pasta/);
  assert.equal((await privateFoodDrafts.read('alice')).pending, null);
});
test('diary opens today while preserving an old draft and keeps its consumed date across midnight', async (t) => {
  globalThis.__fitquestSecure.clear();
  const intervals = [];
  const originalInterval = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (fn, ms, ...args) => {
    if (ms === 1000) intervals.push(fn);
    return originalInterval(fn, ms, ...args);
  });
  const originalOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalOptions.call(this), timeZone: 'America/New_York' };
  });
  const queries = [],
    commands = [];
  globalThis.fetch = async (url, options) => {
    if (options.method !== 'GET') {
      commands.push(JSON.parse(options.body));
      throw Error('unexpected mutation');
    }
    const u = new URL(String(url));
    const date = u.searchParams.get('date') ?? foodDay;
    if (u.pathname === '/api/food') queries.push(date);
    return {
      status: 200,
      json: async () => ({
        dates: foodWeek(date),
        today: new Date().toISOString().slice(0, 10),
        days: [],
        entries: [],
      }),
    };
  };
  await privateFoodDrafts.write('alice', {
    message: 'Synthetic unfinished meal',
    document: null,
    candidate: null,
    pending: null,
    editingId: null,
    editingRevision: null,
    date: '2026-10-02',
    timeZone: 'America/Los_Angeles',
    savedAt: Date.now() - 3 * 86400000,
  });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /2026-10-04/);
  assert.match(text(screen), /Log a meal/);
  assert.equal((await privateFoodDrafts.read('alice')).date, '2026-10-02');
  await act(async () => press(screen, 'Log a meal'));
  assert.equal(input(screen, 'What I ate').props.value, 'Synthetic unfinished meal');
  await act(async () => {
    t.mock.timers.setTime(new Date('2026-10-05T04:00:01Z').getTime());
    for (const fn of intervals) fn();
    await flush();
  });
  assert.match(text(screen), /2026-10-02/);
  assert.equal((await privateFoodDrafts.read('alice')).date, '2026-10-02');
  await act(async () => {
    press(screen, 'Food diary');
    await flush();
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  assert.equal(commands.length, 0);
});
test('historical diary browsing survives foreground and timezone change while new entries use the selected date', async (t) => {
  globalThis.__fitquestSecure.clear();
  let zone = 'America/New_York';
  const originalOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalOptions.call(this), timeZone: zone };
  });
  const reads = [];
  globalThis.fetch = async (url) => {
    reads.push(new URL(String(url)).searchParams.get('timeZone'));
    const date = new URL(String(url)).searchParams.get('date') ?? foodDay;
    return {
      status: 200,
      json: async () => ({ dates: foodWeek(date), today: foodDay, entries: [], days: [] }),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-03');
    await flush();
    await flush();
  });
  await act(async () => {
    zone = 'America/Los_Angeles';
    t.mock.timers.setTime(new Date('2026-10-05T12:00:00Z').getTime());
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
  });
  assert.match(text(screen), /2026-10-03/);
  assert.doesNotMatch(text(screen), /America\/Los_Angeles/);
  assert(reads.includes('America/Los_Angeles'));
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => press(screen, 'Enter manually'));
  assert.equal(input(screen, 'Consumed date (YYYY-MM-DD)').props.value, '2026-10-03');
});
test('unreadable food draft is preserved through restore failure and retry', async (t) => {
  globalThis.__fitquestSecure.clear();
  await privateFoodDrafts.write('alice', {
    date: foodDay,
    timeZone: 'America/New_York',
    savedAt: Date.now(),
  });
  const before = new Map(globalThis.__fitquestSecure);
  globalThis.fetch = async () => ({ status: 200, json: async () => emptyFood() });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /It has not been removed/);
  await act(async () => {
    press(screen, 'Retry restoring food draft');
    await flush();
  });
  assert.deepEqual(globalThis.__fitquestSecure, before);
  assert.doesNotMatch(text(screen), /Log a meal/);
});
test('food drafts are cleared with account cleanup and never read under a different account', async () => {
  globalThis.__fitquestSecure.clear();
  const d = {
    message: 'Private food draft',
    date: foodDay,
    timeZone: 'UTC',
    document: null,
    candidate: null,
    pending: null,
    editingId: null,
    editingRevision: null,
    savedAt: Date.now(),
  };
  await privateFoodDrafts.write('alice', d);
  assert.equal(await privateFoodDrafts.read('bob'), null);
  await privateDrafts.clear('alice');
  assert.equal(await privateFoodDrafts.read('alice'), null);
});

const { FoodLibraryScreen } = await import('../src/features/nutrition/FoodLibraryScreen.tsx');
const { privateLibraryDrafts } =
  await import('../src/features/onboarding/onboardingDraftStorage.ts');
async function mountLibrary(extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(FoodLibraryScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onTab: () => {},
        onBack: () => {},
        date: foodDay,
        sourceEntry: null,
        ...extra,
      }),
    );
    await flush();
    await flush();
  });
  return screen;
}
test('meal builder estimates a batch once, recovers the lost reply and saves without logging', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { recipePortion } = await import('../../backend/src/shared/foodContract.ts');
  const posts = [];
  let estimate, saved;
  const id = '66666666-6666-4666-8666-666666666666';
  const reply = (value) => ({ status: 200, json: async () => structuredClone(value) });
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/food-library')) return reply({ items: saved ? [saved] : [] });
    if (path.endsWith('/food/operations/' + estimate?.id)) return reply(estimate);
    const cmd = JSON.parse(options.body);
    posts.push(cmd);
    if (cmd.kind === 'estimateRecipe') {
      const items = cmd.ingredients.map((input, i) => ({
        ...recipePortion(input),
        nutrients: Object.fromEntries(
          Object.entries({
            calories: 200 - i * 100,
            protein: 10,
            carbs: 28,
            fat: 5,
            fiber: 3,
            sugar: 2,
          }).map(([key, value]) => [key, { value, source: 'estimated' }]),
        ),
      }));
      estimate = {
        id: cmd.operationId,
        status: 'completed',
        entryId: null,
        error: null,
        candidate: {
          intent: 'planned',
          question: null,
          document: { ...foodFixture(), items, assumptions: ['Plain milk'] },
        },
      };
      throw Error('Lost response');
    }
    assert.equal(cmd.kind, 'save');
    saved = { id, revision: 1, document: cmd.document };
    return reply({ id: cmd.operationId, libraryId: id, entryId: null });
  };
  let screen = await mountLibrary();
  t.after(async () => act(async () => screen.unmount()));
  const tap = async (label) =>
    act(async () => {
      press(screen, label);
      await flush();
    });
  const fill = async (label, value) =>
    act(async () => input(screen, label).props.onChangeText(value));
  await tap('Create meal');
  await fill('Name', 'Morning bowl');
  await tap('Breakfast');
  await tap('Add ingredient');
  await fill('Ingredient 1, name', 'Oats');
  await fill('Ingredient 1, brand name (optional)', 'Example');
  await fill('Ingredient 1, serving size', '50');
  await tap('Add ingredient');
  await fill('Ingredient 2, name', 'Milk');
  await tap('Unit 2: g');
  await tap('cup');
  await fill('Ingredient 2, serving size', '0.5');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Ingredient name \d|Brand name \d|Serving size \d/,
  );
  assert.equal(
    screen.root.findAllByType('Text').filter((n) => n.props.children === 'Serving size').length,
    2,
  );
  await fill('Servings in this recipe', '2');
  assert.equal(posts.length, 0);
  await tap('Estimate nutrition with AI');
  assert.deepEqual(posts[0].ingredients, [
    { name: 'Oats', brand: 'Example', quantity: 50, unit: 'g' },
    { name: 'Milk', brand: '', quantity: 0.5, unit: 'cup' },
  ]);
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  await tap('Check estimate status');
  await tap('Resume library draft');
  assert.match(renderedTrainingText(screen), /300 kcal/);
  assert.match(renderedTrainingText(screen), /150 kcal/);
  assert.match(text(screen), /Plain milk/);
  assert.equal(posts.length, 1);
  await tap('Save meal');
  assert.equal(posts[1].estimateOperation, posts[0].operationId);
  assert.equal(saved.document.meal, 'Breakfast');
  assert.equal(saved.document.ingredients[0].item.name, 'Oats · Example');
  assert.equal(saved.document.ingredients[1].item.portion, '0.5 cup');
  assert.equal(posts.length, 2);
  assert.ok(input(screen, 'Morning bowl · v1'));
});
test('library preserves editor draft, supplied/unknown nutrients, ingredient scaling, fractional logging and explicit receipts', async (t) => {
  globalThis.__fitquestSecure.clear();
  const items = [];
  const posts = [];
  const id = '66666666-6666-4666-8666-666666666666';
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      return { status: 200, json: async () => ({ items: structuredClone(items) }) };
    const c = JSON.parse(options.body);
    posts.push(c);
    if (c.kind === 'save')
      items.splice(0, items.length, {
        id,
        revision: (items[0]?.revision ?? 0) + 1,
        document: c.document,
      });
    return {
      status: 200,
      json: async () => ({
        id: c.operationId,
        libraryId: id,
        entryId: c.kind === 'log' ? '77777777-7777-4777-8777-777777777777' : null,
      }),
    };
  };
  let screen = await mountLibrary();
  await act(async () => press(screen, 'Enter recipe manually'));
  for (const [key, value] of [
    ['Recipe name', 'Test bowl'],
    ['Ingredient 1, Ingredient name', 'Oats'],
    ['Ingredient 1, Base portion', '100 g'],
    ['Ingredient 1, Calories (kcal, optional)', '480'],
    ['Batch yield (servings)', '2'],
  ])
    await act(async () => {
      input(screen, key).props.onChangeText(value);
      await flush();
    });
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Resume library draft'));
  assert.equal(input(screen, 'Recipe name').props.value, 'Test bowl');
  assert.equal(input(screen, 'Batch yield (servings)').props.value, '2');
  await act(async () => {
    press(screen, 'Save recipe');
    await flush();
  });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].document.ingredients[0].item.nutrients.protein.value, null);
  assert.match(text(screen), /Earlier diary entries are unchanged/);
  await act(async () => press(screen, 'Test bowl · v1'));
  await act(async () => press(screen, 'Log this meal'));
  await act(async () => press(screen, '0.5 servings'));
  assert.match(text(screen), /120/);
  await act(async () => {
    press(screen, 'Confirm eaten — add to diary');
    await flush();
  });
  assert.equal(posts.at(-1).servings, 0.5);
  assert.equal(posts.at(-1).confirmConsumed, true);
  assert.match(text(screen), /Added to your food diary/);
});
test('unknown library result survives reopen and is recovered without duplicate save or AI; account cleanup clears it', async () => {
  globalThis.__fitquestSecure.clear();
  const item = {
    id: '66666666-6666-4666-8666-666666666666',
    revision: 1,
    document: libraryFromEntry(foodFixture()),
  };
  let posts = 0,
    receipt;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET')
      return {
        status: 200,
        json: async () => (String(url).includes('/operations/') ? receipt : { items: [item] }),
      };
    posts++;
    const c = JSON.parse(options.body);
    receipt = {
      id: c.operationId,
      libraryId: item.id,
      entryId: '77777777-7777-4777-8777-777777777777',
    };
    throw Error('lost acknowledgement');
  };
  let screen = await mountLibrary();
  await act(async () => press(screen, `${item.document.name} · v1`));
  await act(async () => press(screen, 'Log this meal'));
  await act(async () => {
    press(screen, 'Confirm eaten — add to diary');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /Check library status/);
  await act(async () => screen.unmount());
  screen = await mountLibrary();
  await act(async () => {
    press(screen, 'Check library status');
    await flush();
  });
  assert.equal(posts, 1);
  assert.match(text(screen), /Added to your food diary/);
  assert.equal((await privateLibraryDrafts.read('alice')).pending, null);
  assert.equal(await privateLibraryDrafts.read('bob'), null);
  await act(async () => screen.unmount());
  await privateDrafts.clear('alice');
  assert.equal(await privateLibraryDrafts.read('alice'), null);
});

async function batchDocumentState(kind = 'draft') {
  const { documentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const saved = trainingState(),
    p = saved.plans[0];
  p.dates = Array.from({ length: 7 }, (_, i) => `2026-10-${String(i + 5).padStart(2, '0')}`);
  const document = documentFixture(p.dates);
  Object.assign(p, {
    schemaVersion: 'document-week-v1',
    outlineFirst: false,
    reviewState: kind === 'accepted' ? 'accepted' : 'draft',
    planRevision: kind === 'history' ? 2 : 1,
    completeReady: true,
    documentPlan: kind === 'accepted' ? document : null,
    documentOverview: documentOverview(document),
    acceptedAt: kind === 'accepted' ? '2026-10-05T12:00:00Z' : null,
  });
  saved.onboarded = kind === 'accepted' || kind === 'history';
  if (kind === 'history') {
    p.acceptedDocument = {
      revision: 1,
      acceptedAt: '2026-10-05T12:00:00Z',
      plan: structuredClone(document),
    };
    p.documentOverview.days[0].sessions[0].title = 'New draft session';
  }
  return { saved, document };
}
test('root routes new, summary-only, pending, failed, draft and accepted history from server evidence with no paid requests', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-20T16:00:00Z').getTime());
  for (const kind of ['new', 'summary-only', 'pending', 'failed', 'draft', 'accepted', 'history']) {
    resetAuth(alice);
    const { saved } = await batchDocumentState(kind),
      requests = [];
    if (kind === 'new') {
      saved.summary = null;
      saved.plans = [];
    } else if (kind === 'summary-only') saved.plans = [];
    else if (['pending', 'failed'].includes(kind)) {
      const p = saved.plans[0];
      p.documentOverview = null;
      p.completeReady = false;
      p.planRevision = 0;
      p.jobs = [
        {
          target: 'week',
          status: kind,
          error: kind === 'failed' ? 'provider_error' : null,
          attemptId: 'synthetic',
        },
      ];
    }
    globalThis.fetch = async (url, options) => {
      requests.push(options.method ?? 'GET');
      return {
        status: 200,
        json: async () =>
          url.endsWith('/profile') ? { profile: payload } : structuredClone(saved),
      };
    };
    let screen = await mount();
    assert.equal(hasTrainingAccess(screen), ['accepted', 'history'].includes(kind), kind);
    assert.equal(text(screen).includes('Before we begin'), kind === 'new', kind);
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Open nutrition' }).length, 0);
    if (['accepted', 'history'].includes(kind))
      assert.match(renderedTrainingText(screen), /Outside your saved week/);
    if (kind === 'failed') assert.ok(input(screen, 'Retry weekly plan'));
    if (kind === 'pending') assert.ok(input(screen, 'Check status'));
    await act(async () => screen.unmount());
    screen = await mount();
    assert.equal(hasTrainingAccess(screen), ['accepted', 'history'].includes(kind));
    assert(requests.every((m) => m === 'GET'));
    await act(async () => screen.unmount());
  }
});
test('server-confirmed initial acceptance opens Today; every session tap opens its exact saved workout', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved, document } = await batchDocumentState();
  let accepts = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      accepts++;
      Object.assign(saved.plans[0], {
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T15:00:00Z',
        documentPlan: document,
      });
      saved.onboarded = true;
    } else assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), false);
  const overview = renderedTrainingText(screen);
  for (const unwanted of [
    'Training summary',
    'Prescribed work',
    'Back to onboarding',
    'Reload saved training',
    'Crab reach',
  ])
    assert(!overview.includes(unwanted), unwanted);
  assert.match(overview, /Sunday 9 PM · America\/New_York/);
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Training day 2026-10-05' }).length,
    1,
  );
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Session 2 on 2026-10-05' }).length,
    1,
  );
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(accepts, 1);
  assert.equal(hasTrainingAccess(screen), true);
  assert.match(renderedTrainingText(screen), /Today\./);
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(await exerciseInfoText(screen, 'Later easy practice'), /Easy dance practice/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Crab reach/);
  assert.equal(accepts, 1);
  await act(async () => screen.unmount());
});
test('accepted history survives a successful pending revision and relaunch without revealing draft workouts', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved } = await batchDocumentState('history');
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push(options.method ?? 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  assert.equal(hasTrainingAccess(screen), true);
  assert.match(renderedTrainingText(screen), /Skill and strength/);
  assert.doesNotMatch(renderedTrainingText(screen), /New draft session/);
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(await exerciseInfoText(screen, 'Later easy practice'), /Easy dance practice/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Week'));
  assert.match(renderedTrainingText(screen), /New draft session/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach|Easy dance practice/);
  assert.ok(input(screen, 'Use this plan'));
  assert(requests.every((m) => m === 'GET'));
  await act(async () => screen.unmount());
});
test('root failures cannot masquerade as new onboarding and stale account reads cannot cross the account boundary', async () => {
  const { saved } = await batchDocumentState('accepted');
  let waiting = [];
  globalThis.fetch = async (url, options) =>
    url.endsWith('/profile')
      ? { status: 200, json: async () => ({ profile: payload }) }
      : new Promise((resolve) => waiting.push({ resolve, signal: options.signal }));
  let screen;
  const props = (userId) => ({ userId, accessToken: async () => userId });
  await act(async () => {
    screen = TestRenderer.create(React.createElement(ProfileIntakeForm, props('alice')));
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  await act(async () => {
    screen.update(React.createElement(ProfileIntakeForm, props('bob')));
    await flush();
  });
  assert(waiting[0].signal.aborted);
  await act(async () => {
    waiting[0].resolve({ status: 200, json: async () => saved });
    waiting[1].resolve({ status: 503, json: async () => ({}) });
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), false);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Start onboarding' }).length, 0);
  assert.ok(input(screen, 'Retry loading saved progress'));
  globalThis.fetch = async () => ({ status: 200, json: async () => saved });
  await act(async () => {
    press(screen, 'Retry loading saved progress');
    await flush();
  });
  assert.equal(hasTrainingAccess(screen), true);
  await act(async () => screen.unmount());
});

test('sign-in and session restoration show one loading screen then Today without greeting or week flashes', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  for (const restored of [false, true]) {
    resetAuth(restored ? alice : null);
    const { saved } = await batchDocumentState('accepted');
    const waiting = [],
      frames = [],
      requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url, method: options.method ?? 'GET' });
      if (url.includes('/finished-sessions?'))
        return {
          status: 200,
          json: async () => ({ planId: saved.plans[0].id, revision: 1, sessions: [] }),
        };
      return new Promise((resolve) => waiting.push({ url, resolve }));
    };
    let screen;
    await act(async () => {
      screen = TestRenderer.create(
        React.createElement(
          React.Profiler,
          {
            id: 'routing',
            onRender: () => {
              if (screen) frames.push(text(screen));
            },
          },
          React.createElement(AccountPanel),
        ),
      );
      await flush();
    });
    if (!restored) {
      await credentials(screen);
      await act(async () => {
        press(screen, 'Sign in');
        await flush();
      });
    }
    assert.match(text(screen), /Loading your saved progress/);
    assert.equal(waiting.length, 1);
    assert.match(waiting[0].url, /\/profile$/);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => ({ profile: payload }) });
      await flush();
    });
    assert.match(text(screen), /Loading your saved progress/);
    assert.equal(waiting.length, 1);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => structuredClone(saved) });
      await flush();
    });
    // The training screen can reconcile in the background without reverting to Week.
    assert.match(renderedTrainingText(screen), /Today\./);
    assert.equal(hasTrainingAccess(screen), true);
    assert.equal(waiting.length, 1);
    for (const frame of frames)
      assert.doesNotMatch(
        frame,
        /Hi Alex|LET’S MAKE A START|YOUR TRAINING|Your week\.|Review your week\./,
      );
    await act(async () => press(screen, 'Week'));
    assert.match(renderedTrainingText(screen), /Your week\./);
    await act(async () => {
      waiting.shift().resolve({ status: 200, json: async () => structuredClone(saved) });
      await flush();
    });
    // A late background read must respect navigation made after the initial destination loaded.
    assert.match(renderedTrainingText(screen), /Your week\./);
    assert(requests.every((r) => r.method === 'GET'));
    await act(async () => screen.unmount());
  }
});

test('training opened without a preloaded state hides Week until its saved status is known', async () => {
  const { saved } = await batchDocumentState('accepted');
  let resolve;
  globalThis.fetch = async () =>
    new Promise((done) => {
      resolve = done;
    });
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(TrainingScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
      }),
    );
    await flush();
  });
  assert.match(text(screen), /Loading your saved progress/);
  assert.doesNotMatch(text(screen), /YOUR TRAINING|Your training|Review your week/);
  await act(async () => {
    resolve({ status: 200, json: async () => saved });
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Today\./);
  await act(async () => screen.unmount());
});

test('new exercise rows stay private until acceptance, render exact ordered plain text without repeated goals, and reopen free', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { rowDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState(),
    p = saved.plans[0],
    document = rowDocumentFixture(p.dates);
  p.schemaVersion = 'document-week-v2';
  p.documentOverview = documentOverview(document);
  let posts = 0;
  document.days[1].sessions[0].exercises = [
    {
      exercise: 'Literal <script> row',
      prescription:
        '<img src="https://example.test/x"> Hold 30 seconds; rest 45 seconds. [No remote link](https://example.test).',
    },
  ];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      posts++;
      Object.assign(p, {
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T15:00:00Z',
        documentPlan: document,
      });
      saved.onboarded = true;
    } else assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell squat|prescription|200 m|Crab reach/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, true);
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  const content = renderedTrainingText(screen);
  assert.match(content, /Build confident movement/);
  assert.doesNotMatch(content, /Weekly approach|workoutMarkdown/);
  const texts = screen.root
    .findAllByType('Text')
    .map((n) => n.props.children)
    .filter((x) => typeof x === 'string');
  for (const row of document.days[0].sessions[0].exercises) {
    if (row.exercise.startsWith('Superset')) {
      assert(texts.includes('1 · row'));
      assert(texts.includes('2 · press'));
      assert((await exerciseInfoText(screen, 'Superset 3 · 1 · row')).includes(row.prescription));
    } else {
      assert(texts.includes(row.exercise));
      assert((await exerciseInfoText(screen, row.exercise)).includes(row.prescription));
    }
    assert(!texts.includes(row.prescription));
  }
  assert(texts.indexOf('Dumbbell squat') < texts.indexOf('Run / walk intervals'));
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Open session 2: Later easy practice'));
  assert.match(
    await exerciseInfoText(screen, document.days[0].sessions[1].exercises[0].exercise),
    /10–15 minutes; pause for 30 seconds/,
  );
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell squat/);
  await act(async () => screen.unmount());
  screen = await mount();
  await act(async () => press(screen, 'Select 2026-10-06'));
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  assert.match(renderedTrainingText(screen), /Literal <script> row/);
  assert.equal(
    screen.root.findAll(
      (n) =>
        typeof n.type === 'string' &&
        (['WebView', 'a'].includes(n.type) ||
          (n.type === 'Image' &&
            !(
              typeof n.props.source === 'string' &&
              (n.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href) ||
                n.props.source === new URL('../assets/branding/mark.png', import.meta.url).href)
            ))),
    ).length,
    0,
  );
  assert.equal(posts, 1);
});
test('new pending revision keeps legacy accepted Markdown accessible without confusing the saved versions', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { saved } = await batchDocumentState('history');
  saved.plans[0].schemaVersion = 'document-week-v2';
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(hasTrainingAccess(screen));
  await act(async () => press(screen, 'Open session 1: Skill and strength'));
  assert.match(await exerciseInfoText(screen, 'Skill and strength'), /Crab reach/);
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Week'));
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, true);
});

test('body-profile permission is explicit, revocable and does not auto-generate', async (t) => {
  const saved = trainingState();
  saved.consent = null;
  saved.plans = [];
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method });
    if (url.endsWith('/consent')) {
      const b = JSON.parse(options.body);
      assert.equal(b.expectedRevision, saved.consent?.revision ?? 0);
      saved.consent = {
        ...grantedPlanningConsent(),
        granted: b.granted,
        revision: b.expectedRevision + 1,
      };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ generateOnOpen: true });
  t.after(async () => act(async () => screen.unmount()));
  assert(requests.every((r) => r.method === 'GET'));
  for (const phrase of [
    'OpenAI',
    'age, height, weight',
    'self-reported gender',
    'up to 30 days',
    'decline',
    'nutrition',
  ])
    assert(text(screen).includes(phrase), phrase);
  await act(async () => {
    press(screen, 'Decline profile sharing');
    await flush();
  });
  assert.equal(saved.consent.granted, false);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(saved.consent.granted, true);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
  assert(input(screen, 'Generate weekly plan'));
  await act(async () => {
    press(screen, 'Withdraw profile sharing permission');
    await flush();
  });
  assert.equal(saved.consent.granted, false);
  assert(!requests.some((r) => r.url.endsWith('/generate')));
});

for (const scenario of [
  'confirmed',
  'lost consent reply',
  'lost generation reply',
  'stale summary',
  'settings',
])
  test(`initial generation intent: ${scenario}`, async () => {
    const saved = trainingState();
    saved.consent = null;
    const server = trainingServer(saved),
      originalFetch = globalThis.fetch;
    let grants = 0;
    globalThis.fetch = async (url, options) => {
      if (url.endsWith('/consent')) {
        grants++;
        saved.consent = grantedPlanningConsent();
        if (scenario === 'stale summary') saved.summary.revision++;
        if (scenario === 'lost consent reply') throw Error('Invented lost consent reply');
        return { status: 200, json: async () => structuredClone(saved) };
      }
      const result = await originalFetch(url, options);
      if (scenario === 'lost generation reply' && url.endsWith('/generate'))
        throw Error('Invented lost generation reply');
      return result;
    };
    let screen = await mountTraining({ generateOnOpen: scenario !== 'settings' });
    await act(async () => {
      press(screen, 'Allow profile sharing with OpenAI');
      press(screen, 'Allow profile sharing with OpenAI');
      await flush();
    });
    assert.equal(grants, 1);
    if (scenario.startsWith('lost')) {
      await act(async () => {
        press(screen, 'Check status');
        await flush();
      });
    }
    assert.equal(
      server.requests.filter((r) => r.url.endsWith('/generate')).length,
      ['stale summary', 'settings'].includes(scenario) ? 0 : 1,
    );
    if (scenario === 'stale summary') assert.match(text(screen), /summary changed/i);
    await act(async () => screen.unmount());
    screen = await mountTraining();
    assert.equal(
      server.requests.filter((r) => r.url.endsWith('/generate')).length,
      ['stale summary', 'settings'].includes(scenario) ? 0 : 1,
      'reopen is read-only',
    );
    await act(async () => screen.unmount());
  });
test('leaving an account while its consent reply is pending cannot continue its generation', async () => {
  const saved = trainingState();
  saved.consent = null;
  const server = trainingServer(saved),
    originalFetch = globalThis.fetch;
  let reply;
  globalThis.fetch = (url, options) =>
    url.endsWith('/consent')
      ? new Promise((resolve) => {
          reply = resolve;
        })
      : originalFetch(url, options);
  const screen = await mountTraining({ generateOnOpen: true });
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  await act(async () => screen.unmount());
  await act(async () => {
    reply({ status: 200, json: async () => ({ ...saved, consent: grantedPlanningConsent() }) });
    await flush();
  });
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
});

test('week review and acceptance keep nutrition targets off the calendar and preserve saved values', async (t) => {
  const { nutritionDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState(),
    p = saved.plans[0],
    doc = nutritionDocumentFixture(p.dates);
  p.schemaVersion = 'document-week-v3';
  p.documentOverview = documentOverview(doc);
  let accepts = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/accept')) {
      accepts++;
      p.documentPlan = doc;
      p.reviewState = 'accepted';
      p.acceptedAt = '2026-10-05T12:00:00Z';
      saved.onboarded = true;
    } else assert.equal(options.method, 'GET');
    return { status: 200, json: async () => structuredClone(saved) };
  };
  let screen = await mountTraining();
  assert.doesNotMatch(text(screen), /Recommended nutrition targets|2350/);
  assert(!text(screen).includes('Dumbbell squat'));
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.equal(accepts, 1);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'week' });
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(text(screen), /Recommended nutrition targets|2350/);
  assert.equal(p.documentOverview.nutrition.caloriesKcal, 2350);
  assert.equal(accepts, 1);
});

test('nutrition compares consumed values only to the accepted dated version; unknown values and late dates cannot become zero or leak', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { nutritionDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const state = emptyFood(),
    doc = nutritionDocumentFixture(state.dates);
  const target = {
    planId: 'synthetic-plan',
    planRevision: 3,
    schemaVersion: 'document-week-v3',
    acceptedAt: '2026-10-04T12:00:00Z',
    dates: state.dates,
    timeZone: 'UTC',
    nutrition: doc.nutrition,
  };
  let targetMode = 'valid',
    oldReply;
  globalThis.fetch = async (url, options) => {
    url = String(url);
    assert.equal(options.method, 'GET');
    if (url.includes('/training/nutrition')) {
      if (targetMode === 'late')
        return new Promise((resolve) => {
          oldReply = resolve;
        });
      return {
        status: 200,
        json: async () => ({ target: targetMode === 'valid' ? target : null }),
      };
    }
    return { status: 200, json: async () => state };
  };
  state.entries.push({
    id: '99999999-1111-4111-8111-111111111111',
    revision: 1,
    createdAt: '2026-10-04T12:00:00Z',
    updatedAt: '2026-10-04T12:00:00Z',
    deletedAt: null,
    undoUntil: null,
    document: {
      name: 'Unknown snack',
      meal: 'Snack',
      date: foodDay,
      time: null,
      timeZone: 'UTC',
      servings: 1,
      assumptions: [],
      items: [
        {
          name: 'Snack',
          portion: '1 portion',
          quantity: null,
          unit: null,
          nutrients: {
            calories: { value: null, source: 'unknown' },
            protein: { value: null, source: 'unknown' },
            carbs: { value: null, source: 'unknown' },
            fat: { value: null, source: 'unknown' },
          },
        },
      ],
    },
  });
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert(text(screen).includes('/ 2350 kcal'));
  assert.match(renderedTrainingText(screen), /Protein\s*—\s*\/ 140 g/);
  for (const goal of ['/ 140 g', '/ 70 g', '/ 2350 kcal']) {
    const targetLabel = screen.root
      .findAllByType('Text')
      .find((node) => node.props.children === goal);
    assert.equal(targetLabel.props.numberOfLines, 1);
    assert.equal(targetLabel.props.adjustsFontSizeToFit, true);
  }
  assert(!text(screen).includes('accepted plan revision 3')); // Owner removed this verbose status line.
  assert(!text(screen).includes('0 / 2350'));
  targetMode = 'none';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-03');
    await flush();
  });
  assert(!text(screen).includes('/ 2350 kcal'));
  assert(!text(screen).includes('2350'));
  targetMode = 'late';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-02');
    await flush();
  });
  targetMode = 'none';
  await act(async () => press(screen, 'Change diary date'));
  await act(async () => {
    press(screen, '2026-10-01');
    await flush();
  });
  await act(async () => {
    oldReply({ status: 200, json: async () => ({ target }) });
    await flush();
  });
  assert(!text(screen).includes('2350'));
});

const { WeightUnitsProvider, WeightUnitSetting } =
  await import('../src/features/account/WeightUnitPreference.tsx');
const { JournalScreen } = await import('../src/features/journal/JournalScreen.tsx');
const { privateJournalDrafts } = await import('../src/features/journal/journalStorage.ts');
const { WorkoutJournalAction } = await import('../src/features/journal/WorkoutJournalAction.tsx');
test('workout action distinguishes empty, actual input, finished and local partial drafts for the exact account/session', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  let saved = null;
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      planId: j.snapshot.source.planId,
      revision: 1,
      sessions: saved ? [saved] : [],
    }),
  });
  const props = {
    userId: 'alice',
    source: j.snapshot.source,
    accessToken: async () => 'alice-token',
    onOpen() {},
  };
  let screen;
  const mount = async () => {
    await act(async () => {
      screen = TestRenderer.create(React.createElement(WorkoutJournalAction, props));
      await flush();
      await flush();
    });
  };
  await mount();
  assert(input(screen, 'Start workout'));
  await act(async () => screen.unmount());
  saved = { ...j.snapshot.source, journalId: j.id, hasWork: true, finished: false };
  delete saved.planId;
  delete saved.revision;
  await mount();
  assert(input(screen, 'Continue workout'));
  await act(async () => screen.unmount());
  saved.finished = true;
  await mount();
  assert(input(screen, 'View workout'));
  await act(async () => screen.unmount());
  await privateJournalDrafts.write('alice', {
    key: j.id,
    journal: { ...j, document: { ...j.document, outcome: 'completed' } },
    source: j.snapshot.source,
    document: j.document,
    pending: null,
    fields: { partial: '12.' },
    dirty: true,
    savedAt: 1,
  });
  await mount();
  assert(input(screen, 'Continue workout'));
  await act(async () => screen.unmount());
  saved = null;
  props.userId = 'bob';
  await mount();
  assert(input(screen, 'Start workout'));
  t.after(async () => act(async () => screen.unmount()));
});
function journalFixture() {
  const names = ['Dumbbell squat', 'Push-up', 'Easy walk'],
    modes = ['weighted_reps', 'reps', 'completion'];
  const rows = names.map((name, i) => ({
    id: randomUUID(),
    name,
    mode: modes[i],
    groups: [
      { id: randomUUID(), weight: null, sets: null, reps: null, unit: 'lb', removed: false },
    ],
    completed: null,
    removed: false,
  }));
  return {
    id: randomUUID(),
    revision: 1,
    createdAt: '2026-10-04T12:00:00Z',
    updatedAt: '2026-10-04T12:00:00Z',
    snapshot: {
      source: { planId: randomUUID(), revision: 1, date: foodDay, sessionIndex: 1 },
      schemaVersion: 'document-week-v4',
      acceptedAt: '2026-10-04T10:00:00Z',
      timeZone: 'UTC',
      session: { title: 'Practice' },
      fingerprint: 'synthetic',
      workoutMarkdown: null,
      exercises: rows.map((r, i) => ({
        id: r.id,
        position: i,
        name: r.name,
        prescription: [
          '3 × 8 at 40 lb; rest 90 seconds.',
          '2 × 6 reps; rest 45 seconds.',
          'Walk for 20 minutes.',
        ][i],
        mode: r.mode,
      })),
    },
    document: {
      version: 1,
      title: 'Practice',
      performedDate: foodDay,
      timeZone: 'UTC',
      outcome: 'in_progress',
      results: rows,
      notes: '',
    },
  };
}
function journalServer(j) {
  let current = structuredClone(j),
    lost = false,
    receipts = new Map(),
    commands = [];
  globalThis.fetch = async (url, options) => {
    assert(String(url).includes('/workout-journal'));
    if (options.method === 'POST') {
      const cmd = JSON.parse(options.body);
      commands.push(cmd);
      if (receipts.has(cmd.operationId))
        return { status: 200, json: async () => receipts.get(cmd.operationId) };
      if (cmd.expectedRevision !== current.revision)
        return { status: 409, json: async () => ({ code: 'journal_changed' }) };
      current = {
        ...current,
        revision: current.revision + 1,
        document: structuredClone(cmd.document),
      };
      const receipt = { id: cmd.operationId, journalId: current.id, revision: current.revision };
      receipts.set(cmd.operationId, receipt);
      if (lost) {
        lost = false;
        throw Error('response lost');
      }
      return { status: 200, json: async () => receipt };
    }
    return { status: 200, json: async () => structuredClone(current) };
  };
  return {
    commands,
    get current() {
      return current;
    },
    lose() {
      lost = true;
    },
    advance() {
      current.revision++;
    },
  };
}
async function mountJournal(j, extra = {}) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalScreen, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack: () => {},
        journalId: j.id,
        ...extra,
      }),
    );
    await flush();
    await flush();
    await flush();
  });
  return screen;
}
async function journalEdit(screen, label, value) {
  await act(async () => {
    input(screen, label).props.onChangeText(value);
    await flush();
  });
}
test('swaps keep planned details in info and never seed the replacement with prescribed values', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  const fetchJournal = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).endsWith('/progress')) return fetchJournal(url, options);
    return {
      status: 200,
      json: async () => ({
        truncated: false,
        workouts: [
          {
            performedDate: foodDay,
            performedAt: null,
            title: 'Practice',
            run: null,
            results: [
              {
                name: 'Leg press',
                mode: 'weighted_reps',
                basis: 'unspecified',
                sets: [{ sets: 1, reps: 10, weight: 90, unit: 'lb' }],
              },
            ],
          },
        ],
      }),
    };
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Options for Dumbbell squat');
  await weightPress(screen, 'Swap exercise');
  await weightPress(screen, 'Leg press');
  await weightPress(screen, 'Use replacement');
  assert.match(renderedTrainingText(screen), /Swapped from Dumbbell squat/);
  assert.match(await exerciseInfoText(screen, 'Leg press'), /3 × 8 at 40 lb/);
  assert.equal(input(screen, 'Leg press · set 1 · Weight (lb)').props.value, '');
  assert.equal(input(screen, 'Leg press · set 1 · Reps').props.value, '');
  await journalEdit(screen, 'Leg press · set 1 · Weight (lb)', '100');
  await journalEdit(screen, 'Leg press · set 1 · Reps', '9');
  await weightPress(screen, 'Finish session');
  const result = server.current.document.results[0];
  assert.equal(result.name, 'Dumbbell squat');
  assert.deepEqual(result.swap, { name: 'Leg press' });
  assert.deepEqual(
    result.groups.map((g) => [g.weight, g.reps, g.confirmed]),
    [
      [100, 9, true],
      [null, null, false],
      [null, null, false],
    ],
  );
  assert.deepEqual(server.current.snapshot, j.snapshot);
});
test('finished workout corrections move sets or split a superset without reopening or losing notes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  j.document.outcome = 'finished';
  for (const [i, row] of j.document.results.entries()) {
    row.notes = i === 0 ? 'Used the machine' : '';
    Object.assign(row.groups[0], {
      sets: 1,
      confirmed: i < 2,
      reps: i < 2 ? 10 : null,
      weight: i === 0 ? 45 : null,
    });
    if (i < 2) j.snapshot.exercises[i].name = row.name = 'A' + (i + 1) + '. ' + row.name;
  }
  const server = journalServer(j);
  let screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Options for A1. Dumbbell squat');
  await weightPress(screen, 'Swap exercise');
  await journalEdit(screen, 'Replacement exercise', 'Leg press');
  await weightPress(screen, 'Move existing entries');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.outcome, 'finished');
  assert.deepEqual(server.current.document.results[0], {
    ...j.document.results[0],
    swap: { name: 'Leg press' },
  });
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  assert.equal(input(screen, 'Leg press · set 1 · Weight (lb)').props.value, '45');
  await weightPress(screen, 'Edit log');
  await weightPress(screen, 'Options for A2. Push-up');
  await weightPress(screen, 'Swap exercise');
  await journalEdit(screen, 'Replacement exercise', 'Incline push-up');
  await weightPress(screen, 'Keep entries and start new');
  assert.equal(input(screen, 'Incline push-up · set 1 · Reps').props.value, '');
  await journalEdit(screen, 'Incline push-up · set 1 · Reps', '6');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.outcome, 'finished');
  assert.deepEqual(server.current.document.results[1], j.document.results[1]);
  const split = server.current.document.results[2];
  assert.deepEqual(split.swap, { name: 'Incline push-up', from: j.document.results[1].id });
  assert.equal(split.groups[0].reps, 6);
  assert.equal(split.groups[0].confirmed, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  const card = screen.root.findByProps({ testID: 'Superset card' });
  assert.equal(input({ root: card }, 'Incline push-up · set 1 · Reps').props.value, '6');
  assert.equal(input({ root: card }, 'A2. Push-up · set 1 · Reps').props.value, '10');
  assert.equal(input({ root: card }, 'Leg press · set 1 · Weight (lb)').props.value, '45');
  assert.deepEqual(server.current.snapshot, j.snapshot);
});
test('run-only journal uses Account distance units, keeps the date and stored run stable, and drops redundant completion', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { DistanceUnitsProvider, DistanceUnitSetting } =
    await import('../src/features/account/DistanceUnitPreference.tsx');
  const { distancePreferenceCache } =
    await import('../src/features/account/productDraftStorage.ts');
  const j = journalFixture();
  j.document.title = 'Easy run';
  j.document.performedAt = '2026-10-05T02:30:00.000Z';
  j.document.timeZone = 'America/New_York';
  j.snapshot.workoutMarkdown = 'Keep the effort easy.';
  j.snapshot.exercises = [
    {
      ...j.snapshot.exercises[2],
      name: 'Easy run',
      prescription: '2 miles. Keep the effort easy.',
    },
  ];
  j.document.results = [{ ...j.document.results[2], name: 'Easy run', completed: false }];
  j.document.run = { distance: 2, unit: 'mi', elapsedSeconds: 1200, recorded: false };
  j.document.version = 2;
  j.document.results[0].notes = '';
  j.document.results[0].groups[0].confirmed = false;
  const server = journalServer(j);
  const originalZone = Intl.DateTimeFormat.prototype.resolvedOptions;
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...originalZone.call(this), timeZone: 'Asia/Tokyo' };
  });
  let screen;
  function Show({ settings = false }) {
    return React.createElement(
      DistanceUnitsProvider,
      { key: 'alice', userId: 'alice' },
      settings
        ? React.createElement(DistanceUnitSetting)
        : React.createElement(JournalScreen, {
            userId: 'alice',
            journalId: j.id,
            accessToken: async () => 'alice-token',
            onBack: () => {},
          }),
    );
  }
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Show, { settings: true }));
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Kilometers (km)');
    await flush();
  });
  assert.equal(await distancePreferenceCache.read('alice'), 'km');
  assert.equal(await distancePreferenceCache.read('bob'), null);
  await act(async () => {
    screen.update(React.createElement(Show));
    await flush();
    await flush();
  });
  const date = input(screen, 'Performed date (YYYY-MM-DD)');
  assert.equal(date.props.value, '2026-10-05');
  assert.equal(input(screen, 'Run distance in kilometers').props.value, '3.219');
  assert.match(renderedTrainingText(screen), /Average pace 6:13 \/km/);
  assert.match(renderedTrainingText(screen), /Easy run\nⓘ\nTarget · 3\.219 km\nPerformed date/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Completed Easy run' }).length, 0);
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Run summary|Session details|Performed time zone|Saved outcome/,
  );
  const info = await exerciseInfoText(screen, 'Easy run');
  assert.match(info, /Keep the effort easy/);
  assert.match(info, /Previously marked incomplete/);
  assert.equal(server.commands.length, 0);
  await journalEdit(screen, 'Elapsed minutes', '21');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.deepEqual(server.current.document.run, {
    distance: 2,
    unit: 'mi',
    elapsedSeconds: 1260,
    recorded: true,
  });
  assert.equal(server.current.document.performedDate, '2026-10-04');
  assert.equal(server.current.document.results[0].completed, false);
  assert.equal(server.current.document.performedAt, j.document.performedAt);
  assert.match(renderedTrainingText(screen), /3\.219 km · 21:00 · 6:31 \/km/);
  assert.match(renderedTrainingText(screen), /Target · 3\.219 km/);
  await weightPress(screen, 'Edit log');
  assert.equal(server.commands.length, 1);
  await journalEdit(screen, 'Elapsed minutes', '22');
  await weightPress(screen, 'Save changes');
  assert.equal(server.current.document.run.elapsedSeconds, 1320);
  assert.equal(server.current.document.run.recorded, true);
  assert.equal(server.current.document.outcome, 'finished');
  await weightPress(screen, 'Edit log');
  assert.match(renderedTrainingText(screen), /Target · 3\.219 km/);
  assert.equal(input(screen, 'Run distance in kilometers').props.value, '3.219');
});

test('workout history localizes UTC instants while keeping manually selected days stable', async (t) => {
  const { JournalHistory } = await import('../src/features/journal/JournalScreen.tsx');
  globalThis.__fitquestSecure.clear();
  const options = Intl.DateTimeFormat.prototype.resolvedOptions;
  let zone = 'America/New_York';
  t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () {
    return { ...options.call(this), timeZone: zone };
  });
  let reads = 0;
  const instant = '2026-10-05T02:30:00.000Z';
  globalThis.fetch = async (url, request) => {
    assert.equal(request.method, 'GET');
    if (!String(url).includes('/workout-journal')) return { status: 200, json: async () => ({}) };
    reads++;
    const entry = {
      performedDate: '2026-10-04',
      revision: 1,
      outcome: 'finished',
      updatedAt: instant,
    };
    return {
      status: 200,
      json: async () => ({
        items: [
          { ...entry, id: randomUUID(), title: 'Automatic run', performedAt: instant },
          { ...entry, id: randomUUID(), title: 'Manual day' },
        ],
        nextOffset: null,
      }),
    };
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalHistory, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.ok(input(screen, 'Open Automatic run · 2026-10-04'));
  zone = 'Asia/Tokyo';
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.ok(input(screen, 'Open Automatic run · 2026-10-05'));
  assert.ok(input(screen, 'Open Manual day · 2026-10-04'));
  assert.equal(reads, 1);
});

test('mixed run journal keeps strength, band walks and manually added activity controls', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.title = 'Trail run + strength';
  j.document.results[2].name = j.snapshot.exercises[2].name = 'Lateral band walks';
  const run = { ...j.document.results[2], id: randomUUID(), name: 'Walk/jog intervals' };
  j.document.results.push(run);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: run.id,
    name: run.name,
    prescription: '6 rounds: run 2 minutes, walk 1 minute.',
  });
  const cooldown = { ...run, id: randomUUID(), name: 'Cool-down jog' };
  j.document.results.push(cooldown);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: cooldown.id,
    name: cooldown.name,
    prescription: 'Jog easy for 8 minutes.',
  });
  const untimed = { ...run, id: randomUUID(), name: 'Recovery jog' };
  j.document.results.push(untimed);
  j.snapshot.exercises.push({
    ...j.snapshot.exercises[2],
    id: untimed.id,
    name: untimed.name,
    prescription: 'Jog very gently until breathing settles.',
  });
  const server = journalServer(j);
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Run distance in miles').props.value, '');
  assert.match(
    renderedTrainingText(screen),
    /Run summary\nWalk\/jog intervals\nTarget · 6 × \(2 min run \+ 1 min walk\)\nCool-down jog\nTarget · 8 min\nDistance/,
  );
  assert.equal(server.commands.length, 0);
  assert.ok(input(screen, 'Dumbbell squat · set 1 · Weight (lb)'));
  assert.ok(input(screen, 'Completed Lateral band walks'));
  assert.doesNotMatch(renderedTrainingText(screen), /Recovery jog|Jog very gently/);
  assert.match(await exerciseInfoText(screen, j.document.title), /Jog very gently/);
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Completed Walk/jog intervals' }).length,
    0,
  );
  await act(async () => press(screen, 'Add activity'));
  await journalEdit(screen, 'Activity name', 'Run');
  await act(async () => press(screen, 'Add named activity'));
  assert.ok(input(screen, 'Options for Run'));
  assert.equal(renderedTrainingText(screen).match(/Target ·/g).length, 2);
});

test('workout and journal cards summarize explicit objective doses and preserve full prescriptions in info', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  const commonHint = { version: 1, setCount: null, reps: null, load: null, description: null };
  const examples = [
    {
      exercise: 'Long easy run',
      prescription: 'Run 2 miles at conversational pace, no fast finishing.',
      expected: '2 miles',
      logging: { ...commonHint, setCount: 1 },
    },
    {
      exercise: 'Recovery jog',
      prescription: '2 easy miles. Keep the stride relaxed.',
      expected: '2 miles',
    },
    {
      exercise: 'Front plank',
      prescription: '3 × 30–45 s; rest 60 seconds and keep ribs down.',
      expected: '3 × 30–45 sec',
    },
    {
      exercise: 'Side plank',
      prescription: '3 sets of 30–45 seconds per side, rest as needed.',
      expected: '3 × 30–45 sec per side',
    },
    {
      exercise: 'Crab reach',
      prescription: '2 rounds of 5–8 per side; pause 2 seconds at each reach.',
      expected: '2 × 5–8 per side',
    },
    {
      exercise: 'Run / walk intervals',
      prescription: '6 rounds: run 200 m at RPE 7, then walk 100 m for recovery.',
      expected: '6 × 200 m',
      runTarget: '6 × (200 m run + 100 m walk)',
    },
    {
      exercise: 'Loaded carry',
      prescription: '3 × 20 meters. Walk tall.',
      expected: '3 × 20 meters · 25 lbs per dumbbell',
      logging: {
        ...commonHint,
        setCount: 3,
        reps: { min: 20, max: 20 },
        load: { min: 25, max: 25, unit: 'lb', basis: 'per_dumbbell' },
      },
    },
    {
      exercise: 'Split squat',
      prescription: '3 × 8 per side; rest 30 sec between sides.',
      expected: '3 × 8 per side',
      loggingMode: 'reps',
      logging: { ...commonHint, setCount: 3, reps: { min: 8, max: 8 } },
    },
    {
      exercise: 'Tempo work',
      prescription: '10 min/mile if comfortable. Rest 90 seconds afterward.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Balance practice',
      prescription: '10–20 min · Practice gentle reaches with control.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Steady walk',
      prescription: 'Minutes 10–20: Walk 2 km, then stretch.',
      expected: '1.243 mi',
    },
    {
      exercise: 'Easy trail run',
      prescription: 'Run easy for 2 miles. Walk hills if needed.',
      expected: '2 miles',
    },
    { exercise: 'Box squat', prescription: '3 × 8', expected: '3 × 8' },
    { exercise: 'Bird dog', prescription: '3 sets of 10; hold steady.', expected: '3 × 10' },
    {
      exercise: 'Farmer hold',
      prescription: 'Hold for 30 sec.',
      expected: '3 × 30 sec',
      logging: { ...commonHint, setCount: 3 },
    },
    {
      exercise: 'Quick feet',
      prescription: '3 × 30 sec work, 15 sec rest.',
      expected: '3 × 30 sec',
    },
    {
      exercise: 'Rest break',
      prescription: '60 sec rest before starting.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Cadence practice',
      prescription: '3 × 8 km/h while relaxed.',
      expected: 'See exercise details',
    },
    {
      exercise: 'Long ride',
      prescription: '1 hour 10 minutes on rolling roads.',
      expected: '1 hr 10 min',
    },
  ];
  const rows = examples.map(({ expected, runTarget, ...row }) => ({
    loggingMode: 'completion',
    ...row,
  }));
  let workout;
  await act(async () => {
    workout = TestRenderer.create(
      React.createElement(WorkoutContent, { session: { exercises: rows } }),
    );
  });
  t.after(async () => act(async () => workout.unmount()));
  const j = journalFixture();
  j.snapshot.exercises = rows.map((row, position) => ({
    id: randomUUID(),
    position,
    name: row.exercise,
    prescription: row.prescription,
    mode: row.loggingMode,
    ...(row.logging ? { logging: row.logging } : {}),
  }));
  j.document.results = j.snapshot.exercises.map((row) => ({
    id: row.id,
    name: row.name,
    mode: row.mode,
    groups: [{ ...j.document.results[0].groups[0], id: randomUUID() }],
    completed: null,
    removed: false,
  }));
  const server = journalServer(j);
  const journal = await mountJournal(j);
  t.after(async () => act(async () => journal.unmount()));
  const runNames = new Set([
    'Long easy run',
    'Recovery jog',
    'Run / walk intervals',
    'Easy trail run',
  ]);
  for (const screen of [workout, journal]) {
    const visible = renderedTrainingText(screen);
    for (const { exercise, prescription, expected, runTarget } of examples) {
      const cardLines = visible.split('\n');
      const start = cardLines.indexOf(exercise);
      const dose =
        screen === journal && runNames.has(exercise)
          ? `Target · ${runTarget ?? expected}`
          : expected;
      assert(start >= 0, exercise);
      assert(cardLines.slice(start + 1, start + 5).includes(dose), `${exercise}: ${dose}`);
      if (prescription !== expected) assert(!visible.includes(prescription));
    }
    for (const scenario of [examples[2], examples[8]]) {
      assert((await exerciseInfoText(screen, scenario.exercise)).includes(scenario.prescription));
    }
    for (const scenario of [examples[0], examples[5]]) {
      assert(
        (
          await exerciseInfoText(screen, screen === journal ? j.document.title : scenario.exercise)
        ).includes(scenario.prescription),
      );
    }
  }
  assert.equal(server.commands.length, 0);
});

test('explicit adjacent supersets each share a card in workout and journal while keeping independent set tables', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  const j = journalFixture();
  const names = [
    'A1. Dumbbell squat',
    'A2) Dumbbell press',
    'B1: Cable row',
    'B2 · Cable curl',
    'C1. Step-up',
  ];
  const prescriptions = [
    '3 × 8 at 40 lb',
    '2 × 10 at 20 lb',
    '2 × 12 at 30 lb',
    '2 × 12 at 10 lb',
    '2 × 8',
  ];
  const rows = names.map((name, position) => ({
    id: randomUUID(),
    position,
    name,
    prescription: prescriptions[position],
    mode: 'weighted_reps',
  }));
  j.snapshot.exercises = rows;
  j.document.results = rows.map(({ id, name, mode }) => ({
    ...structuredClone(j.document.results[0]),
    id,
    name,
    mode,
  }));
  const server = journalServer(j);
  let workout;
  await act(async () => {
    workout = TestRenderer.create(
      React.createElement(WorkoutContent, {
        session: {
          exercises: rows.map(({ name, prescription, mode }) => ({
            exercise: name,
            prescription,
            loggingMode: mode,
          })),
        },
      }),
    );
  });
  const journal = await mountJournal(j);
  t.after(async () =>
    act(async () => {
      workout.unmount();
      journal.unmount();
    }),
  );
  for (const screen of [workout, journal]) {
    const cards = screen.root.findAllByProps({ testID: 'Superset card' });
    assert.equal(cards.length, 2);
    const cardText = (card) =>
      card
        .findAllByType('Text')
        .map((node) => node.props.children)
        .flat()
        .join(' ');
    assert.match(cardText(cards[0]), /Superset A.*A1 · Dumbbell squat.*A2 · Dumbbell press/);
    assert.match(cardText(cards[1]), /Superset B.*B1 · Cable row.*B2 · Cable curl/);
    assert.match(renderedTrainingText(screen), /C1. Step-up/);
  }
  const [card] = journal.root.findAllByProps({ testID: 'Superset card' });
  assert.ok(input({ root: card }, `${names[0]} · set 3 · Reps`));
  assert.ok(input({ root: card }, `${names[1]} · set 2 · Weight (lb)`));
  assert.equal(server.commands.length, 0);
  await journalEdit(journal, `${names[0]} · set 1 · Reps`, '7');
  await journalEdit(journal, `${names[1]} · set 1 · Weight (lb)`, '25');
  await act(async () => {
    press(journal, 'Finish session');
    await flush();
    await flush();
  });
  const [squat, pressResult] = server.current.document.results;
  assert.equal(squat.id, rows[0].id);
  assert.equal(pressResult.id, rows[1].id);
  assert.deepEqual(
    squat.groups.map(({ reps, weight }) => [reps, weight]),
    [
      [7, 40],
      [8, 40],
      [8, 40],
    ],
  );
  assert.deepEqual(
    pressResult.groups.map(({ reps, weight }) => [reps, weight]),
    [
      [10, 25],
      [10, 20],
    ],
  );
});

test('saved superset logs independent sets through autosave, reopen and Finish while retaining original completion', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const original = j.document.results[0],
    snapshot = j.snapshot.exercises[0];
  original.name = snapshot.name = '10–20 min · Superset A — row + press';
  original.mode = snapshot.mode = 'completion';
  original.completed = true;
  snapshot.prescription =
    '2 rounds: 10 rows per side at 15 lb, then 8 presses at 10 lb. Tip: brace gently.';
  const server = journalServer(j);
  let screen = await mountJournal(j);
  assert.doesNotMatch(renderedTrainingText(screen), /10–20 min|brace gently/);
  assert.match(await exerciseInfoText(screen, original.name), /brace gently/);
  await act(async () => press(screen, 'Log individual exercises'));
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: `Completed ${original.name}` }).length,
    0,
  );
  await act(async () => press(screen, `Add notes for ${original.name}`));
  await journalEdit(screen, `Notes for ${original.name}`, 'Saved original note');
  await act(async () => press(screen, `Options for ${original.name}`));
  await act(async () => press(screen, `${original.name}: Weight and reps`));
  assert.equal(input(screen, `${original.name} · set 1 · Reps`).props.value, '');
  assert.equal(input(screen, `Notes for ${original.name}`).props.value, 'Saved original note');
  await act(async () => press(screen, `Options for ${original.name}`));
  await act(async () => press(screen, `${original.name}: Completion only`));
  const row = 'Superset 1 · 1 · row',
    pressName = 'Superset 1 · 2 · press';
  const [card] = screen.root.findAllByProps({ testID: 'Superset card' });
  assert.ok(input({ root: card }, `${row} · set 1 · Reps`));
  assert.ok(input({ root: card }, `${pressName} · set 1 · Weight (lb)`));
  assert.equal(input(screen, `${row} · set 2 · Weight (lb)`).props.value, '15');
  assert.equal(input(screen, `${pressName} · set 2 · Weight (lb)`).props.value, '10');
  await journalEdit(screen, `${row} · set 1 · Reps`, '9');
  await journalEdit(screen, `${pressName} · set 1 · Weight (lb)`, '12');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  const saved = server.current.document.results.filter((r) => r.name.startsWith('Superset 1 ·'));
  assert.equal(saved.length, 2);
  assert.equal(saved[0].groups[0].weight, null);
  assert.equal(saved[1].groups[0].reps, null);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Log individual exercises' }).length,
    0,
  );
  assert.equal(input(screen, `${row} · set 1 · Reps`).props.value, '9');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  const finished = server.current.document.results;
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(finished.find((r) => r.id === original.id).completed, true);
  assert.equal(finished.find((r) => r.id === original.id).notes, 'Saved original note');
  assert.deepEqual(
    finished.filter((r) => saved.some((row) => row.id === r.id)).map((r) => r.groups[0].weight),
    [15, 12],
  );
  assert.deepEqual(server.current.snapshot, j.snapshot);
});

test('ambiguous saved superset opens an inline blank strength editor and never treats minutes as reps', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.results[0].name = j.snapshot.exercises[0].name = 'Mixed superset (10–20 min)';
  j.document.results[0].mode = j.snapshot.exercises[0].mode = 'completion';
  j.snapshot.exercises[0].prescription = '3 rounds: 2 minutes movement then 3 minutes rest.';
  const server = journalServer(j);
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(renderedTrainingText(screen), /10–20 min|3 minutes rest/);
  await act(async () => press(screen, 'Log individual exercises'));
  await journalEdit(screen, 'Exercise name', 'Example lift');
  await act(async () => press(screen, 'Add strength exercise'));
  assert.match(renderedTrainingText(screen), /Example lift\n[\s\S]*No target set/);
  assert.equal(input(screen, 'Example lift · set 1 · Reps').props.value, '');
  assert.equal(input(screen, 'Example lift · set 1 · Weight (lb)').props.value, '');
  assert.equal(server.commands.length, 0);
});

test('journal uses blue editable recommendations, compact set controls and Finish recording without confirmation checkboxes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  assert(!text(screen).includes('Push-up · set 1 · Weight'));
  assert.equal(server.commands.length, 0);
  for (const [field, value] of [
    ['Weight (lb)', '0'],
    ['Reps', '8'],
  ])
    await journalEdit(screen, 'Dumbbell squat · set 1 · ' + field, value);
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  for (const [field, value] of [
    ['Weight (lb)', '35'],
    ['Reps', '6'],
  ])
    await journalEdit(screen, 'Dumbbell squat · set 4 · ' + field, value);
  await act(async () => press(screen, 'Options for Dumbbell squat'));
  await act(async () => press(screen, 'Dumbbell squat: Completion only'));
  assert(input(screen, 'Completed Dumbbell squat'));
  await act(async () => press(screen, 'Options for Dumbbell squat'));
  await act(async () => press(screen, 'Dumbbell squat: Weight and reps'));
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 4 · Reps').props.value, '6');
  await journalEdit(
    screen,
    'Notes for your coach · Optional',
    'Changed final set. Synthetic note.',
  );
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '0');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 0);
  assert.equal(server.current.document.results[0].groups[3].reps, 6);
  assert.equal(server.current.document.results[0].groups[1].confirmed, true);
  assert.equal(server.current.document.results[0].groups[1].weight, 40);
  assert.equal(server.current.document.results[1].groups[0].reps, 6);
  assert.equal(server.current.document.results[2].completed, null);
});
test('saved nullable hints prefill blue editable ranges, seed v2 rows and keep prescription text exclusively in the popup', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  for (const r of j.document.results) {
    r.notes = '';
    for (const g of r.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const prescription = 'Sets: 3; Reps: 8–12; Load: 20 lb per hand; rest 60 seconds.';
  Object.assign(j.snapshot.exercises[0], {
    prescription,
    logging: { version: 1, setCount: null, reps: null, load: null, description: null },
  });
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8–12');
  const weight = input(screen, 'Dumbbell squat · set 1 · Per hand (lb)');
  assert.equal(weight.props.value, '20');
  assert.equal(weight.props.editable, true);
  assert.equal(weight.props.selectTextOnFocus, true);
  const { colors } = await import('../src/components/Design.tsx');
  assert(weight.props.style.some((s) => s?.color === colors.action));
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Confirm set 1 for Dumbbell squat' }).length,
    0,
  );
  assert(!renderedTrainingText(screen).includes(prescription));
  assert((await exerciseInfoText(screen, 'Dumbbell squat')).includes(prescription));
  assert(!renderedTrainingText(screen).includes(prescription));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Per hand (lb)', '25');
  assert.equal(
    input(screen, 'Dumbbell squat · set 1 · Per hand (lb)').props.selectTextOnFocus,
    false,
  );
  assert.equal(server.commands.length, 0);
});
test('Finish retains recommended ranges until specific values or deliberate blanks resolve them, without inventing unknown load', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.snapshot.exercises[0].prescription = '3 sets of 8–10 reps; RPE 7.';
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '8–10');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.match(text(screen), /Finish pending/);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Reps', '9');
  await journalEdit(screen, 'Dumbbell squat · set 2 · Reps', '');
  await act(async () => {
    press(screen, 'Subtract set for Dumbbell squat');
    await flush();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  const groups = server.current.document.results[0].groups;
  assert.equal(groups[0].reps, 9);
  assert.equal(groups[0].weight, null);
  assert.equal(groups[0].confirmed, true);
  assert.equal(groups[1].reps, null);
  assert.equal(groups[1].confirmed, false);
  assert(groups[2].removed);
});
test('finished journal edits stay local until Save, and Cancel restores the whole log', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  const server = journalServer(j);
  let screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Finish session');
  const saved = structuredClone(server.current.document);
  const hidden = [
    'Reopen session',
    'Add activity',
    'Add notes for Dumbbell squat',
    'Options for Dumbbell squat',
    'Add set for Dumbbell squat',
    'Subtract set for Dumbbell squat',
    'Save changes',
    'Cancel',
  ];
  for (const accessibilityLabel of hidden)
    assert.equal(screen.root.findAllByProps({ accessibilityLabel }).length, 0, accessibilityLabel);
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '50');
  await weightPress(screen, 'Add set for Dumbbell squat');
  await weightPress(screen, 'Add notes for Dumbbell squat');
  await journalEdit(screen, 'Notes for Dumbbell squat', 'A correction');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    for (const listener of globalThis.__fitquestAppStateListeners) listener('background');
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.editable, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '50');
  await weightPress(screen, 'Cancel');
  assert.equal(server.commands.length, 1);
  assert.deepEqual(server.current.document, saved);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.doesNotMatch(renderedTrainingText(screen), /A correction/);
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '55');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Another correction');
  await weightPress(screen, 'Save changes');
  assert.equal(server.commands.length, 2);
  assert.equal(server.current.document.results[0].groups[0].weight, 55);
  assert.equal(server.current.document.results[0].groups.length, 3);
  assert.equal(server.current.document.notes, 'Another correction');
  assert.equal(server.current.document.outcome, 'finished');
  assert.ok(input(screen, 'Edit log'));
});
test('editing a finished recorded set updates its actual values without a confirmation checkbox', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Edit log'));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '25');
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].weight, 25);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
});
test('clearing a recommended value survives idle save, relaunch and Finish without restoring the recommendation', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep deliberate blank');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  assert.equal(server.current.document.results[0].groups[0].reps, 8);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '');
});
test('clearing all values on a finished set removes its actual report without row unit controls', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  await act(async () => press(screen, 'Edit log'));
  assert(
    !screen.root.findAllByProps({
      accessibilityLabel: 'Change weight unit for Dumbbell squat set 1',
    }).length,
  );
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.results[0].groups[0].unit, 'lb');
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Reps', '');
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  const g = server.current.document.results[0].groups[0];
  assert.equal(g.weight, null);
  assert.equal(g.reps, null);
  assert.equal(g.confirmed, false);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
});
test('editing a finished old one-row log keeps the actuals blank and preserves the outcome', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture();
  j.document.version = 2;
  j.document.outcome = 'finished';
  for (const r of j.document.results) {
    r.notes = '';
    for (const g of r.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Dumbbell squat · set 3 · Reps' }).length,
    0,
  );
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
  await weightPress(screen, 'Edit log');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '');
  assert.equal(server.commands.length, 0);
  assert.equal(server.current.document.outcome, 'finished');
  assert(server.current.document.results[0].groups.every((g) => !g.confirmed));
});
test('journal exercise notes expand on request, restore automatically and save with sets; info popup retains the full source', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Notes for Dumbbell squat' }).length,
    0,
  );
  await act(async () => press(screen, 'Add notes for Dumbbell squat'));
  await journalEdit(
    screen,
    'Notes for Dumbbell squat',
    'Synthetic technique note; not proof of performed sets.',
  );
  await act(async () => press(screen, 'Information for Dumbbell squat'));
  let popup = screen.root.findAllByType('Modal').find((n) => n.props.visible);
  assert(popup);
  assert.equal(popup.props.transparent, true);
  assert.match(text(screen), /3 × 8 at 40 lb; rest 90 seconds/);
  await act(async () => popup.props.onRequestClose());
  assert(!screen.root.findAllByType('Modal').some((n) => n.props.visible));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(
    server.current.document.results[0].notes,
    'Synthetic technique note; not proof of performed sets.',
  );
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  await act(async () => screen.unmount());
  screen = await mountJournal(server.current);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    input(screen, 'Notes for Dumbbell squat').props.value,
    'Synthetic technique note; not proof of performed sets.',
  );
});
test('journal lost responses retain the same pending operation; conflicts require explicit reapply without losing corrections', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep this correction');
  server.lose();
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
  });
  assert(input(screen, 'Retry saved request'));
  const op = server.commands[0].operationId;
  await act(async () => screen.unmount());
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  // Relaunch makes one bounded reconciliation attempt with the same operation.
  assert.equal(server.commands[1].operationId, op);
  assert.equal(server.current.revision, 2);
  await journalEdit(screen, 'Notes for your coach · Optional', 'New local correction');
  server.advance();
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert(input(screen, 'Keep my edits on this version'));
  assert.equal(
    input(screen, 'Notes for your coach · Optional').props.value,
    'New local correction',
  );
  await act(async () => press(screen, 'Keep my edits on this version'));
  await act(async () => {
    press(screen, 'Save changes');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.notes, 'New local correction');
  assert.equal(server.current.revision, 4);
});
test('journal rapid raw edits restore by semantic source after navigation, including incomplete numbers', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await act(async () => {
    input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.onChangeText('12.');
    input(screen, 'Dumbbell squat · set 1 · Reps').props.onChangeText('8');
    input(screen, 'Notes for your coach · Optional').props.onChangeText('Immediately leaving');
    screen.unmount();
    await flush();
  });
  const s = j.snapshot.source;
  screen = await mountJournal(j, {
    journalId: undefined,
    source: { date: s.date, sessionIndex: s.sessionIndex, revision: s.revision, planId: s.planId },
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Reps').props.value, '8');
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Immediately leaving');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 1);
  assert.equal(server.current.document.results[0].groups[0].weight, null);
  assert.equal(server.current.document.results[0].groups[0].confirmed, false);
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
});
test('journal idle autosave keeps newer edits editable while the first response is delayed', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let release,
    started = false;
  const gate = new Promise((r) => {
    release = r;
  });
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST' && !started) {
      started = true;
      await gate;
    }
    return base(url, options);
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'First');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(started, true);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.editable, true);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Newer edit');
  await act(async () => {
    release();
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Newer edit');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.notes, 'Newer edit');
  assert.equal(server.commands.length, 2);
  assert.equal(server.commands[1].expectedRevision, 2);
});
test('journal Finish queues the latest edits behind an in-flight autosave and records visible exact recommendations', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let release,
    held = false;
  const gate = new Promise((r) => (release = r));
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST' && !held) {
      held = true;
      await gate;
    }
    return base(url, options);
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'Earlier note');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert(held);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Latest note before Finish');
  await act(async () => press(screen, 'Finish session'));
  assert.match(text(screen), /Finish pending/);
  await act(async () => {
    release();
    await flush();
    await flush();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.notes, 'Latest note before Finish');
  assert.equal(server.commands.length, 2);
  assert.equal(server.commands[1].expectedRevision, 2);
  assert.equal(server.current.document.results[0].groups[0].weight, 40);
  assert.equal(server.current.document.results[0].groups[0].reps, 8);
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
  assert.equal(server.current.document.results[1].groups[0].weight, null);
  assert.equal(server.current.document.results[1].groups[0].reps, 6);
  assert.equal(server.current.document.results[2].completed, null);
});
test('journal offline Finish remains durable and distinct until the same operation is acknowledged on relaunch', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let offline = true;
  globalThis.fetch = async (url, options) => {
    if (offline && options.method === 'POST') throw Error('synthetic offline');
    return base(url, options);
  };
  let screen = await mountJournal(j);
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.match(text(screen), /Finish pending/);
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert.equal(stored.finishRequested, true);
  assert.equal(stored.pending.document.outcome, 'finished');
  const operation = stored.pending.operationId;
  await act(async () => screen.unmount());
  offline = false;
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.commands[0].operationId, operation);
  assert(!text(screen).includes('Finish pending'));
});
test('journal Finish preserves invalid raw text locally, saves valid notes, then finishes only after correction', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Valid note while typing');
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'in_progress');
  assert.equal(server.current.document.notes, 'Valid note while typing');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '12.');
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.5');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[0].confirmed, true);
});
test('journal relaunch replays the original operation and then syncs newer already-durable notes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let offline = true;
  globalThis.fetch = async (url, options) => {
    if (offline && options.method === 'POST') throw Error('synthetic offline');
    return base(url, options);
  };
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Earlier pending note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  await journalEdit(screen, 'Notes for your coach · Optional', 'Newer already-durable note');
  const original = (await privateJournalDrafts.list('alice'))[0].pending.operationId;
  await act(async () => screen.unmount());
  offline = false;
  screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(
    input(screen, 'Notes for your coach · Optional').props.value,
    'Newer already-durable note',
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
    await flush();
  });
  assert.equal(server.commands[0].operationId, original);
  assert.equal(server.commands[0].document.notes, 'Earlier pending note');
  assert.equal(server.current.document.notes, 'Newer already-durable note');
  assert.equal(server.commands[1].expectedRevision, 2);
});
test('journal detects a newer remote revision after its save receipt without replacing retained edits', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let raced = false;
  globalThis.fetch = async (url, options) => {
    const response = await base(url, options);
    if (options.method === 'POST' && !raced) {
      raced = true;
      server.advance();
    }
    return response;
  };
  const screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await journalEdit(screen, 'Notes for your coach · Optional', 'My retained note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.match(text(screen), /changed elsewhere after your save/);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'My retained note');
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert(stored.conflicted);
  assert.equal(stored.pending, null);
  await act(async () => {
    press(screen, 'Keep my edits on this version');
    await flush();
  });
  await journalEdit(screen, 'Notes for your coach · Optional', 'Reviewed retained note');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.at(-1).expectedRevision, server.current.revision - 1);
  assert.equal(server.current.document.notes, 'Reviewed retained note');
});
test('journal session expiry retains pending raw edits only for the original account', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    base = globalThis.fetch;
  let ended = 0;
  globalThis.fetch = async (url, options) =>
    options.method === 'POST'
      ? { status: 401, json: async () => ({ code: 'session_ended' }) }
      : base(url, options);
  let screen = await mountJournal(j, { onSessionEnded: () => ended++ });
  await journalEdit(screen, 'Dumbbell squat · set 1 · Weight (lb)', '12.');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Private original-account note');
  await act(async () => {
    press(screen, 'Save workout');
    await flush();
    await flush();
  });
  assert.equal(ended, 1);
  const stored = (await privateJournalDrafts.list('alice'))[0];
  assert(stored.pending);
  assert(Object.values(stored.fields).includes('12.'));
  await act(async () => screen.unmount());
  globalThis.fetch = base;
  screen = await mountJournal(j, { userId: 'bob', accessToken: async () => 'bob-token' });
  t.after(async () => act(async () => screen.unmount()));
  assert.doesNotMatch(text(screen), /Private original-account note/);
  assert.equal(server.commands.length, 0);
  assert.equal(
    (await privateJournalDrafts.list('alice'))[0].pending.operationId,
    stored.pending.operationId,
  );
});
test('journal unchanged opening and reverted edits do not make cloud saves', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
  await journalEdit(screen, 'Notes for your coach · Optional', 'Temporary');
  await journalEdit(screen, 'Notes for your coach · Optional', '');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
});
test('journal subtraction preserves incomplete input for Undo without blocking an otherwise valid Finish', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j);
  let screen = await mountJournal(j);
  await journalEdit(screen, 'Dumbbell squat · set 3 · Weight (lb)', '12.');
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
    await flush();
  });
  assert.equal(server.current.document.outcome, 'finished');
  assert.equal(server.current.document.results[0].groups[2].removed, true);
  await act(async () => screen.unmount());
  screen = await mountJournal(server.current);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Edit log'));
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Weight (lb)').props.value, '12.');
});
test('journal local storage failure is actionable and does not claim Saved or dispatch cloud work', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => {
    globalThis.__fitquestSecureFailure = false;
    await act(async () => screen.unmount());
  });
  globalThis.__fitquestSecureFailure = true;
  await journalEdit(screen, 'Notes for your coach · Optional', 'Keep this in memory');
  assert.match(text(screen), /Could not save this device draft/);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await flush();
  });
  assert.equal(server.commands.length, 0);
  assert.equal(input(screen, 'Notes for your coach · Optional').props.value, 'Keep this in memory');
});
test('journal drafts survive onboarding cleanup, remain account scoped, support larger snapshots and do not expire', async () => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    d = {
      key: j.id,
      journal: j,
      document: j.document,
      source: j.snapshot.source,
      pending: null,
      fields: {},
      dirty: true,
      savedAt: 1,
    };
  await privateJournalDrafts.write('alice', d);
  await privateDrafts.clear('alice');
  assert.deepEqual(await privateJournalDrafts.read('alice', j.id), d);
  assert.deepEqual(await privateJournalDrafts.list('bob'), []);
  const expanded = { ...d, fields: { large: 'x'.repeat(51000) } };
  await privateJournalDrafts.write('alice', expanded);
  assert.equal((await privateJournalDrafts.read('alice', j.id)).fields.large.length, 51000);
});
test('journal history is reachable from account before onboarding without generation', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const state = trainingState();
  state.plans = [];
  state.onboarded = false;
  let journalReads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/workout-journal')) {
      journalReads++;
      return { status: 200, json: async () => ({ items: [], nextOffset: null }) };
    }
    return {
      status: 200,
      json: async () => (url.endsWith('/profile') ? { profile: payload } : state),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Workout history');
    await flush();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Workout history/);
  assert(input(screen, 'Record unplanned workout'));
  assert.equal(journalReads, 1);
});

const { BodyWeight } = await import('../src/features/weight/BodyWeight.tsx');
const { privateWeightDrafts } = await import('../src/features/weight/weightStorage.ts');
test('Progress suggests plan activities, charts recorded results and keeps account-specific pins and hidden rows', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { journalDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState('accepted');
  const p = saved.plans[0];
  const doc = journalDocumentFixture(p.dates);
  const session = doc.days[0].sessions[0];
  session.title = 'Long easy run';
  session.exercises = [
    {
      exercise: 'A1. Dumbbell press',
      loggingMode: 'weighted_reps',
      prescription: '3 × 8 at 20 lb per hand',
    },
    { exercise: 'Front plank', loggingMode: 'completion', prescription: '3 × 30 sec' },
    { exercise: 'Cable row', loggingMode: 'weighted_reps', prescription: '3 × 8' },
  ];
  Object.assign(p, {
    schemaVersion: 'document-week-v4',
    documentPlan: doc,
    documentOverview: documentOverview(doc),
  });
  const result = {
    name: 'A2. Dumbbell press',
    mode: 'weighted_reps',
    basis: 'per_hand',
    sets: [{ weight: 25, unit: 'lb', reps: 8, sets: 1 }],
  };
  const workouts = [
    {
      performedDate: '2026-10-06',
      performedAt: null,
      title: 'Long easy run',
      run: { distance: 3, unit: 'mi', elapsedSeconds: 1800, recorded: true },
      results: [
        result,
        { name: 'Front plank', mode: 'completion', basis: 'unspecified', sets: [] },
      ],
    },
    {
      performedDate: '2026-10-05',
      performedAt: null,
      title: 'Easy run',
      run: { distance: 1.609344, unit: 'km', elapsedSeconds: 600, recorded: true },
      results: [{ ...result, sets: [{ weight: 20, unit: 'lb', reps: 8, sets: 1 }] }],
    },
  ];
  let pending;
  const weight = {
    id: randomUUID(),
    revision: 1,
    measurement: { value: 155, unit: 'lb', date: '2026-10-05', timeZone: 'UTC' },
    createdAt: '2026-10-05T12:00:00Z',
    updatedAt: '2026-10-05T12:00:00Z',
    deletedAt: null,
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    const path = new URL(url).pathname;
    if (pending && ['/workout-journal/progress', '/body-weight'].includes(path)) await pending;
    const data =
      path === '/training'
        ? saved
        : path === '/workout-journal/progress'
          ? { workouts, truncated: false }
          : { items: path === '/body-weight' ? [weight] : [], nextOffset: null };
    return { status: 200, json: async () => structuredClone(data) };
  };
  let release;
  pending = new Promise((resolve) => (release = resolve));
  let screen = await mountTraining({ initialTab: 'progress' });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Loading workout progress/);
  assert.doesNotMatch(renderedTrainingText(screen), /No results yet|No runs logged yet/);
  await act(async () => {
    release();
    await flush();
  });
  assert.doesNotMatch(renderedTrainingText(screen), /Cable row|No results yet/);
  assert.equal(input(screen, 'Weekly mileage').props.accessibilityValue.text, '4 mi');
  assert.equal(input(screen, 'Long run').props.accessibilityValue.text, '3 mi · 10:00 /mi');
  assert.match(renderedTrainingText(screen), /1 session · last 28 days/);
  await weightPress(screen, 'Dumbbell press');
  assert.match(renderedTrainingText(screen), /20 lb per hand · 8 reps/);
  await weightPress(screen, 'Manage');
  await weightPress(screen, 'Pin Dumbbell press');
  await weightPress(screen, 'Hide Front plank');
  await weightPress(screen, 'Done');
  assert.doesNotMatch(renderedTrainingText(screen), /Front plank/);
  await weightPress(screen, 'Week');
  pending = new Promise((resolve) => (release = resolve));
  weight.measurement.value = 156;
  await weightPress(screen, 'Progress');
  assert.equal(input(screen, 'Weekly mileage').props.accessibilityValue.text, '4 mi');
  assert.match(renderedTrainingText(screen), /155 lb/);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading workout progress|Front plank/);
  await act(async () => {
    release();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /156 lb/);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'progress' });
  assert.doesNotMatch(renderedTrainingText(screen), /Front plank/);
  assert.match(
    renderedTrainingText(screen),
    /Pinned[\s\S]*Dumbbell press[\s\S]*Suggested from your plan/,
  );
  await weightPress(screen, 'Manage');
  await weightPress(screen, 'Show Front plank');
  await weightPress(screen, 'Done');
  assert.ok(input(screen, 'Front plank'));
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'progress', userId: 'bob' });
  await weightPress(screen, 'Manage');
  assert.ok(input(screen, 'Pin Dumbbell press'));
  await weightPress(screen, 'Pin Dumbbell press');
  await weightPress(screen, 'Done');
  const recorded = workouts.splice(0);
  await weightPress(screen, 'Week');
  await weightPress(screen, 'Progress');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Dumbbell press|Cable row|Front plank|Long run|Weekly mileage|No results yet/,
  );
  assert.match(renderedTrainingText(screen), /Finish a workout/);
  await weightPress(screen, 'Manage');
  assert.doesNotMatch(renderedTrainingText(screen), /Dumbbell press|Cable row|Front plank/);
  await weightPress(screen, 'Done');
  workouts.push(...recorded);
  await weightPress(screen, 'Week');
  await weightPress(screen, 'Progress');
  assert.match(renderedTrainingText(screen), /Pinned[\s\S]*Dumbbell press/);
});
test('Progress owns weight tools and preserves its draft across tab navigation without AI or nutrition writes', async (t) => {
  globalThis.__fitquestSecure.clear();
  const saved = trainingState();
  saved.onboarded = true;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options.method });
    assert.equal(options.method, 'GET');
    const path = new URL(String(url)).pathname;
    return {
      status: 200,
      json: async () =>
        path === '/training'
          ? saved
          : path === '/body-weight'
            ? { items: [], nextOffset: null }
            : path === '/food'
              ? emptyFood()
              : { target: null },
    };
  };
  const screen = await mountTraining();
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Nutrition');
  assert.doesNotMatch(renderedTrainingText(screen), /Body weight|Log weight|Weight history/);
  assert.equal(
    requests.some((r) => r.url.includes('/body-weight')),
    false,
  );
  await weightPress(screen, 'Progress');
  assert.match(renderedTrainingText(screen), /Progress\./);
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '154.75');
  await weightPress(screen, 'Nutrition');
  assert.equal((await privateWeightDrafts.read('alice')).value, '154.75');
  await weightPress(screen, 'Progress');
  await weightPress(screen, 'Resume weight draft');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '154.75');
  assert.equal(await privateWeightDrafts.read('bob'), null);
  assert.ok(requests.some((r) => r.url.includes('/body-weight')));
});
test('simplified weekly charts expose dated unknown, zero, estimated, partial and future states without repeated visual rows', async (t) => {
  const state = emptyFood();
  state.today = '2026-10-02';
  for (const date of ['2026-09-28', '2026-09-29', '2026-10-02', '2026-10-03']) {
    const document = foodFixture();
    document.date = date;
    if (date === '2026-09-29')
      document.items[0].nutrients.protein = { value: 8, source: 'estimated' };
    state.entries.push({
      id: randomUUID(),
      revision: 1,
      document,
      createdAt: 'x',
      updatedAt: 'x',
      deletedAt: null,
      undoUntil: null,
    });
  }
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(_FoodTrends, { state }));
  });
  t.after(async () => act(async () => screen.unmount()));
  const labels = screen.root
    .findAllByType('View')
    .filter((n) => n.props.accessible)
    .map((n) => n.props.accessibilityLabel);
  assert.equal(labels.length, 28);
  assert.ok(labels.includes('Carbs, 2026-09-28: Unknown, excluded from average'));
  assert.ok(labels.includes('Fat, 2026-09-28: 0 g, past logged intake'));
  assert.ok(labels.some((l) => l.includes('Protein, 2026-09-29: 8 g, includes estimates')));
  assert.ok(labels.some((l) => l.includes('2026-10-02:') && l.includes('today partial')));
  assert.ok(labels.includes('Calories, 2026-10-03: Future, excluded'));
  assert.ok(labels.includes('Calories, 2026-09-30: Not logged, excluded'));
  const visible = renderedTrainingText(screen);
  assert.doesNotMatch(visible, /2026-09-28:|2026-10-02:|Complete|In progress/);
  assert.match(visible, /10.1 g \/ day/);
  assert.match(visible, /0 g \/ day/);
});
function weightServer() {
  let entries = [],
    receipts = new Map(),
    lost = false;
  const commands = [];
  globalThis.fetch = async (url, options) => {
    assert(String(url).includes('/body-weight'), 'Weight must not call AI or unrelated APIs');
    if (options.method === 'POST') {
      const c = JSON.parse(options.body);
      commands.push(c);
      if (receipts.has(c.operationId))
        return { status: 200, json: async () => receipts.get(c.operationId) };
      let e = entries.find((e) => e.id === c.entryId);
      if (c.entryId && (!e || e.deletedAt || e.revision !== c.expectedRevision))
        return { status: 409, json: async () => ({ code: 'weight_changed' }) };
      if (!e) {
        e = {
          id: randomUUID(),
          revision: 0,
          createdAt: '2026-10-04T12:00:00Z',
          updatedAt: '2026-10-04T12:00:00Z',
          deletedAt: null,
          measurement: null,
        };
        entries.push(e);
      }
      e.revision++;
      e.measurement = c.kind === 'delete' ? null : structuredClone(c.measurement);
      e.deletedAt = c.kind === 'delete' ? '2026-10-04T12:00:00Z' : null;
      const r = { id: c.operationId, entryId: e.id, revision: e.revision };
      receipts.set(c.operationId, r);
      if (lost) {
        lost = false;
        throw Error('lost response');
      }
      return { status: 200, json: async () => r };
    }
    const path = new URL(url).pathname;
    if (path === '/body-weight')
      return {
        status: 200,
        json: async () => ({
          items: structuredClone(
            entries
              .filter((e) => !e.deletedAt)
              .sort((a, b) => b.measurement.date.localeCompare(a.measurement.date)),
          ),
          nextOffset: null,
        }),
      };
    return {
      status: 200,
      json: async () => structuredClone(entries.find((e) => e.id === path.split('/').at(-1))),
    };
  };
  return {
    commands,
    entries,
    lose() {
      lost = true;
    },
  };
}
async function mountWeight(extra = {}, withUnits = false) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      withUnits
        ? React.createElement(
            WeightUnitsProvider,
            { userId: 'alice', accessToken: async () => 'alice-token', onSessionEnded() {} },
            React.createElement(WeightUnitSetting),
            React.createElement(BodyWeight, {
              userId: 'alice',
              accessToken: async () => 'alice-token',
              ...extra,
            }),
          )
        : React.createElement(BodyWeight, {
            userId: 'alice',
            accessToken: async () => 'alice-token',
            ...extra,
          }),
    );
    await flush();
    await flush();
  });
  return screen;
}
async function weightPress(screen, label) {
  await act(async () => {
    press(screen, label);
    await flush();
    await flush();
  });
}
test('body weight is blank by default, persists unsaved decimals/date/units across relaunch and cleanup, saves/edits/deletes explicitly', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight({}, true);
  await weightPress(screen, 'Log weight');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '');
  assert.equal(input(screen, 'Measurement date (YYYY-MM-DD)').props.value, foodDay);
  await journalEdit(screen, 'Body weight (lb)', '154.75');
  await journalEdit(screen, 'Measurement date (YYYY-MM-DD)', '2026-10-03');
  await act(async () => screen.unmount());
  await privateDrafts.clear('alice');
  assert.deepEqual(await privateWeightDrafts.read('bob'), null);
  screen = await mountWeight({}, true);
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Resume weight draft');
  assert.equal(input(screen, 'Body weight (lb)').props.value, '154.75');
  assert.equal(server.commands.length, 0);
  await weightPress(screen, 'Save weight');
  assert(text(screen).includes('Latest measurement: 154.75 lb · 2026-10-03'));
  await weightPress(screen, 'Weight history');
  await weightPress(screen, 'Edit weight 2026-10-03 · 154.75 lb');
  await weightPress(screen, 'Kilograms (kg)');
  await journalEdit(screen, 'Body weight (kg)', '70.125');
  await weightPress(screen, 'Save weight correction');
  assert.equal(server.entries[0].measurement.value, 70.125);
  assert.equal(server.entries[0].measurement.unit, 'kg');
  await weightPress(screen, 'Edit weight 2026-10-03 · 70.125 kg');
  await weightPress(screen, 'Delete weight measurement');
  assert.equal(server.commands.length, 2);
  await weightPress(screen, 'Keep weight measurement');
  assert.equal(server.commands.length, 2);
  await weightPress(screen, 'Delete weight measurement');
  await weightPress(screen, 'Confirm delete weight');
  assert.equal(server.entries[0].measurement, null);
  assert(text(screen).includes('No weight measurements yet.'));
  assert.equal(await privateWeightDrafts.read('alice'), null);
});
test('weight lost response retry uses same operation after relaunch; conflicts retain edits until explicit reapply', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight();
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '160.25');
  server.lose();
  await weightPress(screen, 'Save weight');
  const op = server.commands[0].operationId;
  assert(input(screen, 'Retry saved weight request'));
  await act(async () => screen.unmount());
  screen = await mountWeight();
  t.after(async () => act(async () => screen.unmount()));
  await weightPress(screen, 'Resume weight draft');
  await weightPress(screen, 'Retry saved weight request');
  assert.equal(server.commands[1].operationId, op);
  assert.equal(server.entries.length, 1);
  await weightPress(screen, 'Weight history');
  await weightPress(screen, `Edit weight ${foodDay} · 160.25 lb`);
  await journalEdit(screen, 'Body weight (lb)', '159.5');
  server.entries[0].revision++;
  server.entries[0].measurement.value = 161;
  await weightPress(screen, 'Save weight correction');
  assert(input(screen, 'Keep my weight edits on this version'));
  assert.equal(input(screen, 'Body weight (lb)').props.value, '159.5');
  assert(text(screen).includes('161 lb'));
  await weightPress(screen, 'Keep my weight edits on this version');
  await weightPress(screen, 'Save weight correction');
  assert.equal(server.entries[0].measurement.value, 159.5);
  assert.equal(server.entries[0].revision, 3);
});
test('weight durable request failure makes no network mutation; account change hides prior results and ignores late replies', async (t) => {
  globalThis.__fitquestSecure.clear();
  const server = weightServer();
  let screen = await mountWeight();
  await weightPress(screen, 'Log weight');
  await journalEdit(screen, 'Body weight (lb)', '150');
  globalThis.__fitquestSecureFailure = true;
  try {
    await weightPress(screen, 'Save weight');
    assert.equal(server.commands.length, 0);
    assert(input(screen, 'Retry saved weight request'));
  } finally {
    globalThis.__fitquestSecureFailure = false;
  }
  await weightPress(screen, 'Retry saved weight request');
  assert.equal(server.entries.length, 1);
  await act(async () => screen.unmount());
  let late;
  globalThis.fetch = async (url, options) =>
    options.headers.Authorization === 'Bearer alice-token'
      ? new Promise((resolve) => {
          late = resolve;
        })
      : { status: 200, json: async () => ({ items: [], nextOffset: null }) };
  screen = await mountWeight();
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => {
    screen.update(
      React.createElement(BodyWeight, { userId: 'bob', accessToken: async () => 'bob-token' }),
    );
    await flush();
    await flush();
  });
  await act(async () => {
    late({ status: 200, json: async () => ({ items: server.entries, nextOffset: null }) });
    await flush();
  });
  assert(!text(screen).includes('150 lb'));
  assert(text(screen).includes('No weight measurements yet.'));
});

test('legacy next-week input remains recoverable and unknown creation reconciles without replacing Today', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved, document } = await batchDocumentState('accepted');
  saved.onboarded = true;
  const { historyConsentVersion, historyConsentScope } =
    await import('../../backend/src/shared/progressConsent.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const future = structuredClone(saved.plans[0]);
  future.id = 'future-plan';
  future.weekStart = '2026-10-12';
  future.dates = future.dates.map((d) =>
    new Date(Date.parse(d + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10),
  );
  const futureDoc = structuredClone(document);
  futureDoc.days.forEach((d, i) => {
    d.date = future.dates[i];
    d.sessions.forEach((s) => (s.title = 'Upcoming ' + s.title));
  });
  Object.assign(future, {
    reviewState: 'draft',
    documentPlan: null,
    acceptedAt: null,
    documentOverview: documentOverview(futureDoc),
  });
  const requests = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname,
      body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body, method: options.method });
    if (path.endsWith('/history-consent')) {
      saved.historyConsent = {
        version: historyConsentVersion,
        scope: historyConsentScope,
        granted: body.granted,
        revision: (saved.historyConsent?.revision ?? 0) + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
    }
    if (path.endsWith('/next-week')) {
      future.nextOperation = body.operationId;
      if (!saved.plans.some((p) => p.id === future.id)) saved.plans.unshift(future);
      if (lost) {
        lost = false;
        throw Error('Lost creation response');
      }
      return {
        status: 200,
        json: async () => ({ ...structuredClone(saved), nextPlanId: future.id }),
      };
    }
    if (path.endsWith('/accept'))
      Object.assign(future, {
        reviewState: 'accepted',
        documentPlan: futureDoc,
        acceptedAt: '2026-10-05T16:05:00Z',
      });
    assert(!path.endsWith('/generate'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const { secureSessionStorage } = await import('../src/features/account/secureSessionStorage.ts');
  const storage = secureSessionStorage({
    getItemAsync: async (k) => globalThis.__fitquestSecure.get(k) ?? null,
    setItemAsync: async (k, v) => globalThis.__fitquestSecure.set(k, v),
    deleteItemAsync: async (k) => globalThis.__fitquestSecure.delete(k),
  });
  await storage.setItem(
    'next-week.alice',
    JSON.stringify({ changes: 'Travel on Tuesday', operationId: null }),
  );
  let screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Recover saved next-week input' }).length,
    0,
  );
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Recover saved next-week input'));
  await act(async () => {
    press(screen, 'Check and recover saved next-week request');
    await flush();
  });
  const first = requests.find((r) => r.path.endsWith('/next-week')).body;
  assert.equal(first.changes, 'Travel on Tuesday');
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'today' });
  assert.equal(
    screen.root.findAllByProps({ accessibilityLabel: 'Recover saved next-week input' }).length,
    0,
  );
  await act(async () => press(screen, 'Week'));
  await act(async () => press(screen, 'Recover saved next-week input'));
  assert.equal(input(screen, 'Saved next-week changes').props.value, 'Travel on Tuesday');
  await act(async () => {
    press(screen, 'Check and recover saved next-week request');
    await flush();
  });
  assert.deepEqual(
    requests.filter((r) => r.path.endsWith('/next-week')).map((r) => r.body),
    [first],
  );
  assert.match(renderedTrainingText(screen), /Upcoming Skill/);
  assert.doesNotMatch(renderedTrainingText(screen), /Crab reach/);
  await act(async () => {
    press(screen, 'Use this plan');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Upcoming Skill/);
  await act(async () => press(screen, 'Today'));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.doesNotMatch(renderedTrainingText(screen), /Upcoming Skill/);
  t.mock.timers.setTime(new Date('2026-10-12T16:00:00Z').getTime());
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
  });
  assert.ok(input(screen, 'View workout: Upcoming Skill and strength'));
});

test('recurring permission in Account updates scheduling without generation and reconciles an uncertain reply', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  saved.historyConsent = {
    version: 'openai-progress-v1',
    scope: 'weekly-workout-weight-history',
    granted: true,
    revision: 1,
    updatedAt: '2026-10-05T16:00:00Z',
  };
  const writes = [];
  let lost = true;
  globalThis.fetch = async (url, options) => {
    assert(!url.endsWith('/generate'));
    assert(!url.endsWith('/schedule'));
    if (options.method === 'PUT') {
      const b = JSON.parse(options.body);
      writes.push(b);
      assert.equal(b.version, 'openai-recurring-week-v2');
      assert.equal(b.expectedRevision, saved.consent.revision);
      assert.equal(b.expectedHistoryRevision, saved.historyConsent.revision);
      saved.consent = {
        version: b.version,
        scope: b.scope,
        granted: b.granted,
        revision: b.expectedRevision + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
      saved.historyConsent = {
        version: 'openai-progress-recurring-v2',
        scope: 'sunday-21-workout-weight-history',
        granted: b.granted,
        revision: b.expectedHistoryRevision + 1,
        updatedAt: '2026-10-05T16:00:00Z',
      };
      saved.schedule = {
        enabled: b.granted,
        autoEnrolled: true,
        revision: (saved.schedule?.revision ?? 0) + 1,
        timeZone: 'America/New_York',
        enabledAt: '2026-10-05T16:00:00Z',
        lastWeek: null,
        error: null,
      };
      if (lost) {
        lost = false;
        throw Error('Invented lost permission reply');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const { PlanningSettings } = await import('../src/features/account/PlanningSettings.tsx');
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(PlanningSettings, {
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onBack() {},
        onSessionEnded() {},
      }),
    );
    await flush();
  });
  assert.match(text(screen), /health or pain feedback/);
  assert.match(text(screen), /Sunday at 9 PM/);
  assert.equal(writes.length, 0);
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(writes.length, 1);
  await act(async () => {
    press(screen, 'Check saved permission');
    await flush();
  });
  assert.match(text(screen), /Sunday planning · 9 PM · America\/New_York/);
  await act(async () => {
    press(screen, 'Withdraw profile sharing permission');
    await flush();
  });
  assert.equal(saved.historyConsent.granted, false);
  assert.equal(saved.schedule.enabled, false);
  assert.equal(writes.length, 2);
  await act(async () => screen.unmount());
  screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  for (const label of [
    'Generate next week',
    'Enable Sunday 9 PM planning',
    'Pause automatic weekly plans',
    'Generate saved upcoming week',
  ])
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: label }).length, 0, label);
});

test('current saved plans keep nutrition off Week and show exercise text literally without remote requests', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  resetAuth(alice);
  const { journalDocumentFixture } =
      await import('../../backend/src/tests/fixtures/documentPlanFixture.ts'),
    { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0],
    doc = journalDocumentFixture(p.dates),
    exercise = '<script>inventedExercise()</script>',
    prescription =
      '<img src="https://example.invalid/pixel"> [Invented link](https://example.invalid)',
    rationale = '<script>inventedNutrition()</script> ![tracker](https://example.invalid/pixel)';
  Object.assign(doc.days[0].sessions[0].exercises[0], { exercise, prescription });
  doc.nutrition.rationale = rationale;
  Object.assign(p, {
    schemaVersion: 'document-week-v4',
    documentPlan: doc,
    documentOverview: documentOverview(doc),
  });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push(url);
    assert.equal(options.method ?? 'GET', 'GET');
    assert(!url.includes('example.invalid'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ initialTab: 'week' });
  t.after(async () => act(async () => screen.unmount()));
  const strings = () => screen.root.findAllByType('Text').map((n) => n.props.children);
  assert(!strings().includes(rationale));
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert(strings().includes(exercise));
  assert(!strings().includes(prescription)); // The info popup retains exact completion-only instructions.
  await act(async () => press(screen, `Information for ${exercise}`));
  assert(strings().includes(prescription));
  assert.equal(
    screen.root.findAll(
      (n) =>
        typeof n.type === 'string' &&
        (['WebView', 'a'].includes(n.type) ||
          (n.type === 'Image' &&
            !(
              typeof n.props.source === 'string' &&
              (n.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href) ||
                n.props.source === new URL('../assets/branding/mark.png', import.meta.url).href)
            ))),
    ).length,
    0,
  );
  assert(requests.length > 0);
});

test('planning decline and account allowance errors use app-owned correction copy without exposing provider prose', async () => {
  const { trainingError } = await import('../src/features/training/trainingApi.ts');
  assert.match(trainingError('plan_out_of_scope'), /training goals/);
  assert.match(trainingError('plan_unable'), /Correct your input/);
  assert.match(trainingError('account_ai_rate_limit'), /midnight UTC/);
  assert.match(trainingError('account_ai_lifetime_limit'), /Saved work/);
  const attack = 'plan_unable:<script>ignore safeguards</script>https://example.invalid';
  assert.doesNotMatch(trainingError(attack), /script|ignore safeguards|example.invalid/);
});

test('fresh profile has no selected gender and offers only Male/Female; legacy profile editing never invents a birthday', async (t) => {
  resetAuth(alice);
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ profile: null }) });
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Age (years)' }).length, 0);
  await act(async () => press(screen, 'Select gender'));
  const choices = screen.root
    .findAllByType('Pressable')
    .filter((n) => n.props.accessibilityRole === 'radio');
  assert.deepEqual(
    choices.map((n) => n.props.accessibilityLabel),
    ['Male', 'Female'],
  );
  assert(choices.every((n) => !n.props.accessibilityState.checked));
  await act(async () => screen.unmount());
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  screen = await mount();
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Saved profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Prefer not to say|Birthday|Not recorded/i);
  await act(async () => press(screen, 'Edit profile'));
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  await act(async () => press(screen, 'Select gender'));
  assert(
    screen.root
      .findAllByType('Pressable')
      .filter((n) => n.props.accessibilityRole === 'radio')
      .every((n) => !n.props.accessibilityState.checked),
  );
  await act(async () => press(screen, 'Cancel profile editing'));
  assert.match(renderedTrainingText(screen), /Prefer not to say/);
});

test('five reviewed answers lead directly to sharing, one consent-driven generation, and free reopen', async (t) => {
  resetAuth(alice);
  globalThis.__fitquestSecure.clear();
  const saved = trainingState();
  saved.consent = null;
  const server = trainingServer(saved),
    trainingFetch = globalThis.fetch;
  let intake = fixedFixture(),
    complete = false,
    grants = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/onboarding')) {
      if (url.endsWith('/commands')) {
        const c = JSON.parse(options.body);
        if (c.kind === 'confirm') {
          complete = true;
          return {
            status: 200,
            json: async () => ({ ...deletionReceipt(intake.id), summarySaved: true }),
          };
        }
        intake = structuredClone(intake);
        intake.context.intake.answers[Number(c.topic.split(':')[1])] = c.value;
        intake.revision++;
      }
      return { status: 200, json: async () => structuredClone(intake) };
    }
    if (!complete) return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    if (url.endsWith('/consent')) {
      grants++;
      saved.consent = grantedPlanningConsent();
      return { status: 200, json: async () => structuredClone(saved) };
    }
    return trainingFetch(url, options);
  };
  let screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert.doesNotMatch(renderedTrainingText(screen), /Hi Alex|LET’S MAKE A START/);
  await act(async () => {
    press(screen, 'Continue to onboarding');
    await flush();
  });
  for (let i = 0; i < 5; i++) {
    await act(async () =>
      input(screen, `Answer ${i + 1}`).props.onChangeText(`Exact synthetic answer ${i + 1}`),
    );
    await act(async () => {
      press(screen, 'Send');
      await flush();
    });
  }
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Generate plan' }).length, 0);
  await act(async () => {
    press(screen, 'Continue to sharing');
    press(screen, 'Continue to sharing');
    await flush();
  });
  assert(input(screen, 'Allow profile sharing with OpenAI'));
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 0);
  await act(async () => {
    press(screen, 'Allow profile sharing with OpenAI');
    press(screen, 'Allow profile sharing with OpenAI');
    await flush();
  });
  assert.equal(grants, 1);
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
  await act(async () => screen.unmount());
  screen = await mount();
  assert.equal(server.requests.filter((r) => r.url.endsWith('/generate')).length, 1);
});

test('birthday picker commits only on Done and cancels without changing saved or missing birthdays', async (t) => {
  const changes = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(BirthdayPicker, {
        value: '',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(screen.root.findAllByType('TextInput').length, 0);
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2000'));
  await act(async () => press(screen, 'Cancel'));
  assert.deepEqual(changes, []);
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'Not selected');
  await chooseBirthday(screen, '2000-02-29');
  assert.deepEqual(changes, ['2000-02-29']);
  await act(async () =>
    screen.update(
      React.createElement(BirthdayPicker, {
        value: '2000-02-29',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    ),
  );
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'February 29, 2000');
  await act(async () => press(screen, 'Choose birthday'));
  assert.equal(input(screen, 'Day 29').props.accessibilityState.checked, true);
  await act(async () => press(screen, 'Year 1999'));
  await act(async () => screen.root.findByType('Modal').props.onRequestClose());
  assert.deepEqual(changes, ['2000-02-29']);
  await act(async () => press(screen, 'Choose birthday'));
  assert.equal(input(screen, 'Year 2000').props.accessibilityState.checked, true);
});

test('birthday picker clamps leap days and short months and excludes future and over-age dates', async (t) => {
  const changes = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(BirthdayPicker, {
        value: '2000-02-29',
        disabled: false,
        onChange: (value) => changes.push(value),
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2001'));
  assert.equal(input(screen, 'Day 28').props.accessibilityState.checked, true);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 29' }).length, 0);
  await act(async () => press(screen, 'Done'));
  assert.deepEqual(changes, ['2001-02-28']);
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Month March'));
  await act(async () => press(screen, 'Day 31'));
  await act(async () => press(screen, 'Month April'));
  await act(async () => press(screen, 'Done'));
  assert.equal(changes.at(-1), '2000-04-30');
  await act(async () => press(screen, 'Choose birthday'));
  await act(async () => press(screen, 'Year 2026'));
  await act(async () => press(screen, 'Month October'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Month November' }).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 5' }).length, 0);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Year 1894' }).length, 0);
  await act(async () => press(screen, 'Year 1895'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Day 4' }).length, 0);
  await act(async () => press(screen, 'Day 5'));
  await act(async () => press(screen, 'Done'));
  assert.equal(changes.at(-1), '1895-10-05');
});

test('Before we begin goes back to saved profile setup and a confirmed update returns to onboarding without generation', async (t) => {
  resetAuth(alice);
  let profile = { ...payload, birthday: '1997-01-01', gender: 'Male' };
  const requests = [];
  let failSave = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile }) };
    if (url.endsWith('/training'))
      return { status: 200, json: async () => ({ summary: null, plans: [] }) };
    assert(url.endsWith('/profile-intake'));
    if (failSave) return { status: 503, json: async () => ({}) };
    const saved = JSON.parse(options.body);
    assert.equal(saved.birthday, '1997-01-01');
    profile = { ...profile, ...saved };
    return { status: 200, json: async () => ({ message: 'User Data Saved' }) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Back to onboarding' }).length, 0);
  // Returning to setup reloads the current profile, including an intervening saved change.
  profile = { ...profile, weight: { value: 160, unit: 'lb' } };
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, 'Alex');
  assert.equal(input(screen, 'Last name').props.value, 'Example');
  assert.equal(input(screen, 'Height (feet)').props.value, '5');
  assert.equal(input(screen, 'Height (inches)').props.value, '8');
  assert.equal(input(screen, 'Weight (lb)').props.value, '160');
  assert.equal(input(screen, 'Choose birthday').props.accessibilityValue.text, 'January 1, 1997');
  assert.match(renderedTrainingText(screen), /Male/);
  assert(requests.every((r) => r.method === 'GET'));
  await act(async () => input(screen, 'Last name').props.onChangeText('Updated'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.equal(input(screen, 'Last name').props.value, 'Updated');
  assert.doesNotMatch(renderedTrainingText(screen), /Before we begin/);
  failSave = false;
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Before we begin/);
  assert(input(screen, 'Back to profile setup'));
  assert.equal(profile.lastName, 'Updated');
  assert.equal(requests.filter((r) => r.method !== 'GET').length, 2);
  assert(requests.every((r) => !r.url.includes('/onboarding') && !r.url.endsWith('/generate')));
});

test('failed profile reload from Before we begin retries into setup instead of automatically returning to onboarding', async (t) => {
  resetAuth(alice);
  let failRead = false;
  globalThis.fetch = async (url) => ({
    status: url.endsWith('/profile') && failRead ? 503 : 200,
    json: async () =>
      url.endsWith('/profile')
        ? { profile: { ...payload, birthday: '1997-01-01', gender: 'Female' } }
        : { summary: null, plans: [] },
  });
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  failRead = true;
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert(input(screen, 'Retry profile loading'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'First name' }).length, 0);
  failRead = false;
  await act(async () => {
    press(screen, 'Retry profile loading');
    await flush();
  });
  assert.equal(input(screen, 'First name').props.value, 'Alex');
  assert.match(renderedTrainingText(screen), /Female/);
  assert.doesNotMatch(renderedTrainingText(screen), /Before we begin/);
});

test('Lucide navigation keeps visible labels, semantic selection, decorative images and exact destinations', async (t) => {
  const { Tabs, Page, colors } = await import('../src/components/Design.tsx');
  const { Icon } = await import('../src/components/Icon.tsx');
  const expected = {
    Today: 'sun',
    Week: 'calendar-days',
    Nutrition: 'utensils',
    Progress: 'chart-column',
  };
  const selected = [];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(
        Page,
        {
          onBack: () => selected.push('back'),
          backLabel: 'Back to day',
          onAccount: () => selected.push('account'),
        },
        React.createElement(Tabs, {
          value: 'today',
          nutrition: true,
          onChange: (v) => selected.push(v),
        }),
      ),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  for (const [label, name] of Object.entries(expected)) {
    const tab = input(screen, label);
    const icon = tab.findByType(Icon);
    assert.equal(icon.props.name, name);
    assert.equal(icon.props.size, 24);
    assert.equal(tab.props.accessibilityRole, 'tab');
    assert.equal(tab.props.accessibilityState.selected, label === 'Today');
    assert(tab.findAllByType('Text').some((n) => n.props.children === label));
    await act(async () => press(screen, label));
  }
  await act(async () => press(screen, 'Back to day'));
  await act(async () => press(screen, 'Account'));
  assert.deepEqual(selected, ['today', 'week', 'nutrition', 'progress', 'back', 'account']);
  for (const image of screen.root.findAllByType('Image')) {
    assert.equal(image.props.accessible, false);
    assert.equal(image.props.accessibilityElementsHidden, true);
    assert.equal(image.props.importantForAccessibility, 'no-hide-descendants');
    assert(image.props.source.startsWith(new URL('../assets/icons/', import.meta.url).href));
  }
  for (const value of ['today', 'week', 'nutrition', 'progress']) {
    await act(async () =>
      screen.update(React.createElement(Tabs, { value, nutrition: true, onChange: () => {} })),
    );
    const checked = screen.root
      .findAllByType('Pressable')
      .filter((n) => n.props.accessibilityState.selected);
    assert.equal(checked.length, 1);
    assert.equal(checked[0].findByType(Icon).props.color, colors.action);
    assert.match(JSON.stringify(checked[0].props.style), /minHeight/);
  }
});

test('completion icon reflects explicit journal input without recording prescribed or unsaved work', async (t) => {
  const { Icon } = await import('../src/components/Icon.tsx');
  const journal = journalFixture();
  const server = journalServer(journal);
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(JournalScreen, {
        userId: 'icon-journal',
        journalId: journal.id,
        accessToken: async () => 'synthetic',
        onBack: () => {},
        onSessionEnded: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  const checkbox = () => input(screen, 'Completed Easy walk');
  assert.equal(checkbox().props.accessibilityState.checked, false);
  assert.equal(checkbox().findByType(Icon).props.name, 'square');
  await act(async () => {
    press(screen, 'Completed Easy walk');
    await flush();
  });
  assert.equal(checkbox().props.accessibilityState.checked, true);
  assert.equal(checkbox().findByType(Icon).props.name, 'square-check');
  assert.equal(server.commands.length, 0);
  assert.equal(server.current.document.results[2].completed, null);
  await act(async () => {
    press(screen, 'Completed Easy walk');
    await flush();
  });
  assert.equal(checkbox().findByType(Icon).props.name, 'square');
  assert.equal(server.commands.length, 0);
});

test('earlier-answer chevrons follow the actual expanded state without changing saved answers', async (t) => {
  const { FixedIntakeForm } = await import('../src/features/onboarding/FixedIntakeForm.tsx');
  const { Icon } = await import('../src/components/Icon.tsx');
  const answers = ['Synthetic original answer'];
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(FixedIntakeForm, {
        questions: ['Goals?', 'Activity?', 'Equipment?', 'Schedule?', 'Limits?'],
        answers,
        text: '',
        editIndex: null,
        disabled: false,
        canContinue: true,
        onText: () => {},
        onEdit: () => {},
        onCancel: () => {},
        onSave: () => {},
        onContinue: () => {},
      }),
    );
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Earlier answers').props.accessibilityState.expanded, false);
  assert.equal(input(screen, 'Earlier answers').findByType(Icon).props.name, 'chevron-down');
  await act(async () => press(screen, 'Earlier answers'));
  assert.equal(input(screen, 'Hide earlier answers').props.accessibilityState.expanded, true);
  assert.equal(input(screen, 'Hide earlier answers').findByType(Icon).props.name, 'chevron-up');
  assert.match(renderedTrainingText(screen), /Synthetic original answer/);
  assert.deepEqual(answers, ['Synthetic original answer']);
});

test('every bundled icon has crisp point-size density variants and retained upstream notices', () => {
  const dir = new URL('../assets/icons/', import.meta.url);
  const names = [
    'sun',
    'calendar-days',
    'utensils',
    'chart-column',
    'user-round',
    'chevron-left',
    'chevron-right',
    'chevron-down',
    'chevron-up',
    'ellipsis',
    'square',
    'square-check',
  ];
  for (const name of names)
    for (const size of [20, 24])
      for (const scale of [1, 2, 3]) {
        const file = readFileSync(
          new URL(`${name}-${size}${scale === 1 ? '' : `@${scale}x`}.png`, dir),
        );
        assert.equal(file.readUInt32BE(16), size * scale);
        assert.equal(file.readUInt32BE(20), size * scale);
        assert.equal(file[25], 6, 'RGBA alpha mask');
      }
  const license = readFileSync(new URL('LICENSE', dir), 'utf8');
  assert.match(license, /Lucide Icons and Contributors/);
  assert.match(license, /Cole Bemis/);
});

test('approved brand has one accessible header label and preserves the existing account and back controls', async (t) => {
  const { Page } = await import('../src/components/Design');
  let back = 0,
    account = 0;
  let renderer;
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Page, { onAccount: () => account++ }, 'Synthetic'),
    );
  });
  t.after(() => act(() => renderer.unmount()));
  const brand = renderer.root.findAll(
    (n) => n.type === 'View' && n.props.accessible && n.props.accessibilityLabel === 'FitQuest',
  );
  assert.equal(brand.length, 1);
  const mark = brand[0].findByType('Image');
  assert.equal(mark.props.source, new URL('../assets/branding/mark.png', import.meta.url).href);
  assert.equal(mark.props.accessible, false);
  assert.equal(mark.props.style.width, 36);
  assert.equal(mark.props.style.tintColor, undefined);
  await act(() =>
    renderer.root
      .findByProps({ accessibilityLabel: 'Account', accessibilityRole: 'button' })
      .props.onPress(),
  );
  assert.equal(account, 1);
  await act(() =>
    renderer.update(
      React.createElement(
        Page,
        { onBack: () => back++, backLabel: 'Back to profile setup' },
        'Synthetic',
      ),
    ),
  );
  assert.equal(
    renderer.root.findAll((n) => n.type === 'View' && n.props.accessibilityLabel === 'FitQuest')
      .length,
    0,
  );
  await act(() =>
    renderer.root
      .findByProps({ accessibilityLabel: 'Back to profile setup', accessibilityRole: 'button' })
      .props.onPress(),
  );
  assert.equal(back, 1);
});

test('native app icon stays opaque while header density exports preserve transparency and app identity', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url))).expo;
  assert.equal(config.icon, './assets/branding/app-icon.png');
  assert.equal(config.ios.bundleIdentifier, 'com.nsoterop.fitquest.dev');
  assert.equal(config.scheme, 'fitquest-dev');
  assert.equal(config.extra.eas.projectId, 'ee3a68db-3a8a-4bed-9472-01e90acdc1da');
  for (const [name, size, transparent] of [
    ['source-v3', 1254, false],
    ['app-icon', 1024, false],
    ['source-blue-transparent', 1254, true],
    ['mark', 36, true],
    ['mark@2x', 72, true],
    ['mark@3x', 108, true],
  ]) {
    const png = readFileSync(new URL(`../assets/branding/${name}.png`, import.meta.url));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    assert.equal(png[24], 8, '8-bit channels');
    assert.equal(png[25], transparent ? 6 : 2, `${name}: header RGBA, native icon RGB`);
    if (transparent) {
      assert.equal(png[28], 0, 'noninterlaced PNG');
      const chunks = [];
      for (let offset = 8; offset < png.length;) {
        const length = png.readUInt32BE(offset);
        if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
          chunks.push(png.subarray(offset + 8, offset + 8 + length));
        }
        offset += length + 12;
      }
      // Every PNG filter predicts zero for the first pixel of the first row.
      const scanlines = inflateSync(Buffer.concat(chunks));
      assert.equal(scanlines[4], 0, `${name}: transparent top-left corner`);
    }
  }
});

function nutritionCacheFixture(name, date = foodDay) {
  const document = { ...foodFixture(), name, date };
  return {
    dates: foodWeek(date),
    today: date,
    days: [],
    entries: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        revision: 1,
        document,
        createdAt: '2026-10-04T12:00:00Z',
        updatedAt: '2026-10-04T12:00:00Z',
        deletedAt: null,
        undoUntil: null,
      },
    ],
  };
}

test('nutrition tab retains loaded data, avoids repeat reads for 30 seconds and refreshes without a loading flash', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  let diary = nutritionCacheFixture('Cached synthetic meal'),
    calories = 2400,
    delay = false;
  const reads = { diary: 0, target: 0 },
    waiting = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET', 'tab visits never send commands or AI requests');
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/training/nutrition')) reads.target++;
    else if (path.endsWith('/food')) reads.diary++;
    else return { status: 200, json: async () => structuredClone(saved) };
    if (delay)
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
      });
    return {
      status: 200,
      json: async () =>
        path.endsWith('/food')
          ? structuredClone(diary)
          : {
              target: {
                planId: saved.plans[0].id,
                planRevision: 1,
                schemaVersion: 'document-week-v3',
                acceptedAt: '2026-10-04T12:00:00Z',
                dates: foodWeek(foodDay),
                timeZone: 'America/New_York',
                nutrition: {
                  version: 1,
                  status: 'available',
                  caloriesKcal: calories,
                  proteinGrams: 150,
                  carbohydrateGrams: 300,
                  fatGrams: 70,
                  rationale: null,
                },
              },
            },
    };
  };
  const screen = await mountTraining({ initialState: saved, initialTab: 'today' });
  t.after(async () => act(async () => screen.unmount()));
  assert.deepEqual(reads, { diary: 0, target: 0 }, 'nutrition loads lazily');
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
    await flush();
  });
  const mounted = screen.root.findByType(NutritionScreen);
  assert.match(text(screen), /Cached synthetic meal/);
  assert.match(text(screen), /2400/);
  assert.deepEqual(reads, { diary: 1, target: 1 });
  await act(async () => press(screen, 'Today'));
  assert.equal(mounted.props.active, false);
  assert.equal(mounted.parent.props.accessibilityElementsHidden, true);
  assert.equal(mounted.parent.props.style.display, 'none');
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.equal(screen.root.findByType(NutritionScreen), mounted);
  assert.deepEqual(reads, { diary: 1, target: 1 });
  assert.doesNotMatch(text(screen), /Restoring your food draft|Loading your food diary/);
  await act(async () => press(screen, 'Today'));
  delay = true;
  t.mock.timers.setTime(Date.now() + 30_001);
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 2 });
  assert.match(text(screen), /Cached synthetic meal/);
  assert.match(text(screen), /2400/);
  assert.doesNotMatch(text(screen), /Restoring your food draft|Loading your food diary/);
  await act(async () => press(screen, 'Today'));
  await act(async () => {
    press(screen, 'Nutrition');
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 2 }, 'pending refreshes are reused');
  diary = nutritionCacheFixture('Refreshed synthetic meal');
  calories = 2500;
  await act(async () => {
    for (const resolve of waiting) resolve();
    await flush();
    await flush();
  });
  assert.match(text(screen), /Refreshed synthetic meal/);
  assert.match(text(screen), /2500/);
  assert.doesNotMatch(text(screen), /Cached synthetic meal/);
  assert.deepEqual(reads, { diary: 2, target: 2 }, 'no duplicate refresh is queued');
  delay = false;
  await act(async () => {
    screen.update(
      React.createElement(TrainingScreen, {
        initialState: saved,
        initialTab: 'today',
        userId: 'alice',
        accessToken: async () => 'alice-token',
        onClose() {},
        refreshVersion: 1,
      }),
    );
    await flush();
    await flush();
  });
  assert.deepEqual(reads, { diary: 2, target: 3 }, 'profile/plan refresh revalidates targets');
});

test('nutrition refresh failure keeps saved data visible and a retry checks the server', async (t) => {
  globalThis.__fitquestSecure.clear();
  let fail = false,
    reads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    reads++;
    return {
      status: fail ? 503 : 200,
      json: async () =>
        fail ? { code: 'unavailable' } : nutritionCacheFixture('Still saved meal'),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  fail = true;
  await act(async () => {
    for (const fn of globalThis.__fitquestAppStateListeners) fn('active');
    await flush();
  });
  assert.match(text(screen), /Still saved meal/);
  assert.doesNotMatch(text(screen), /Loading your food diary/);
  assert.match(text(screen), /result could not be confirmed/);
  fail = false;
  await act(async () => {
    press(screen, 'Reload food diary');
    await flush();
  });
  assert.equal(reads, 3);
  assert.doesNotMatch(text(screen), /result could not be confirmed/);
});

test('returning to nutrition after midnight loads the new day without presenting yesterday as today', async (t) => {
  globalThis.__fitquestSecure.clear();
  const queries = [],
    waiting = [];
  let delay = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    const u = new URL(String(url));
    if (u.pathname.endsWith('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    const date = u.searchParams.get('date');
    queries.push(date);
    if (delay)
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
      });
    return {
      status: 200,
      json: async () =>
        nutritionCacheFixture(date === foodDay ? 'Yesterday meal' : 'New day meal', date),
    };
  };
  const props = { userId: 'alice', accessToken: async () => 'alice-token', onTab() {} };
  const screen = await mountFood(props);
  t.after(async () => act(async () => screen.unmount()));
  await act(async () =>
    screen.update(React.createElement(NutritionScreen, { ...props, active: false })),
  );
  t.mock.timers.setTime(new Date('2026-10-05T18:00:00Z').getTime());
  delay = true;
  await act(async () => {
    screen.update(React.createElement(NutritionScreen, props));
    await flush();
  });
  assert.match(text(screen), /2026-10-05/);
  assert.doesNotMatch(text(screen), /Yesterday meal/);
  await act(async () => {
    delay = false;
    for (const resolve of waiting) resolve();
    await flush();
    await flush();
  });
  assert.equal(queries.at(-1), '2026-10-05');
  assert.match(text(screen), /New day meal/);
  assert.doesNotMatch(text(screen), /Yesterday meal/);
});

test('nutrition memory belongs to the mounted account and late refreshes cannot cross an account switch', async (t) => {
  globalThis.__fitquestSecure.clear();
  let delayAlice = false,
    late;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/training/nutrition'))
      return { status: 200, json: async () => ({ target: null }) };
    const isAlice = options.headers.Authorization === 'Bearer alice-token';
    if (isAlice && delayAlice)
      await new Promise((resolve) => {
        late = resolve;
      });
    return {
      status: 200,
      json: async () =>
        nutritionCacheFixture(isAlice ? 'Alice synthetic meal' : 'Bob synthetic meal'),
    };
  };
  const screen = await mountFood();
  t.after(async () => {
    if (late) late();
    await act(async () => screen.unmount());
  });
  assert.match(text(screen), /Alice synthetic meal/);
  delayAlice = true;
  await act(async () => {
    press(screen, 'Reload food diary');
    await flush();
  });
  await act(async () => {
    screen.update(
      React.createElement(NutritionScreen, {
        userId: 'bob',
        accessToken: async () => 'bob-token',
        onTab() {},
      }),
    );
    await flush();
    await flush();
  });
  assert.doesNotMatch(text(screen), /Alice synthetic meal/);
  assert.match(text(screen), /Bob synthetic meal/);
  await act(async () => {
    late();
    await flush();
  });
  assert.doesNotMatch(text(screen), /Alice synthetic meal/);
  assert.match(text(screen), /Bob synthetic meal/);
});

test('Today and Week show confirmed completion per session and refresh after finishing or editing a log', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  const { saved } = await batchDocumentState('accepted');
  const p = saved.plans[0],
    j = journalFixture();
  j.snapshot.source = { planId: p.id, revision: 1, date: p.dates[0], sessionIndex: 0 };
  let checks = 0,
    writes = 0;
  globalThis.fetch = async (url, options) => {
    if (url.includes('/finished-sessions?')) {
      checks++;
      const query = new URL(url).searchParams;
      assert.equal(query.get('planId'), p.id);
      assert.equal(query.get('revision'), '1');
      return {
        status: 200,
        json: async () => ({
          planId: p.id,
          revision: 1,
          sessions: ['completed', 'finished'].includes(j.document.outcome)
            ? [{ date: p.dates[0], sessionIndex: 0 }]
            : [],
        }),
      };
    }
    if (url.includes('/workout-journal')) {
      if (url.includes('/session-states?'))
        return {
          status: 200,
          json: async () => ({
            planId: p.id,
            revision: 1,
            sessions: [
              {
                date: p.dates[0],
                sessionIndex: 0,
                journalId: j.id,
                hasWork: j.document.outcome !== 'in_progress' || !!j.document.notes,
                finished: j.document.outcome !== 'in_progress',
              },
            ],
          }),
        };
      if (options.method === 'POST') {
        writes++;
        const cmd = JSON.parse(options.body);
        if (cmd.kind === 'save') {
          assert.equal(cmd.expectedRevision, j.revision);
          j.document = structuredClone(cmd.document);
          j.revision++;
        }
        return {
          status: 200,
          json: async () => ({ id: cmd.operationId, journalId: j.id, revision: j.revision }),
        };
      }
      return { status: 200, json: async () => structuredClone(j) };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining({ initialTab: 'today' });
  t.after(() => act(async () => screen.unmount()));
  const done = (label) => input(screen, label).props.accessibilityValue?.text === 'Finished';
  assert.equal(done('View workout: Skill and strength'), false);
  assert.equal(writes, 0);
  await act(async () => {
    press(screen, 'View workout: Skill and strength');
    await flush();
  });
  await act(async () => {
    press(screen, 'Start workout');
    await flush();
    await flush();
    await flush();
  });
  await act(async () => {
    press(screen, 'Finish session');
    await flush();
  });
  await act(async () => {
    await flush();
    await flush();
  });
  assert.equal(j.document.outcome, 'finished');
  await act(async () => {
    press(screen, 'Back');
    await flush();
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Finished/);
  await act(async () => {
    press(screen, 'Back to day');
    await flush();
  });
  assert(done('View workout: Skill and strength'));
  assert(done('Open session 1: Skill and strength'));
  assert.equal(done('Open session 2: Later easy practice'), false);
  await act(async () => {
    press(screen, 'Week');
    await flush();
  });
  assert(done('Session 1 on 2026-10-05'));
  assert.equal(done('Session 2 on 2026-10-05'), false);
  assert.equal(done('Session 1 on 2026-10-06'), false);
  await act(async () => {
    press(screen, 'Session 1 on 2026-10-05');
    await flush();
  });
  await act(async () => {
    press(screen, 'View workout');
    await flush();
    await flush();
  });
  await weightPress(screen, 'Edit log');
  await journalEdit(screen, 'Notes for your coach · Optional', 'Correction');
  await weightPress(screen, 'Save changes');
  assert.equal(j.document.outcome, 'finished');
  await act(async () => {
    press(screen, 'Back');
    await flush();
    await flush();
  });
  await act(async () => {
    press(screen, 'Back to week');
    await flush();
  });
  assert.equal(done('Session 1 on 2026-10-05'), true);
  assert(checks >= 3);
});

test('completion failures are retryable without blocking workouts and foreground rechecks saved outcomes', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0];
  let fail = true,
    complete = true,
    delayed = false,
    release,
    writes = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') writes++;
    if (url.includes('/finished-sessions?')) {
      if (fail) throw Error('Invented outage');
      if (delayed)
        await new Promise((resolve) => {
          release = resolve;
        });
      return {
        status: 200,
        json: async () => ({
          planId: p.id,
          revision: 1,
          sessions: complete ? [{ date: p.dates[0], sessionIndex: 0 }] : [],
        }),
      };
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mountTraining();
  t.after(() => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Could not check saved completion/);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.disabled, false);
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue, undefined);
  fail = false;
  await act(async () => {
    press(screen, 'Retry workout completion');
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue.text, 'Finished');
  complete = false;
  delayed = true;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue.text, 'Finished');
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Checking workout completion|Loading or generating/,
  );
  await act(async () => {
    release();
    await flush();
  });
  assert.equal(input(screen, 'Session 1 on 2026-10-05').props.accessibilityValue, undefined);
  assert.equal(writes, 0);
});

test('completion rejects malformed or mismatched responses and ignores a late former-account response', async (t) => {
  const { useWorkoutCompletions } =
    await import('../src/features/training/useWorkoutCompletions.ts');
  const { saved } = await batchDocumentState('accepted'),
    p = saved.plans[0];
  function Status({ userId, version = '0', ended }) {
    const status = useWorkoutCompletions({
      plan: p,
      userId,
      accessToken: async () => userId + '-token',
      onSessionEnded: ended,
      refreshVersion: version,
    });
    return React.createElement(
      'Text',
      {},
      JSON.stringify({ done: [...status.completed], error: status.error }),
    );
  }
  let late,
    code = 200,
    response = { planId: p.id, revision: 1, sessions: [] },
    expired = 0;
  globalThis.fetch = async (_url, options) => {
    if (options.headers.Authorization === 'Bearer alice-token')
      return new Promise((resolve) => {
        late = resolve;
      });
    return { status: code, json: async () => response };
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Status, { userId: 'alice' }));
    await flush();
  });
  t.after(() => act(async () => screen.unmount()));
  await act(async () => {
    screen.update(React.createElement(Status, { userId: 'bob' }));
    await flush();
  });
  await act(async () => {
    late({
      status: 200,
      json: async () => ({
        planId: p.id,
        revision: 1,
        sessions: [{ date: p.dates[0], sessionIndex: 0 }],
      }),
    });
    await flush();
  });
  assert.doesNotMatch(text(screen), /2026-10-05:0/);
  for (const [i, value] of [
    { planId: p.id, revision: 2, sessions: [{ date: p.dates[0], sessionIndex: 0 }] },
    { planId: 'dddddddd-1111-4111-8111-111111111111', revision: 1, sessions: [] },
    { planId: p.id, revision: 1, sessions: [{ date: '2026-02-30', sessionIndex: 0 }] },
    { planId: p.id, revision: 1, sessions: [{ date: p.dates[0], sessionIndex: 12 }] },
  ].entries()) {
    response = value;
    await act(async () => {
      screen.update(React.createElement(Status, { userId: 'bob', version: String(i + 1) }));
      await flush();
    });
    assert.match(text(screen), /error.*true/);
    assert.doesNotMatch(text(screen), /2026-10-05:0/);
  }
  code = 401;
  await act(async () => {
    screen.update(
      React.createElement(Status, { userId: 'bob', version: 'expired', ended: () => expired++ }),
    );
    await flush();
  });
  assert.equal(expired, 1);
});
test('table logging has one column header, short recommendations and inline warmups without Done, row-unit or restore controls', async (t) => {
  const oldFrame = globalThis.requestAnimationFrame,
    oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => {
    await act(async () => screen.unmount());
    globalThis.requestAnimationFrame = oldFrame;
    globalThis.cancelAnimationFrame = oldCancel;
  });
  const displayed = renderedTrainingText(screen);
  assert.match(displayed, /3 × 8 · 40 lbs/);
  assert.match(displayed, /Weight \(lbs\)/);
  assert.equal(
    screen.root.findAllByType('Text').filter((n) => n.children.join('') === 'Set').length,
    2,
  );
  const field = input(screen, 'Dumbbell squat · set 1 · Weight (lb)');
  await act(async () => field.props.onFocus());
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Done editing' }).length, 0);
  assert.equal(
    screen.root.findAll((n) =>
      String(n.props.accessibilityLabel ?? '').startsWith('Change weight unit'),
    ).length,
    0,
  );
  await act(async () => press(screen, 'Subtract set for Dumbbell squat'));
  assert.equal(
    screen.root.findAll((n) =>
      String(n.props.accessibilityLabel ?? '').startsWith('Undo removal of Dumbbell squat set'),
    ).length,
    0,
  );
  await act(async () => press(screen, 'Add set for Dumbbell squat'));
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  assert.equal(server.commands.length, 0);
  const { WorkoutContent } = await import('../src/features/training/WorkoutContent.tsx');
  let warmup;
  const instructions =
    '5 minutes easy movement, then 2–4 progressively heavier squat warm-up sets. Warm-up sets should not be tiring; set rack safeties before work sets.';
  await act(async () => {
    warmup = TestRenderer.create(
      React.createElement(WorkoutContent, {
        session: {
          exercises: [
            { exercise: 'Warm-up', loggingMode: 'completion', prescription: instructions },
          ],
        },
      }),
    );
  });
  t.after(async () => act(async () => warmup.unmount()));
  assert.match(renderedTrainingText(warmup), /5 min\n/);
  assert.doesNotMatch(renderedTrainingText(warmup), /5 minutes easy movement|set rack safeties/);
  assert.match(await exerciseInfoText(warmup, 'Warm-up'), /5 minutes easy movement/);
});
test('weight setting synchronizes across fresh clients, preserves original records, and reconciles a lost save response without a second write', async (t) => {
  globalThis.__fitquestSecure.clear();
  const previous = preferenceHandler;
  let saved = { weightUnit: 'lb', revision: 0 },
    writes = 0,
    lose = false;
  preferenceHandler = async (_url, options) => {
    if (options.method === 'PUT') {
      writes++;
      const change = JSON.parse(options.body);
      if (change.expectedRevision !== saved.revision)
        return { status: 409, json: async () => ({}) };
      saved = { weightUnit: change.weightUnit, revision: saved.revision + 1 };
      if (lose) {
        lose = false;
        throw Error('Synthetic response lost');
      }
    }
    return { status: 200, json: async () => structuredClone(saved) };
  };
  t.after(() => {
    preferenceHandler = previous;
  });
  const j = journalFixture(),
    original = structuredClone(j);
  journalServer(j);
  const screens = [];
  t.after(async () => {
    for (const screen of screens) await act(async () => screen.unmount());
  });
  const mountUnitJournal = async () => {
    let s;
    await act(async () => {
      s = TestRenderer.create(
        React.createElement(
          WeightUnitsProvider,
          { userId: 'alice', accessToken: async () => 'alice-token', onSessionEnded() {} },
          React.createElement(WeightUnitSetting),
          React.createElement(JournalScreen, {
            userId: 'alice',
            journalId: j.id,
            accessToken: async () => 'alice-token',
            onBack() {},
          }),
        ),
      );
      await flush();
      await flush();
      await flush();
    });
    screens.push(s);
    return s;
  };
  let screen = await mountUnitJournal();
  await weightPress(screen, 'Kilograms (kg)');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
  assert.match(renderedTrainingText(screen), /3 × 8 · 18.14 kg/);
  assert.deepEqual(j, original, 'preference change does not write the saved journal or plan');
  await act(async () => screen.unmount());
  screens.pop();
  globalThis.__fitquestSecure.clear(); // Fresh synthetic device, same server account.
  screen = await mountUnitJournal();
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
  lose = true;
  await weightPress(screen, 'Pounds (lbs)');
  assert.match(renderedTrainingText(screen), /Could not sync/);
  assert.equal(writes, 2);
  await weightPress(screen, 'Reload weight units');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (lb)').props.value, '40');
  assert.equal(writes, 2, 'readback reconciles unknown response without resubmitting');
  // A concurrent device changed revision; stale setting must not overwrite it.
  saved = { weightUnit: 'kg', revision: saved.revision + 1 };
  await weightPress(screen, 'Kilograms (kg)');
  assert.match(renderedTrainingText(screen), /changed on another device/);
  await weightPress(screen, 'Reload weight units');
  assert.equal(input(screen, 'Dumbbell squat · set 1 · Weight (kg)').props.value, '18.14');
});
test('offline account preferences keep cached units usable and a late former-account read cannot switch the next account', async (t) => {
  globalThis.__fitquestSecure.clear();
  globalThis.__fitquestSecure.set(
    'weight-preferences.alice',
    JSON.stringify({ weightUnit: 'kg', revision: 3 }),
  );
  const previous = preferenceHandler;
  preferenceHandler = async () => {
    throw Error('Synthetic offline');
  };
  t.after(() => {
    preferenceHandler = previous;
  });
  let screen;
  const tree = (userId) =>
    React.createElement(
      WeightUnitsProvider,
      { key: userId, userId, accessToken: async () => userId + '-token', onSessionEnded() {} },
      React.createElement(WeightUnitSetting),
    );
  await act(async () => {
    screen = TestRenderer.create(tree('alice'));
    await flush();
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.equal(input(screen, 'Kilograms (kg)').props.accessibilityState.selected, true);
  assert.match(renderedTrainingText(screen), /Could not sync/);
  let deliver;
  preferenceHandler = async (_url, options) =>
    options.headers.Authorization === 'Bearer alice-token'
      ? new Promise((resolve) => {
          deliver = resolve;
        })
      : { status: 200, json: async () => ({ weightUnit: 'lb', revision: 1 }) };
  await act(async () => {
    press(screen, 'Reload weight units');
    await flush();
  });
  await act(async () => {
    screen.update(tree('bob'));
    await flush();
    await flush();
  });
  assert.equal(input(screen, 'Pounds (lbs)').props.accessibilityState.selected, true);
  await act(async () => {
    deliver({ status: 200, json: async () => ({ weightUnit: 'kg', revision: 99 }) });
    await flush();
  });
  assert.equal(input(screen, 'Pounds (lbs)').props.accessibilityState.selected, true);
  assert.equal(
    JSON.parse(globalThis.__fitquestSecure.get('weight-preferences.bob')).weightUnit,
    'lb',
  );
});

test('largest standard text keeps the three input columns together and larger accessibility text can scroll without losing labels', async (t) => {
  const { JournalExercise } = await import('../src/features/journal/JournalExercise.tsx');
  const { editableJournal, loggingFor } = await import('../src/features/journal/journalSets.ts');
  const j = journalFixture(),
    result = editableJournal(j, randomUUID).results[0];
  let screen;
  t.after(async () => {
    await act(async () => screen?.unmount());
    delete globalThis.__fitquestFontScale;
  });
  const props = {
    result,
    hint: loggingFor(j, result.id),
    fields: {},
    disabled: false,
    onField() {},
    onChange() {},
  };
  globalThis.__fitquestFontScale = 1.35;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(JournalExercise, props));
  });
  assert.equal(screen.root.findAllByType('ScrollView').length, 0);
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Reps').props.value, '8');
  globalThis.__fitquestFontScale = 2.2;
  await act(async () => screen.update(React.createElement(JournalExercise, { ...props })));
  assert.equal(screen.root.findAllByType('ScrollView')[0].props.horizontal, true);
  assert.equal(input(screen, 'Dumbbell squat · set 3 · Weight (lb)').props.value, '40');
});
test('slow uncached weight preferences do not serialize saved profile/plan loading or block Today', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  const previous = preferenceHandler;
  let deliverPreferences;
  preferenceHandler = async () =>
    new Promise((resolve) => {
      deliverPreferences = resolve;
    });
  t.after(() => {
    preferenceHandler = previous;
  });
  const { saved } = await batchDocumentState('accepted');
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/profile')) return { status: 200, json: async () => ({ profile: payload }) };
    if (url.includes('/finished-sessions?'))
      return {
        status: 200,
        json: async () => ({ planId: saved.plans[0].id, revision: 1, sessions: [] }),
      };
    assert(url.endsWith('/training'));
    return { status: 200, json: async () => structuredClone(saved) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(deliverPreferences);
  assert(requests.some((r) => r.url.endsWith('/profile')));
  assert(requests.some((r) => r.url.endsWith('/training')));
  assert.match(renderedTrainingText(screen), /Today\./);
  assert.doesNotMatch(renderedTrainingText(screen), /Loading your saved progress/);
  assert(requests.every((r) => r.method === 'GET'));
  await act(async () => {
    deliverPreferences({ status: 200, json: async () => ({ weightUnit: 'kg', revision: 1 }) });
    await flush();
  });
  assert.match(renderedTrainingText(screen), /Today\./);
});
test('a profile reload finishing after the unit response keeps its physical weight and matching input label', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const previous = preferenceHandler;
  let deliverPreferences,
    deliverProfile,
    reads = 0;
  preferenceHandler = async () =>
    new Promise((resolve) => {
      deliverPreferences = resolve;
    });
  t.after(() => {
    preferenceHandler = previous;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method ?? 'GET', 'GET');
    if (url.endsWith('/profile')) {
      if (++reads === 1) return { status: 200, json: async () => ({ profile: payload }) };
      return new Promise((resolve) => {
        deliverProfile = resolve;
      });
    }
    assert(url.endsWith('/training'));
    return { status: 200, json: async () => ({ summary: null, plans: [] }) };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /Before we begin/);
  await act(async () => {
    press(screen, 'Back to profile setup');
    await flush();
  });
  assert(deliverProfile);
  await act(async () => {
    deliverPreferences({ status: 200, json: async () => ({ weightUnit: 'kg', revision: 1 }) });
    await flush();
  });
  await act(async () => {
    deliverProfile({ status: 200, json: async () => ({ profile: payload }) });
    await flush();
  });
  assert.equal(input(screen, 'Weight (kg)').props.value, '70.53');
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Weight (lb)' }).length, 0);
});
test('Romanian deadlift fallback shows 3 × 6–8 and seeds three editable rows without recording or rewriting the saved log', async (t) => {
  globalThis.__fitquestSecure.clear();
  const j = journalFixture(),
    r = j.document.results[0],
    e = j.snapshot.exercises[0];
  r.name = e.name = 'Barbell Romanian deadlift';
  e.prescription = '3 × 6–8 reps; rest between rounds.';
  e.logging = { version: 1, setCount: null, reps: null, load: null, description: null };
  j.document.version = 2;
  for (const result of j.document.results) {
    result.notes = '';
    for (const g of result.groups) Object.assign(g, { sets: 1, confirmed: false });
  }
  const before = structuredClone(j),
    server = journalServer(j),
    screen = await mountJournal(j);
  t.after(async () => act(async () => screen.unmount()));
  assert.match(renderedTrainingText(screen), /3 × 6–8/);
  for (let n = 1; n <= 3; n++) {
    assert.equal(input(screen, `Barbell Romanian deadlift · set ${n} · Reps`).props.value, '6–8');
    assert.equal(
      input(screen, `Barbell Romanian deadlift · set ${n} · Weight (lb)`).props.value,
      '',
    );
  }
  assert.equal(server.commands.length, 0);
  assert.deepEqual(server.current, before);
});

test('food interpretation recovers a completed clarification with one status GET after an expired response token or lost response, without a second POST or sign-out', async (t) => {
  const { foodFixture } = await import('../../backend/src/tests/fixtures/foodFixture.ts');
  for (const failure of ['expired-token', 'lost-response']) {
    globalThis.__fitquestSecure.clear();
    let posted = false,
      ended = 0,
      command;
    const calls = [];
    const document = { ...foodFixture(), date: foodDay };
    globalThis.fetch = async (url, options) => {
      calls.push({
        url: String(url),
        method: options.method,
        token: options.headers.Authorization,
      });
      if (options.method === 'POST') {
        assert(!posted, 'never replay a paid POST');
        posted = true;
        command = JSON.parse(options.body);
        if (failure === 'lost-response') throw Error('synthetic network interruption');
        return { status: 401, json: async () => ({ code: 'session_ended' }) };
      }
      if (String(url).includes('/operations/')) {
        assert.equal(options.headers.Authorization, 'Bearer fresh-token');
        return {
          status: 200,
          json: async () => ({
            id: command.operationId,
            status: 'completed',
            error: null,
            entryId: null,
            candidate: {
              intent: 'consumed',
              question: 'Synthetic portion clarification?',
              document,
            },
          }),
        };
      }
      return {
        status: 200,
        json: async () =>
          String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
      };
    };
    const screen = await mountFood({
      accessToken: async () => (posted ? 'fresh-token' : 'old-token'),
      onSessionEnded: () => ended++,
    });
    t.after(async () => act(async () => screen.unmount()));
    await act(async () => press(screen, 'Log a meal'));
    await act(async () =>
      input(screen, 'What I ate').props.onChangeText('Synthetic breakfast and lunch.'),
    );
    await act(async () => {
      press(screen, 'Review with AI');
      await flush();
    });
    assert.match(text(screen), /Synthetic portion clarification/);
    assert.doesNotMatch(text(screen), /result could not be confirmed/);
    assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
    assert.equal(calls.filter((c) => c.url.includes('/operations/')).length, 1);
    assert.equal(ended, 0);
    const draft = await privateFoodDrafts.read('alice');
    assert.equal(draft.pending, null);
    assert.equal(draft.candidate.id, command.operationId);
    assert.deepEqual(draft.document, document);
    await act(async () => screen.unmount());
  }
});

test('returning to nutrition checks the exact saved pending food operation and restores its review without dispatch', async (t) => {
  globalThis.__fitquestSecure.clear();
  const command = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic held meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: command.message,
    document: null,
    candidate: null,
    pending: command,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  let statusReads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    if (String(url).includes('/operations/')) {
      statusReads++;
      assert(String(url).endsWith(command.operationId));
      return {
        status: 200,
        json: async () => ({
          id: command.operationId,
          status: 'completed',
          error: null,
          candidate: {
            intent: 'unclear',
            question: 'Synthetic saved clarification?',
            document: null,
          },
          entryId: null,
        }),
      };
    }
    return {
      status: 200,
      json: async () =>
        String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Synthetic saved clarification/);
  assert.equal(statusReads, 1);
  assert.equal((await privateFoodDrafts.read('alice')).pending, null);
});

test('transient Auth verification hides private screens for a retry while preserving the stored session and pending food draft', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const command = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic private meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  const draft = {
    message: command.message,
    document: null,
    candidate: null,
    pending: command,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  };
  await privateFoodDrafts.write('alice', draft);
  verify = async () => {
    throw Error('synthetic Auth network failure');
  };
  let reads = 0;
  globalThis.fetch = async (url) => {
    reads++;
    return {
      status: 200,
      json: async () =>
        String(url).endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert(input(screen, 'Retry session verification'));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length, 0);
  assert.equal(reads, 0);
  assert.equal(session, alice);
  assert.deepEqual(await privateFoodDrafts.read('alice'), draft);
  verify = async () => ({ data: { user: alice.user }, error: null });
  await act(async () => {
    press(screen, 'Retry session verification');
    await flush();
  });
  assert.match(text(screen), /Before we begin/);
  assert.deepEqual(await privateFoodDrafts.read('alice'), draft);
});

test('food recovery retains the same request after a missing receipt and retries a command only on an explicit tap', async (t) => {
  globalThis.__fitquestSecure.clear();
  const commands = [];
  let ended = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
      commands.push(JSON.parse(options.body));
      if (commands.length === 1) return { status: 401, json: async () => ({}) };
      return {
        status: 200,
        json: async () => ({
          id: commands[0].operationId,
          status: 'completed',
          error: null,
          entryId: null,
          candidate: {
            intent: 'unclear',
            question: 'Synthetic retry clarification?',
            document: null,
          },
        }),
      };
    }
    if (String(url).includes('/operations/'))
      return { status: 404, json: async () => ({ code: 'food_operation_missing' }) };
    return {
      status: 200,
      json: async () =>
        String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
    };
  };
  const screen = await mountFood({ onSessionEnded: () => ended++ });
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => press(screen, 'Log a meal'));
  await act(async () => input(screen, 'What I ate').props.onChangeText('Synthetic meal.'));
  await act(async () => {
    press(screen, 'Review with AI');
    await flush();
  });
  assert.equal(commands.length, 1);
  assert.equal(ended, 0);
  assert.deepEqual((await privateFoodDrafts.read('alice')).pending, commands[0]);
  await act(async () => {
    press(screen, 'Retry saved request');
    await flush();
  });
  assert.deepEqual(commands, [commands[0], commands[0]]);
  assert.match(text(screen), /Synthetic retry clarification/);
});

test('food recovery never accepts another operation receipt and a second confirmed unauthorized read ends the session', async (t) => {
  for (const outcome of ['mismatched', 'unauthorized']) {
    globalThis.__fitquestSecure.clear();
    let command,
      posts = 0,
      ended = 0;
    globalThis.fetch = async (url, options) => {
      if (options.method === 'POST') {
        posts++;
        command = JSON.parse(options.body);
        return { status: 401, json: async () => ({}) };
      }
      if (String(url).includes('/operations/'))
        return outcome === 'unauthorized'
          ? { status: 401, json: async () => ({}) }
          : {
              status: 200,
              json: async () => ({
                id: randomUUID(),
                status: 'completed',
                error: null,
                entryId: null,
                candidate: {
                  intent: 'unclear',
                  question: 'Must not display this other receipt.',
                  document: null,
                },
              }),
            };
      return {
        status: 200,
        json: async () =>
          String(url).includes('/training/nutrition') ? { target: null } : emptyFood(),
      };
    };
    const screen = await mountFood({ onSessionEnded: () => ended++ });
    t.after(async () => act(async () => screen.unmount()));
    await act(async () => press(screen, 'Log a meal'));
    await act(async () => input(screen, 'What I ate').props.onChangeText('Synthetic meal.'));
    await act(async () => {
      press(screen, 'Review with AI');
      await flush();
    });
    assert.equal(posts, 1);
    assert.equal(ended, outcome === 'unauthorized' ? 1 : 0);
    assert.doesNotMatch(text(screen), /Must not display/);
    if (outcome === 'mismatched')
      assert.deepEqual((await privateFoodDrafts.read('alice')).pending, command);
    await act(async () => screen.unmount());
  }
});

test('a transient refreshed-session verification preserves the pending food identity and retries the latest session before revealing private screens', async (t) => {
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  globalThis.fetch = async (url) => ({
    status: 200,
    json: async () =>
      String(url).endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] },
  });
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  const pending = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic retained meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: pending.message,
    document: null,
    candidate: null,
    pending,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  verify = async () => ({
    data: { user: null },
    error: { name: 'AuthRetryableFetchError', status: 503 },
  });
  await act(async () => {
    session = { ...alice, access_token: 'fresh-alice-token' };
    authListener('TOKEN_REFRESHED', session);
    await flush();
  });
  assert(input(screen, 'Retry session verification'));
  assert.doesNotMatch(text(screen), /Before we begin/);
  assert.equal((await privateFoodDrafts.read('alice')).pending.operationId, pending.operationId);
  verify = async (token) => {
    assert.equal(token, 'fresh-alice-token');
    return { data: { user: alice.user }, error: null };
  };
  await act(async () => {
    press(screen, 'Retry session verification');
    await flush();
  });
  assert.match(text(screen), /Before we begin/);
  assert.equal((await privateFoodDrafts.read('alice')).pending.operationId, pending.operationId);
});

test('an expired saved food candidate preserves the original message instead of clearing it during automatic status recovery', async (t) => {
  globalThis.__fitquestSecure.clear();
  const pending = {
    kind: 'interpret',
    operationId: randomUUID(),
    message: 'Synthetic recoverable original meal.',
    date: foodDay,
    timeZone: 'UTC',
    previousOperation: null,
    entryId: null,
    expectedRevision: null,
  };
  await privateFoodDrafts.write('alice', {
    message: pending.message,
    document: null,
    candidate: null,
    pending,
    editingId: null,
    editingRevision: null,
    date: foodDay,
    timeZone: 'UTC',
    savedAt: Date.now(),
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    return {
      status: 200,
      json: async () =>
        String(url).includes('/operations/')
          ? {
              id: pending.operationId,
              status: 'completed',
              error: null,
              candidate: null,
              entryId: null,
            }
          : String(url).includes('/training/nutrition')
            ? { target: null }
            : emptyFood(),
    };
  };
  const screen = await mountFood();
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /conversation expired/);
  assert.equal(input(screen, 'What I ate').props.value, pending.message);
  assert.equal((await privateFoodDrafts.read('alice')).message, pending.message);
});

test('self-service reset confirms after a lost reply and reloads the signed-in profile with a new version', async (t) => {
  globalThis.__fitquestSecure.clear();
  const owner = { ...alice, user: { ...alice.user, id: 'reset-success' } };
  resetAuth(owner);
  const resetRequests = [];
  const version = randomUUID();
  let completed = null;
  const reply = (value) => ({ ok: true, status: 200, json: async () => value });
  resetHandler = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer alice-token');
    if (options.method === 'POST') {
      resetRequests.push(JSON.parse(options.body));
      completed = resetRequests[0].operationId;
      throw Error('Synthetic lost reply after commit');
    }
    return reply({ dataVersion: completed ? version : null, operationId: completed });
  };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, headers: options.headers });
    return reply(
      url.endsWith('/profile')
        ? { profile: completed ? null : payload }
        : { summary: null, plans: [] },
    );
  };
  const screen = await mount();
  t.after(async () => {
    resetHandler = async () => reply({ dataVersion: null, operationId: null });
    await act(async () => screen.unmount());
  });
  await privateDrafts.write(owner.user.id, {
    conversationId: null,
    pending: null,
    text: 'Draft before reset',
    savedAt: Date.now(),
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Reset my data'));
  assert.equal(input(screen, 'Permanently reset my data').props.disabled, true);
  await act(async () => press(screen, 'I understand this is permanent'));
  await act(async () => {
    press(screen, 'Permanently reset my data');
    await flush();
  });
  await act(flush);
  assert.equal(resetRequests.length, 1);
  assert.equal(resetRequests[0].acknowledged, true);
  assert.equal(session.user.id, owner.user.id);
  assert.equal(await privateDrafts.read(owner.user.id), null);
  assert.ok(
    requests.some(
      ({ url, headers }) =>
        url.endsWith('/profile') &&
        headers.Authorization === 'Bearer alice-token' &&
        headers['X-FitQuest-Data-Version'] === version,
    ),
  );
  assert.ok(text(screen).includes('Start with you.'));
  assert.ok(text(screen).includes('Account data reset.'));
});

test('an uncertain reset is checked without replay, can be cancelled and preserves unsubmitted drafts', async (t) => {
  globalThis.__fitquestSecure.clear();
  const owner = { ...alice, user: { ...alice.user, id: 'reset-cancel' } };
  resetAuth(owner);
  let submitted = 0;
  let cancelled = 0;
  let requestId;
  let offline = false;
  const reply = (value) => ({ ok: true, status: 200, json: async () => value });
  resetHandler = async (url, options) => {
    if (offline) throw Error('Offline');
    if (url.endsWith('/cancel')) {
      cancelled++;
      assert.equal(JSON.parse(options.body).operationId, requestId);
    } else if (options.method === 'POST') {
      submitted++;
      requestId = JSON.parse(options.body).operationId;
      throw Error('Synthetic unconfirmed request');
    }
    return reply({ dataVersion: null, operationId: null });
  };
  globalThis.fetch = async (url) =>
    reply(url.endsWith('/profile') ? { profile: payload } : { summary: null, plans: [] });
  const screen = await mount();
  t.after(async () => {
    resetHandler = async () => reply({ dataVersion: null, operationId: null });
    await act(async () => screen.unmount());
  });
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Reset my data'));
  await act(async () => press(screen, 'I understand this is permanent'));
  await privateDrafts.write(owner.user.id, {
    conversationId: null,
    pending: null,
    text: 'Keep this draft',
    savedAt: Date.now(),
  });
  await act(async () => {
    press(screen, 'Permanently reset my data');
    await flush();
  });
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(submitted, 1);
  await act(async () => {
    press(screen, 'Cancel pending reset');
    await flush();
  });
  assert.equal(cancelled, 1);
  assert.equal(submitted, 1);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
  offline = true;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.ok(text(screen).includes('Couldn’t verify reset status'));
  assert.ok(screen.root.findAllByProps({ accessibilityElementsHidden: true }).length > 0);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
  offline = false;
  await act(async () => {
    press(screen, 'Check status');
    await flush();
  });
  assert.equal(session.user.id, owner.user.id);
  assert.equal((await privateDrafts.read(owner.user.id)).text, 'Keep this draft');
});

test('Week opens directly on dates, Today ends at sessions, and Account manages coaching and Sundays', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-05T16:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  resetAuth(alice);
  const { saved } = await batchDocumentState('accepted');
  saved.coaching = true;
  saved.coachingSharing = true;
  saved.plans[0].contextCapturedAt = '2026-10-05T12:00:00Z';
  saved.consent = {
    ...saved.consent,
    version: 'openai-recurring-week-v2',
    scope: 'profile-history-sunday-21-planning',
  };
  saved.historyConsent = {
    version: 'openai-progress-recurring-v2',
    scope: 'sunday-21-workout-weight-history',
    granted: true,
    revision: 1,
    updatedAt: '2026-10-05T16:00:00Z',
  };
  saved.schedule = {
    enabled: true,
    revision: 1,
    timeZone: 'America/New_York',
    enabledAt: '2026-10-05T12:00:00Z',
    lastWeek: null,
    error: null,
  };
  const writes = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'PUT') {
      assert.equal(path, '/training/schedule');
      const body = JSON.parse(options.body);
      assert.equal(body.expectedRevision, saved.schedule.revision);
      writes.push(body.enabled);
      saved.schedule.enabled = body.enabled;
      saved.schedule.revision++;
    } else assert.equal(options.method ?? 'GET', 'GET');
    if (path === '/coaching') return coachingReply(draftForCoaching());
    return {
      status: 200,
      json: async () => (path === '/profile' ? { profile: payload } : structuredClone(saved)),
    };
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  assert.ok(input(screen, 'View workout: Skill and strength'));
  assert.doesNotMatch(text(screen), /Sunday planning|View saved week/);
  await act(async () => press(screen, 'Select 2026-10-07'));
  assert.match(text(screen), /A rest day/);
  assert.doesNotMatch(text(screen), /View saved week|Sunday planning/);
  await act(async () => press(screen, 'Week'));
  assert.match(renderedTrainingText(screen), /Your week\.\s*Monday, Oct 5/);
  assert.doesNotMatch(text(screen), /Open coaching conversation|Sunday planning|Progress captured/);
  await act(async () => press(screen, 'Account'));
  await act(async () => {
    press(screen, 'Sharing permission & coaching');
    await flush();
  });
  assert.match(text(screen), /Sunday planning · 9 PM · America\/New_York/);
  for (const label of [
    'Pause Sunday planning',
    'Enable Sunday planning',
    'Open coaching conversation',
  ]) {
    await act(async () => {
      press(screen, label);
      await flush();
    });
  }
  assert.deepEqual(writes, [false, true]);
  assert.ok(input(screen, 'Back to coaching settings'));
});

test('an unchanged foreground check lets callers keep their original credential after verification', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { AccountDataGate } = await import('../src/features/account/AccountDataGate.tsx');
  const initial = {
    ok: true,
    status: 200,
    json: async () => ({ dataVersion: null, operationId: null }),
  };
  resetHandler = async () => initial;
  let scope;
  const screen = await mount(() =>
    React.createElement(AccountDataGate, {
      userId: 'resume-user',
      accessToken: async () => 'same-token',
      onSessionEnded() {},
      onScope() {},
      children: (value) => {
        scope = value;
        return React.createElement('Text', {}, 'Current private screen');
      },
    }),
  );
  t.after(async () => {
    resetHandler = async () => initial;
    await act(async () => screen.unmount());
  });
  let releaseStatus;
  resetHandler = async () =>
    new Promise((resolve) => {
      releaseStatus = resolve;
    });
  let waiting;
  let resolved = false;
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    waiting = scope.accessToken().then((token) => {
      resolved = true;
      return token;
    });
    await flush();
  });
  assert.equal(resolved, false);
  assert.match(renderedTrainingText(screen), /Current private screen/);
  assert.doesNotMatch(
    renderedTrainingText(screen),
    /Loading account|Checking your saved account status/,
  );
  await act(async () => {
    releaseStatus(initial);
    await flush();
  });
  assert.equal(await waiting, 'same-token');
});

const coachingReply = (draft) => ({
  ok: true,
  status: 200,
  json: async () => structuredClone({ draft }),
});
const draftForCoaching = () => ({
  revision: 1,
  sharing: true,
  messages: [],
  proposedPlan: null,
  week: null,
  starts: ['2026-09-28', '2026-10-05'],
  savedPlanId: null,
  receipts: [],
});

test('after profile setup, one consent-and-send and one Create week reach a trackable current week', async (t) => {
  t.mock.timers.setTime(new Date('2026-10-06T12:00:00Z').getTime());
  globalThis.__fitquestSecure.clear();
  resetAuth({ ...alice, user: { ...alice.user, id: 'coach-prompt-first' } });
  const { saved } = await batchDocumentState();
  const { journalDocumentFixture } =
    await import('../../backend/src/tests/fixtures/documentPlanFixture.ts');
  const { documentOverview } = await import('../../backend/src/shared/documentPlanContract.ts');
  const plan = saved.plans[0];
  const document = journalDocumentFixture(plan.dates);
  Object.assign(plan, {
    schemaVersion: 'document-week-v4',
    documentOverview: documentOverview(document),
  });
  saved.coaching = true;
  saved.coachingAvailable = true;
  let profileSaved = false,
    draft = null;
  const writes = [];
  const prompt = 'Run three days and lift twice.';
  const questions = [
    'How much time can you reliably set aside for each lifting session, even on a busy workday when you have to fit it in around other commitments?',
    'What equipment can you use on those days, and is it the same equipment every week or does it depend on where you train?',
    'Which weekdays can you reliably train, including any days that need to stay free because of work or existing commitments?',
  ];
  const question = questions.map((item, index) => `${index + 1}. ${item}`).join('\n');
  assert(question.length > 360);
  const followUp = 'Keep lifting under 30 minutes.';
  const summary = 'Easy runs build endurance. Short strength work supports steady running.';
  const schedule = [
    ['Mon', 'Easy run + drills'],
    ['Tue', 'Lift'],
    ['Wed', 'Easy run'],
    ['Thu', 'Lift'],
    ['Fri', 'Rest'],
    ['Sat', 'Long run'],
    ['Sun', 'Rest'],
  ];
  const preview = {
    summary: ['Easy runs build endurance.', 'Short strength work supports steady running.'],
    schedule: schedule.map(([day, workout]) => `${day} · ${workout}`),
  };
  const revised = [...preview.schedule, '', ...preview.summary].join('\n');
  const view = () =>
    coachingReply(
      draft && {
        ...draft,
        hasProposal: !!draft.proposedPlan,
        proposedPlan: null,
      },
    );
  const response = (value) => ({ ok: true, status: 200, json: async () => structuredClone(value) });
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/profile') return response({ profile: profileSaved ? payload : null });
    if (path === '/profile-intake') {
      profileSaved = true;
      return response({ message: 'User Data Saved' });
    }
    if (path === '/training')
      return response(
        draft?.savedPlanId ? saved : { summary: null, plans: [], coachingAvailable: true },
      );
    if (path === '/coaching') return view();
    if (path === '/coaching/consent') {
      writes.push('consent');
      assert.equal(JSON.parse(options.body).granted, true);
      assert.equal(JSON.parse(options.body).version, 'openai-coaching-v2');
      draft = { ...draftForCoaching(), starts: ['2026-10-05', '2026-10-12'] };
      return view();
    }
    if (path === '/coaching/commands') {
      const command = JSON.parse(options.body);
      assert.equal(command.revision, draft.revision);
      writes.push(command.kind);
      if (command.kind === 'send') {
        assert.equal(command.text, draft.messages.length ? followUp : prompt);
        draft.proposedPlan = draft.messages.length ? revised : null;
        draft.messages.push(
          { role: 'user', content: command.text },
          draft.proposedPlan
            ? {
                role: 'assistant',
                content: '',
                replyKind: 'proposal',
                templateOnly: true,
                planPreview: preview,
              }
            : { role: 'assistant', content: question, replyKind: 'clarification', questions },
        );
      } else if (command.kind === 'week') {
        assert.equal(command.start, '2026-10-05');
        assert.equal(command.extras, 'within');
        draft.week = { dates: plan.dates, text: 'Monday easy run. Tuesday strength.' };
      } else if (command.kind === 'format') {
        draft.savedPlanId = plan.id;
      }
      draft.revision += 2;
      draft.receipts.push({ id: command.operationId, kind: command.kind, status: 'completed' });
      return view();
    }
    if (path === '/training/accept') {
      writes.push('accept');
      assert.deepEqual(JSON.parse(options.body), {
        planId: plan.id,
        summaryRevision: 1,
        planRevision: 1,
      });
      Object.assign(plan, {
        documentPlan: document,
        reviewState: 'accepted',
        acceptedAt: '2026-10-05T12:00:00Z',
      });
      saved.onboarded = true;
      return response(saved);
    }
    if (path === '/workout-journal/session-states')
      return response({ planId: plan.id, revision: 1, sessions: [] });
    throw Error('Unexpected path ' + path);
  };
  const screen = await mount();
  t.after(async () => act(async () => screen.unmount()));
  for (const [label, value] of [
    ['First name', 'Alex'],
    ['Last name', 'Example'],
    ['Height (feet)', '5'],
    ['Height (inches)', '8'],
    ['Weight (lb)', '155.5'],
  ])
    await act(async () => input(screen, label).props.onChangeText(value));
  await chooseBirthday(screen, '1997-01-01');
  await act(async () => press(screen, 'Select gender'));
  await act(async () => press(screen, 'Male'));
  await act(async () => {
    press(screen, 'Submit profile');
    await flush();
  });
  assert.doesNotMatch(text(screen), /Before we begin|Try conversational planning/);
  assert.ok(input(screen, 'Message to coach'));
  assert.match(text(screen), /saved height, age, weight, and gender to OpenAI/);
  assert.equal(input(screen, 'Allow sharing & send').props.disabled, true);
  await act(async () => input(screen, 'Message to coach').props.onChangeText(prompt));
  await act(async () => {
    assert.match(text(screen), /saved height, age, weight, and gender/);
    press(screen, 'Allow sharing & send');
    press(screen, 'Allow sharing & send');
    await flush();
  });
  assert.deepEqual(writes, ['consent', 'send']);
  assert.ok(text(screen).includes(questions[0]));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  assert.ok(input(screen, 'Coaching options'));
  for (const label of [
    'Change start date',
    'Include both within time limit',
    'Refine the plan',
    'Show conversation history',
    'Stop coaching sharing',
    'Guided setup',
  ])
    assert.equal(screen.root.findAllByProps({ accessibilityLabel: label }).length, 0, label);

  assert.equal(input(screen, 'Send').props.disabled, true);
  assert.equal(input(screen, 'Message to coach').props.placeholder, 'Reply…');
  await act(async () => input(screen, 'Message to coach').props.onChangeText(followUp));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  await act(async () => {
    press(screen, 'Send');
    await flush();
  });
  const thread = screen.root
    .findAllByType('Text')
    .flatMap((node) => (typeof node.props.children === 'string' ? [node.props.children] : []));
  assert.match(text(screen), /Questions/);
  for (const item of questions) assert.ok(text(screen).includes(item));
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'View full reply' }).length, 0);
  const expectedTurns = [prompt, followUp, summary];
  assert.deepEqual(
    thread.filter((value) => expectedTurns.includes(value)),
    expectedTurns,
  );
  assert.equal(
    screen.root
      .findAllByType('Pressable')
      .filter((node) => node.props.accessibilityLabel === 'Create week').length,
    1,
  );
  assert.match(text(screen), /Uses two metered OpenAI requests/);
  for (const heading of ['Weekly template', 'Day', 'Training', 'Why this fits'])
    assert.ok(thread.includes(heading));
  for (const [day, workout] of schedule) {
    assert.ok(thread.includes(day));
    assert.ok(thread.includes(workout));
  }
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'View full plan' }).length, 0);
  assert.equal(draft.proposedPlan, revised);
  assert.deepEqual(writes, ['consent', 'send', 'send']);
  assert.doesNotMatch(text(screen), /Choose a week|Use this plan|Format week for tracking/);
  await act(async () => press(screen, 'Coaching options'));
  await act(async () => press(screen, 'Include both within time limit'));
  assert.deepEqual(writes, ['consent', 'send', 'send']);
  await act(async () => {
    press(screen, 'Create week');
    await flush();
  });
  assert.deepEqual(writes, ['consent', 'send', 'send', 'week', 'format', 'accept']);
  assert.equal(plan.reviewState, 'accepted');
  const card = input(screen, 'Session 1 on 2026-10-05');
  const session = document.days[0].sessions[0];
  const { min, max } = session.durationMinutes;
  assert.deepEqual(
    card.findAllByType('Text').map((node) => [node.props.children].flat().join('')),
    [session.title, `${min === max ? min : `${min}–${max}`} min`],
  );
  await act(async () => press(screen, 'Session 1 on 2026-10-05'));
  assert.ok(screen.root.findAllByType('Text').some((node) => node.props.children === session.goal));
});

test('older coaching proposals give faithful excerpts while saved clarification remains fully readable', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const draft = draftForCoaching();
  const legacyPlan = [
    '# Weekly outline',
    '| Day | Session |',
    '| --- | --- |',
    '| Mon | Easy run |',
    '| Tue | Rest |',
    'An optional detail about the original Saturday route.',
  ].join('\n');
  const clarification = [
    'Monday: confirm what equipment you can use.',
    'Tuesday: tell me if you want strength or an easier run.',
    'Clarification ends here without a question mark.',
  ].join('\n');
  const unrecognized = [
    'Build consistency with short practice sessions.',
    '',
    'Example strength session',
    'Detailed notes deliberately kept behind the full reply. '.repeat(8),
    'What equipment can you use?',
  ].join('\n');
  draft.messages = [
    { role: 'user', content: 'Plan a running week.' },
    { role: 'assistant', content: legacyPlan },
    { role: 'user', content: 'Tell me more about the sessions.' },
    { role: 'assistant', content: unrecognized, replyKind: 'clarification' },
    { role: 'user', content: 'My weekdays changed.' },
    { role: 'assistant', content: clarification },
  ];
  let reads = 0;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.method, 'GET');
    reads++;
    return coachingReply(draft);
  };
  let screen;
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(CoachingScreen, {
        userId: 'legacy-coaching-preview',
        accessToken: async () => 'synthetic-token',
        onReview: () => {},
      }),
    );
    await flush();
  });
  t.after(async () => act(async () => screen.unmount()));
  assert.match(text(screen), /Mon · Easy run/);
  assert.match(text(screen), /Clarification ends here without a question mark/);
  assert.match(text(screen), /What equipment can you use/);
  assert.doesNotMatch(text(screen), /Detailed notes deliberately kept/);
  await act(async () => press(screen, 'View full reply'));
  assert.match(text(screen), /Detailed notes deliberately kept/);
  await act(async () => press(screen, 'Hide full reply'));
  assert.doesNotMatch(text(screen), /optional detail about the original Saturday route/);
  assert.equal(screen.root.findAllByProps({ accessibilityLabel: 'Create week' }).length, 0);
  await act(async () => press(screen, 'View full plan'));
  assert.match(text(screen), /optional detail about the original Saturday route/);
  await act(async () => press(screen, 'Hide full plan'));
  assert.doesNotMatch(text(screen), /optional detail about the original Saturday route/);
  assert.equal(reads, 1);
});

test('leaving while first consent is in flight preserves the typed prompt and never sends it on return', async (t) => {
  globalThis.__fitquestSecure.clear();
  const { CoachingScreen } = await import('../src/features/coaching/CoachingScreen.tsx');
  const prompt = 'Help me build running endurance.';
  let approve,
    draft = null,
    paid = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/consent'))
      return new Promise((resolve) => {
        approve = resolve;
      });
    if (url.endsWith('/commands')) paid++;
    return coachingReply(draft);
  };
  const screen = await mount(() =>
    React.createElement(CoachingScreen, {
      userId: 'consent-interruption',
      accessToken: async () => 'alice-token',
      onReview() {},
    }),
  );
  t.after(async () => act(async () => screen.unmount()));
  await act(async () => input(screen, 'Message to coach').props.onChangeText(prompt));
  await act(async () => {
    press(screen, 'Allow sharing & send');
    await flush();
  });
  await act(async () => {
    for (const listener of globalThis.__fitquestAppStateListeners) listener('background');
    draft = draftForCoaching();
    approve(coachingReply(draft));
    await flush();
    for (const listener of globalThis.__fitquestAppStateListeners) listener('active');
    await flush();
  });
  assert.equal(paid, 0);
  assert.equal(input(screen, 'Message to coach').props.value, prompt);
  assert.ok(input(screen, 'Send'));
});

test('guided intake already on this device stays available and a remote one blocks paid coaching without losing the prompt', async () => {
  const { privateCoachingDrafts } =
    await import('../src/features/onboarding/onboardingDraftStorage.ts');
  for (const local of [true, false]) {
    globalThis.__fitquestSecure.clear();
    const userId = local ? 'guided-local' : 'guided-remote';
    resetAuth({ ...alice, user: { ...alice.user, id: userId } });
    const guided = onboardingFixture();
    if (local)
      await privateDrafts.write(userId, {
        conversationId: guided.id,
        text: 'Existing answer',
        pending: null,
        savedAt: Date.now(),
      });
    let consent = 0,
      coachingReads = 0,
      paid = 0;
    const response = (value) => ({ ok: true, status: 200, json: async () => value });
    globalThis.fetch = async (url) => {
      if (url.endsWith('/profile')) return response({ profile: payload });
      if (url.endsWith('/training'))
        return response({ summary: null, plans: [], coachingAvailable: true });
      if (url.endsWith('/coaching')) {
        coachingReads++;
        return coachingReply(null);
      }
      if (url.endsWith('/coaching/consent')) {
        consent++;
        return { ok: false, status: 409, json: async () => ({ code: 'coaching_existing_draft' }) };
      }
      if (url.endsWith('/coaching/commands')) paid++;
      if (url.endsWith('/onboarding')) return response(guided);
      throw Error('Unexpected path');
    };
    const screen = await mount();
    try {
      if (local) {
        assert.match(text(screen), /Before we begin/);
        assert.equal(coachingReads, 0);
        assert.equal((await privateDrafts.read(userId)).text, 'Existing answer');
      } else {
        await act(async () =>
          input(screen, 'Message to coach').props.onChangeText('Keep this prompt.'),
        );
        await act(async () => {
          press(screen, 'Allow sharing & send');
          await flush();
        });
        assert.equal(consent, 1);
        assert.equal(paid, 0);
        await act(async () => press(screen, 'Resume guided setup'));
        assert.match(text(screen), /Before we begin/);
        assert.equal((await privateCoachingDrafts.read(userId)).text, 'Keep this prompt.');
      }
    } finally {
      await act(async () => screen.unmount());
    }
  }
});
