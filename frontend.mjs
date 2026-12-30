import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {SourceTextModule} from 'node:vm';
import {bootDesktop} from './desktop-guard.mjs';
import {createPluginSlot} from './plugin-slot.mjs';
import * as nightly6120 from './adapters/6120.mjs';
import * as nightly6517 from './adapters/6517.mjs';
import * as nightly6546 from './adapters/6546.mjs';
import * as nightly6746 from './adapters/6746.mjs';

export const adapters = [nightly6746, nightly6546, nightly6517, nightly6120];
export const digest = data => createHash('sha256').update(data).digest('hex');
export const pluginFile = 'assets/t3-plugins-v1.js';
export const marker = '<!-- T3C plugin host v1 -->';
export function adapterFor(version) {
  const adapter = adapters.find(a => a.version === version);
  assert.ok(adapter, 'No tested frontend adapter for T3 Code ' + version + '. Use the bundled frontend.');
  return adapter;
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
  const entry = `${adapter.localBindings(base)}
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
export function activate(host) {
  const api = createPluginApi({...host,workspace:localWorkspace(host.workspace)});
  const queueStore = host.queueStore ?? getQueueStore();
  const widgets = createWidgets(api,createOverview(api),queueStore);
  Object.assign(widgets,createWork(api,widgets.locate));
  widgets.queue = queueStore ? createQueueBar({React:host.React,queueStore,locate:widgets.locate}) : () => null;
  const Metrics = createMetrics(api,widgets);
  return function Surface(props) {
    return host.React.createElement(props.surface ? widgets[props.surface] : Metrics,props);
  };
}
`;
  new SourceTextModule(runs);
  new SourceTextModule(fleet);
  new SourceTextModule(overview);
  new SourceTextModule(qStore);
  new SourceTextModule(qBar);
  new SourceTextModule(work);
  new SourceTextModule(core);
  new SourceTextModule(widgets);
  new SourceTextModule(entry);
  // Publish the immutable dependency first and switch the entry in one rename.
  return new Map([['assets/'+data,Buffer.from(fleet)],['assets/'+board,Buffer.from(overview)],
    ['assets/'+logic,Buffer.from(runs)],['assets/'+qStoreFile,Buffer.from(qStore)],
    ['assets/'+qBarFile,Buffer.from(qBar)],['assets/'+panel,Buffer.from(work)],
    ['assets/' + file, Buffer.from(core)], ['assets/'+views,Buffer.from(widgets)], [pluginFile, Buffer.from(entry)]]);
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
