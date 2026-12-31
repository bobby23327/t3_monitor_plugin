import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {SourceTextModule} from 'node:vm';
import {bootDesktop} from './desktop-guard.mjs';
import {createPluginSlot} from './plugin-slot.mjs';
import * as stable0118 from './adapters/0118.mjs';
import * as nightly6120 from './adapters/6120.mjs';
import * as nightly6517 from './adapters/6517.mjs';
import * as nightly6546 from './adapters/6546.mjs';
import * as nightly6746 from './adapters/6746.mjs';

export const adapters = [nightly6746, stable0118, nightly6546, nightly6517, nightly6120];
export const digest = data => createHash('sha256').update(data).digest('hex');
export const pluginFile = 'assets/t3-plugins-v1.js';
export const marker = '<!-- T3C plugin host v1 -->';
export function adapterFor(version) {
  const adapter = adapters.find(a => a.version === version);
  assert.ok(adapter, 'No tested frontend adapter for T3 Code ' + version + '. Use the bundled frontend.');
  return adapter;
}

function linkPluginFiles(files, bindings, hostPaths) {
  const hostImports = [...bindings.matchAll(/^import \{([^}]+)\} from "([^"]+)";$/gm)];
  const externals = hostPaths.map(specifier => {
    const declarations = hostImports.filter(([, , from]) => from === specifier);
    assert.ok(declarations.length, 'Missing adapter imports from ' + specifier);
    const names = declarations.flatMap(([, imports]) => imports.split(',').map(binding => binding.trim().split(/\s+/)[0]));
    return [specifier, [...new Set(names)]];
  });

  // The offline UI harness also consumes this synchronous API. Link in a
  // short-lived Node process so callers only receive files after validation.
  const source = `
import fs from 'node:fs';
import {posix as path} from 'node:path';
import {SourceTextModule, SyntheticModule} from 'node:vm';
const {files, externals} = JSON.parse(fs.readFileSync(0, 'utf8'));
const modules = new Map(files.map(([name, source]) => [name, new SourceTextModule(source, {identifier: name})]));
const host = new Map(externals.map(([name, exports]) => [name, new SyntheticModule(exports, () => {}, {identifier: name})]));
function resolve(specifier, importer) {
  if (host.has(specifier)) return host.get(specifier);
  if (/^\\.\\.?\\//.test(specifier)) {
    const module = modules.get(path.join(path.dirname(importer.identifier), specifier));
    if (module) return module;
  }
  throw Error('Cannot link ' + specifier + ' from ' + importer.identifier);
}
for (const module of modules.values()) {
  if (module.status === 'unlinked') await module.link(resolve);
}
`;
  const result = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', source], {
    input: JSON.stringify({files: [...files].map(([name, data]) => [name, data.toString('utf8')]), externals}),
    encoding: 'utf8', windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr.trim() || 'Plugin module linking failed: ' + result.signal);
}

