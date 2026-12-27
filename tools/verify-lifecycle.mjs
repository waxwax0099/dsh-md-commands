// Offline lifecycle harness for dsh-md-commands client.js.
// Loads the plugin's real client bundle plus the REAL host modules
// (@deepseek-ai/cordis, @deepseek-ai/dsh-client-ui-slots/client,
// @deepseek-ai/dsh-client-ui-renderer) inside a minimal window shim, provides
// stub `locale` / `configForms` faces, and asserts the sidebar-entry toggle
// behaviour against the real SlotCore/SlotRegistry (inject/registration/
// cleanup/re-registration).
//
// Run: node tools/verify-lifecycle.mjs
// (the DSH installation is located automatically; set DSH_INSTALL_DIR to the
// @deepseek-ai/dsh package directory to override)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)); // <workspace>/tools
const pluginRoot = path.resolve(here, '..', 'dsh-md-commands');

// The slots/renderer clients ship inside the DSH installation itself, not in
// the plugin's deps, so locate the installed @deepseek-ai/dsh package and
// return its nested host-modules scope directory:
//   1. DSH_INSTALL_DIR env var (path to the @deepseek-ai/dsh package root)
//   2. `npm root -g` + /@deepseek-ai/dsh
//   3. Well-known global-install locations (Windows / common Unix layouts)
function findHostModulesScope() {
  const bundles = ['dsh-client-ui-slots', 'dsh-client-ui-renderer'];
  const hasBundles = (scope) => bundles.every((name) =>
    fs.existsSync(path.join(scope, name, 'lib', 'client.js')));
  const roots = [];
  if (process.env.DSH_INSTALL_DIR) roots.push(process.env.DSH_INSTALL_DIR);
  try {
    // Constant command string, no user input — no injection surface.
    const npmRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    if (npmRoot) roots.push(path.join(npmRoot, '@deepseek-ai', 'dsh'));
  } catch { /* npm missing or blocked from PATH — fall through */ }
  if (process.env.APPDATA) {
    roots.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'));
  }
  roots.push(
    path.join(homedir(), '.npm-global', 'lib', 'node_modules', '@deepseek-ai', 'dsh'),
    '/usr/local/lib/node_modules/@deepseek-ai/dsh',
    '/usr/lib/node_modules/@deepseek-ai/dsh',
  );
  for (const root of roots) {
    const scope = path.join(root, 'node_modules', '@deepseek-ai');
    if (hasBundles(scope)) return scope;
  }
  console.error(`verify-lifecycle: cannot locate the DSH installation.
Expected the host client bundles under <dsh-package>/node_modules/@deepseek-ai/:
${bundles.map((name) => `  - ${name}/lib/client.js`).join('\n')}
Tried (in order):
${roots.map((root) => `  - ${root}`).join('\n') || '  (none)'}
Set DSH_INSTALL_DIR to your @deepseek-ai/dsh package directory and retry, e.g.:
  DSH_INSTALL_DIR=/usr/lib/node_modules/@deepseek-ai/dsh node tools/verify-lifecycle.mjs`);
  process.exit(1);
}
const dshNm = findHostModulesScope();
console.log(`verify-lifecycle: host modules ${dshNm}`);
const cordisUrl = pathToFileURL(path.join(pluginRoot, 'node_modules', '@deepseek-ai', 'cordis', 'lib', 'index.js')).href;
const cordis = await import(cordisUrl);

// ---------------------------------------------------------------------------
// window.__ModuleLoader__ shim that captures loaded modules instead of
// registering them with the host.
// ---------------------------------------------------------------------------
const modules = new Map();
globalThis.window = {
  __ModuleLoader__: {
    load(mod) {
      if (modules.has(mod.id)) throw new Error(`duplicate module id ${mod.id}`);
      modules.set(mod.id, mod);
    },
  },
};

function loadBundle(file) {
  const code = fs.readFileSync(file, 'utf8');
  new Function('window', code)(globalThis.window);
}

loadBundle(path.join(dshNm, 'dsh-client-ui-slots', 'lib', 'client.js'));
loadBundle(path.join(dshNm, 'dsh-client-ui-renderer', 'lib', 'client.js'));
loadBundle(path.join(pluginRoot, 'client.js'));

