import assert from 'node:assert/strict';
import { beforeEach } from 'node:test';

beforeEach((t) =>
  t.mock.timers.enable({
    apis: ['Date'],
    now: new Date('2026-10-04T12:00:00Z'),
  }),
);
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

process.env.EXPO_PUBLIC_API_URL = 'https://fitquest-api.example';

export const alice = {
  user: {
    id: 'alice',
    email: 'alice@example.test',
    email_confirmed_at: '2026-10-02T12:00:00Z',
  },
  access_token: 'alice-token',
};

export const bob = {
  user: {
    id: 'bob',
    email: 'bob@example.test',
    email_confirmed_at: '2026-10-02T12:00:00Z',
  },
  access_token: 'bob-token',
};

export const mock = {
  preferenceHandler: async (_url, options) => ({
    status: 200,
    json: async () => ({
      weightUnit: options?.body ? JSON.parse(options.body).weightUnit : 'lb',
      revision: options?.body ? 1 : 0,
    }),
  }),
  resetHandler: async () => ({
    ok: true,
    status: 200,
    json: async () => ({ dataVersion: null, operationId: null }),
  }),
  authListener: undefined,
  session: alice,
  restore: async () => ({ data: { session: mock.session }, error: null }),
  verify: async () => ({
    data: { user: mock.session?.user ?? null },
    error: null,
  }),
  loginError: null,
  logoutError: null,
  signupCalls: 0,
};
let flowFetch = globalThis.fetch;

Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  get: () => {
    const implementation = flowFetch;
    return async (url, options) =>
      String(url).endsWith('/account-preferences')
        ? mock.preferenceHandler(url, options)
        : /\/account\/reset(?:\/cancel)?$/.test(String(url))
          ? mock.resetHandler(url, options)
          : implementation(url, options);
  },
  set: (fn) => {
    flowFetch = fn;
  },
});

globalThis.__fitquestSecure = new Map();

globalThis.__fitquestAppStateListeners = new Set();

globalThis.__fitquestTestClient = {
  auth: {
    onAuthStateChange: (callback) => {
      mock.authListener = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getSession: () => mock.restore(),
    getUser: (token) => mock.verify(token),
    startAutoRefresh() {},
    stopAutoRefresh() {},
    signOut: async () => {
      if (mock.logoutError) return { error: mock.logoutError };
      mock.session = null;
      mock.authListener('SIGNED_OUT', null);
      return { error: null };
    },
    signInWithPassword: async () => {
      if (mock.loginError) return { data: { session: null }, error: mock.loginError };
      mock.session = bob;
      mock.authListener('SIGNED_IN', bob);
      return { data: { session: bob }, error: null };
    },
    signUp: async () => {
      mock.signupCalls++;
      return { data: { session: null }, error: null };
    },
    setSession: async () => {
      mock.session = alice;
      mock.authListener('SIGNED_IN', alice);
      return { data: { session: alice }, error: null };
    },
  },
};

const native = `export const Image='Image', View='View', Text='Text', TextInput='TextInput', Pressable='Pressable', ScrollView='ScrollView', Modal='Modal', KeyboardAvoidingView='KeyboardAvoidingView';
  export const AccessibilityInfo={setAccessibilityFocus(){},async isReduceMotionEnabled(){return false}};export const findNodeHandle=()=>null;
  export const Easing={in:f=>f,out:f=>f,cubic:x=>x**3,quad:x=>x**2};
  export const Animated={
    View:'AnimatedView',
    Value:class {
      constructor(value){this.value=value}
      setValue(value){this.value=value}
      stopAnimation(){}
      interpolate({outputRange}){return {value:this,outputRange}}
    },
    timing(value,config){return {start(done){value.setValue(config.toValue);done?.({finished:true})}}}
  };
  export const Platform={OS:'ios'}; export const useWindowDimensions=()=>({width:globalThis.__fitquestWidth??375,height:812,fontScale:(globalThis.__fitquestFontScale??1)});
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

export const { ProfileIntakeForm } = await import('../src/features/account/ProfileIntakeForm.tsx');

export const { BirthdayPicker } = await import('../src/features/account/BirthdayPicker.tsx');

export const { AccountPanel } = await import('../src/features/account/AccountPanel.tsx');

export const { default: App } = await import('../App.tsx');

export const { OnboardingScreen } = await import('../src/features/onboarding/OnboardingScreen.tsx');

export const { TrainingScreen } = await import('../src/features/training/TrainingScreen.tsx');

export const { parsePlainOutline } =
  await import('../../backend/src/features/planning/plainOutline.ts');

export const { privateDrafts } =
  await import('../src/features/onboarding/onboardingDraftStorage.ts');

export const payload = {
  firstName: 'Alex',
  lastName: 'Example',
  height: { value: 68, unit: 'in' },
  age: 29,
  weight: { value: 155.5, unit: 'lb' },
  gender: 'Prefer not to say',
  ageCapturedAt: '2026-10-02T12:00:00Z',
  updatedAt: '2026-10-02T12:00:00Z',
};

export const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
};

export function input(screen, label) {
  return (
    screen.root
      .findAllByProps({ accessibilityLabel: label })
      .filter((n) => typeof n.type === 'string')
      .at(-1) ?? screen.root.findByProps({ accessibilityLabel: label })
  );
}

export function text(screen) {
  return JSON.stringify(screen.toJSON());
}

export const press = (screen, label) => input(screen, label).props.onPress();

export async function exerciseInfoText(screen, name) {
  await act(async () => press(screen, `Information for ${name}`));
  const content = renderedTrainingText(screen);
  await act(async () => press(screen, `Close information for ${name}`));
  return content;
}

export async function chooseBirthday(screen, date) {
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

export async function signOutThroughAccount(screen) {
  await act(async () => press(screen, 'Account'));
  await act(async () => press(screen, 'Sign out'));
  assert.ok(input(screen, 'Stay signed in'));
  await act(async () => {
    press(screen, 'Confirm sign out');
    await flush();
  });
}

export function resetAuth(next = null) {
  mock.session = next;
  mock.loginError = mock.logoutError = null;
  mock.signupCalls = 0;
  mock.restore = async () => ({ data: { session: mock.session }, error: null });
  mock.verify = async () => ({
    data: { user: mock.session?.user ?? null },
    error: null,
  });
}

export async function mount(Component = AccountPanel) {
  let screen;
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Component));
    await flush();
  });
  return screen;
}

export async function credentials(screen) {
  await act(async () => {
    input(screen, 'Email').props.onChangeText('bob@example.test');
    input(screen, 'Password').props.onChangeText('synthetic-password');
  });
}

export function renderedTrainingText(screen) {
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