export function pluginFiles(root,adapter=nightly6746,base='../') {
  const runs=fs.readFileSync(path.join(root,'runs.mjs'),'utf8');
  const logic='t3-runs-'+digest(runs).slice(0,16)+'.js';
  const fleet=fs.readFileSync(path.join(root,'fleet.mjs'),'utf8');
  const data='t3-fleet-'+digest(fleet).slice(0,16)+'.js';
  const overview=fs.readFileSync(path.join(root,'overview.mjs'),'utf8');
  const board='t3-overview-'+digest(overview).slice(0,16)+'.js';
  const qStore=fs.readFileSync(path.join(root,'queue-store.mjs'),'utf8');
  const qStoreFile='t3-queue-store-'+digest(qStore).slice(0,16)+'.js';
  const qBar=fs.readFileSync(path.join(root,'queue-bar.mjs'),'utf8');
  const qBarFile='t3-queue-bar-'+digest(qBar).slice(0,16)+'.js';
  const core = fs.readFileSync(path.join(root, 'monitor.mjs'), 'utf8')
    .replace("from './runs.mjs'", "from './"+logic+"'")
    .replace("from './fleet.mjs'", "from './"+data+"'")
    .replace("from './queue-store.mjs'", "from './"+qStoreFile+"'");
  assert.ok(core.includes(data),'Missing dashboard import');
  assert.ok(core.includes(logic),'Missing run analysis import');
  assert.ok(core.includes(qStoreFile),'Missing queue store import');
  const work=fs.readFileSync(path.join(root,'work.mjs'),'utf8');
  const panel='t3-work-'+digest(work).slice(0,16)+'.js';
  const ui = fs.readFileSync(path.join(root, 'metrics.mjs'), 'utf8');
  const widgets = fs.readFileSync(path.join(root,'widgets.mjs'),'utf8');
  const views = 't3-widgets-' + digest(widgets).slice(0,16) + '.js';
  const file = 't3-monitor-' + digest(core).slice(0, 16) + '.js';
  const bindings = adapter.localBindings(base);
  const entry = `${bindings}
import {createPluginApi} from "./${file}";
import {createOverview} from "./${board}";
import {createWork} from "./${panel}";
import {createWidgets} from "./${views}";
import {createQueueStore} from "./${qStoreFile}";
import {createQueueBar} from "./${qBarFile}";\n${ui}
let sharedQueueStore;
function getQueueStore() {
  if (sharedQueueStore === undefined) {
    sharedQueueStore = typeof createQueueHost === 'function' ? createQueueStore(createQueueHost()) : null;
  }
  return sharedQueueStore;
}
function createReservedQueue(React, queueStore, QueueBar) {
  const isVisible = () => queueStore.get().visible;
  return function ReservedQueue({fallback, ...props}) {
    const visible = React.useSyncExternalStore(queueStore.subscribe, isVisible);
    const [reserved, setReserved] = React.useState(fallback != null);
    React.useEffect(() => {
      if (visible) {
        localStorage.setItem('t3c-queue-reserved', '1');
        setReserved(false);
      } else if (reserved) {
        // The first snapshot can arrive after the lazy module has resolved.
        const timer = setTimeout(() => setReserved(false), 6000);
        return () => clearTimeout(timer);
      } else {
        localStorage.removeItem('t3c-queue-reserved');
      }
    }, [visible, reserved]);
    return visible ? React.createElement(QueueBar, props) : reserved ? fallback : null;
  };
}
function createSurface(host) {
  const api = createPluginApi({...host,workspace:localWorkspace(host.workspace)});
  const queueStore = host.queueStore ?? getQueueStore();
  const widgets = createWidgets(api,createOverview(api),queueStore);
  Object.assign(widgets,createWork(api,widgets.locate));
  if (queueStore) {
    const QueueBar = createQueueBar({React:host.React,queueStore,locate:widgets.locate});
    widgets.queue = host.embedded && host.queueStore === undefined ? createReservedQueue(host.React, queueStore, QueueBar) : QueueBar;
  } else widgets.queue = () => null;
  const Metrics = createMetrics(api,widgets);
  return function Surface(props) {
    return host.React.createElement(props.surface ? widgets[props.surface] : Metrics,props);
  };
}
const surfaces = new WeakMap();
export function activate(host) {
  if (host.apiVersion !== 1 || host.queueStore !== undefined ||
      (!host.embedded && (host.observe || host.workspace))) return createSurface(host);
  let byMode = surfaces.get(host.React);
  if (!byMode) surfaces.set(host.React, byMode = {});
  const mode = host.observe ? 'full' : 'lite';
  return byMode[mode] ??= createSurface(host);
}
`;
  const files = new Map([['assets/'+data,Buffer.from(fleet)],['assets/'+board,Buffer.from(overview)],
    ['assets/'+logic,Buffer.from(runs)],['assets/'+qStoreFile,Buffer.from(qStore)],
    ['assets/'+qBarFile,Buffer.from(qBar)],['assets/'+panel,Buffer.from(work)],
    ['assets/' + file, Buffer.from(core)], ['assets/'+views,Buffer.from(widgets)], [pluginFile, Buffer.from(entry)]]);
  linkPluginFiles(files, bindings, [base + adapter.react, base + adapter.store]);
  return files;
}

export function hostFiles(adapter, get) {
  for (const [name, hash] of Object.entries(adapter.hashes)) {
    assert.equal(digest(get(name)), hash, 'Unexpected host asset: ' + name);
  }
  const files = new Map();
  const imports = {};
  for(const [name,adapt] of [[adapter.chat,adapter.adaptChat],[adapter.sidebar,adapter.adaptSidebar],
                            [adapter.timeline,adapter.adaptTimeline]]) {
    const code = adapt(get(name).toString('utf8'),createPluginSlot.toString());
    new SourceTextModule(code);
    files.set(name,Buffer.from(code));
    imports['/'+name] = '/'+name+'?v='+digest(code).slice(0,16);
  }

  // The old renderer must not execute before the desktop reports its own version.
  const original = get('index.html').toString('utf8');
  const entries = [...original.matchAll(/<script type="module" crossorigin src="(\/assets\/[\w.-]+\.js)"><\/script>/g)];
  assert.equal(entries.length, 1, 'Expected one desktop client entry');
  assert.equal(original.match(/<script type="module"/g)?.length, 1);
  assert.ok(!original.includes('type="importmap"'));
  const [tag, url] = entries[0];
  get(url.slice(1));
  const source = 'await (' + bootDesktop.toString() + ')(window.desktopBridge, ' +
    JSON.stringify(adapter.version) + ', () => import(' + JSON.stringify(url) + '));';
  new SourceTextModule(source);
  const index = original
    .replace(/\s*<link rel="modulepreload"[^>]+>/g, '')
    .replace(tag, () => marker + '\n    <script type="importmap">' +
      JSON.stringify({imports}) + '</script>\n    <script type="module">' + source + '</script>');
  files.set('index.html',Buffer.from(index));
  return files;
}