// ---------------------------------------------------------------------------
// require shim for the bundle factories.
// ---------------------------------------------------------------------------
const reactStub = {
  createElement: (...args) => ({ $$el: args }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useRef: (init) => ({ current: init }),
  Fragment: 'fragment',
  createContext: () => ({ Provider: 'provider', Consumer: 'consumer' }),
  Component: class Component {},
  useLayoutEffect: () => {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useDebugValue: () => {},
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  useContext: () => null,
};
const jsxStub = {
  Fragment: 'fragment',
  jsx: (type, props, key) => ({ $$jsx: type, props, key }),
  jsxs: (type, props, key) => ({ $$jsx: type, props, key }),
};
const requireShim = (spec) => {
  switch (spec) {
    case 'react':
      return reactStub;
    case 'react/jsx-runtime':
      return jsxStub;
    case 'react-dom':
    case 'react-dom/client':
      return {};
    case '@deepseek-ai/cordis':
      return cordis;
    case '@deepseek-ai/dsh-client-ui-slots/client': {
      const mod = modules.get('@deepseek-ai/dsh-client-ui-slots');
      if (!mod) throw new Error('slots bundle not captured');
      return mod.factory(() => { throw new Error('unexpected require from slots bundle'); });
    }
    default:
      throw new Error(`harness: no stub for require(${spec})`);
  }
};

const rendererModule = modules.get('@deepseek-ai/dsh-client-ui-renderer')
  .factory(requireShim);
const pluginModule = modules.get('dsh-md-commands').factory(requireShim);

// ---------------------------------------------------------------------------
// Build a real cordis context with the faces the plugin injects.
// ---------------------------------------------------------------------------
const ctx = new cordis.Context();

const registry = new rendererModule.SlotRegistry(ctx);
// Service self-registers; ctx.slots may surface through cordis proxies, so
// compare on the shared SlotCore rather than instance identity.
const core = registry._core;
if (ctx.slots._core !== core) throw new Error('ctx.slots is not the registry');
const declare = (name, spec) => {
  const rec = core.record(name);
  rec.spec = spec;
  rec.declaredBy = '(harness)';
  rec.declarationEpoch += 1;
  core.notifyDeclaration(rec);
};
declare('plugins.bundle.config', { kind: 'keyed', scope: 'main' });
declare('main', { kind: 'keyed', scope: 'main' });
declare('sidebar.panellist', { kind: 'list', scope: 'main' });

const localeStub = {
  dictionaries: new Map(),
  register(ns, dict) {
    this.dictionaries.set(ns, dict);
    return () => this.dictionaries.delete(ns);
  },
  bind(ns) {
    return (key) => {
      const dict = this.dictionaries.get(ns);
      return dict?.[key] ?? key;
    };
  },
};

// ConfigForm stub: one form per namespace, revision-fenced snapshots, queued
// `mutate([{op:'set',path,value}])` writes that notify subscribers — the same
// face @deepseek-ai/dsh-client-ui-settings exposes.
const forms = new Map();
function getForm(ns) {
  if (forms.has(ns)) return forms.get(ns);
  const listeners = new Set();
  const state = { status: 'loading', value: undefined, revision: 0, writable: true };
  const form = {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async mutate(ops) {
      if (state.status !== 'ready') return false;
      let next = { ...state.value };
      for (const op of ops) {
        if (op.op !== 'set') throw new Error(`stub supports op:'set' only, got ${op.op}`);
        next = { ...next };
        let cursor = next;
        for (const key of op.path.slice(0, -1)) cursor = cursor[key] ??= {};
        cursor[op.path.at(-1)] = op.value;
      }
      state.value = next;
      state.revision += 1;
      for (const listener of [...listeners]) {
        try { listener(); } catch (error) { console.error(error); }
      }
      return true;
    },
    // Harness control: emulate the host folding a new snapshot in.
    __setSnapshot(partial) {
      Object.assign(state, partial);
      state.revision += 1;
      for (const listener of [...listeners]) listener();
    },
    __listenerCount: () => listeners.size,
  };
  forms.set(ns, form);
  return form;
}

// whileServed stub: arms the plugin's register callback; the harness decides
// when the host is "serving" the namespaces, mirroring the real settings
// client (page alive only while the host serves a listed namespace).
let serving = false;
const armedHandles = [];
const configFormsStub = {
  get: (ns) => getForm(ns),
  whileServed(namespaces, register) {
    const handle = { namespaces: new Set(namespaces), register, cleanup: null, active: false };
    armedHandles.push(handle);
    return ctx.effect(() => {
      handle.active = true;
      if (serving) handle.cleanup = handle.register(new Set(handle.namespaces));
      return () => {
        handle.cleanup?.();
        handle.cleanup = null;
        handle.active = false;
      };
    }, 'harness.whileServed');
  },
};

function provideFace(name, value) {
  try { ctx[name] = value; } catch { /* proxy may reject plain sets */ }
  if (ctx[name] !== value) {
    ctx.provide(name, value);
    if (ctx[name] !== value) throw new Error(`harness: cannot provide face ${name}`);
  }
}
provideFace('locale', localeStub);
provideFace('configForms', configFormsStub);

function serve(ns) {
  serving = true;
  for (const handle of armedHandles) {
    if (handle.active && !handle.cleanup && handle.namespaces.has(ns)) {
      handle.cleanup = handle.register(new Set(handle.namespaces));
    }
  }
}
function unserve() {
  serving = false;
  for (const handle of armedHandles) {
    if (handle.cleanup) {
      const cleanup = handle.cleanup;
      handle.cleanup = null;
      cleanup();
    }
  }
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------
const assert = (cond, message) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
  console.log(`ok - ${message}`);
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const snapshotEntries = (slot) => {
  const nodes = core.snapshot(slot);
  return nodes[0]?.occupants?.filter((o) => o.active) ?? [];
};

assert(Array.isArray(pluginModule.inject)
  && pluginModule.inject.join(',') === 'slots,locale,configForms,connection',
'plugin module declares inject faces [slots, locale, configForms, connection]');
assert(typeof pluginModule.apply === 'function', 'plugin module exports apply(ctx)');

// Start the plugin the way the host does: module apply inside an effect.
// The harness has not started "serving" yet, so the armed page stays dormant.
ctx.effect(() => {
  pluginModule.apply(ctx);
}, 'mdc.apply');

const NS = 'dsh-md-commands';
const form = getForm(NS);

// 1) Config not yet served → no page, no sidebar entry.
assert(snapshotEntries('main').length === 0, 'before serve: main slot empty');
assert(snapshotEntries('sidebar.panellist').length === 0, 'before serve: sidebar empty');

// 2) Host starts serving the plugin config (ready, switch default on).
form.__setSnapshot({ status: 'ready', value: { showSidebarEntry: true } });
serve(NS);
await tick();

const mainEntries = snapshotEntries('main');
const configEntries = snapshotEntries('plugins.bundle.config');
const sideEntries = snapshotEntries('sidebar.panellist');
assert(mainEntries.length === 1 && mainEntries[0].key === 'md-commands',
  'served: main page registered (keyed md-commands)');
assert(configEntries.length === 1 && configEntries[0].key === 'dsh-md-commands',
  'served: settings card registered (keyed dsh-md-commands)');
assert(sideEntries.length === 1
  && sideEntries[0].id === 'md-commands'
  && sideEntries[0].order === 40
  && typeof core.entries('sidebar.panellist')[0].options.label === 'function',
  'served: sidebar entry registered (id md-commands, order 40, label fn)');

// 3) Toggle OFF through the real mutate() face (as the switch button does).
const acceptedOff = await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: false }]);
assert(acceptedOff === true, 'mutate(showSidebarEntry:false) accepted');
await tick();
assert(snapshotEntries('sidebar.panellist').length === 0,
  'toggle off: sidebar entry removed');
assert(snapshotEntries('main').length === 1, 'toggle off: main page kept');
assert(snapshotEntries('plugins.bundle.config').length === 1, 'toggle off: settings card kept');

// 4) Toggle ON again — entry comes back, still a single entry (no duplicate).
const acceptedOn = await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: true }]);
assert(acceptedOn === true, 'mutate(showSidebarEntry:true) accepted');
await tick();
const sideAgain = snapshotEntries('sidebar.panellist');
assert(sideAgain.length === 1 && sideAgain[0].id === 'md-commands',
  'toggle on: sidebar entry restored, exactly one entry');

// 5) Rapid toggle sequence (off→on→off) — no leaked duplicates or listeners.
await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: false }]);
await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: true }]);
await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: false }]);
await tick();
assert(snapshotEntries('sidebar.panellist').length === 0,
  'rapid toggles: sidebar empty after final off');
assert(form.__listenerCount() === 1, 'rapid toggles: single form subscription retained');

// 6) Back on, then host stops serving the config → everything unregisters.
await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: true }]);
await tick();
assert(snapshotEntries('sidebar.panellist').length === 1, 'before unserve: sidebar present');
unserve();
await tick();
assert(snapshotEntries('main').length === 0, 'unserved: main page unregistered');
assert(snapshotEntries('plugins.bundle.config').length === 0, 'unserved: settings card unregistered');
assert(snapshotEntries('sidebar.panellist').length === 0, 'unserved: sidebar entry unregistered');
assert(form.__listenerCount() === 0, 'unserved: form subscription released');

// 7) Serve again — full restart works (host re-serves the namespace).
serve(NS);
await tick();
assert(snapshotEntries('sidebar.panellist').length === 1
  && snapshotEntries('main').length === 1
  && snapshotEntries('plugins.bundle.config').length === 1,
  're-served: all three registrations restored');

// 8) Stop serving while hidden — cleanup must not throw on the absent entry.
await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: false }]);
await tick();
unserve();
await tick();
assert(snapshotEntries('sidebar.panellist').length === 0
  && snapshotEntries('main').length === 0,
  'stop while hidden: clean unwind without throwing');

console.log('\nAll lifecycle assertions passed.');
