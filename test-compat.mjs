import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';
import {adapterFor, adapters, digest, hostFiles, marker, pluginFile, pluginFiles} from './frontend.mjs';
import {bootDesktop} from './desktop-guard.mjs';
import {createPluginSlot} from './plugin-slot.mjs';
import {createPluginApi} from './monitor.mjs';

const root = fs.realpathSync.native(import.meta.dirname);
const a = adapters[0];
const stable = adapterFor('0.1.18');
const prefix = 'apps/server/dist/client/';
const entryAsset = 'assets/index-synthetic.js';
const unchanged = source => source;

function fixtureHost(adapter) {
  const assets = new Map([['index.html', Buffer.from(
    '<!doctype html><meta charset="utf-8"><link rel="modulepreload" href="/assets/main.js">' +
    '<script type="module" crossorigin src="/' + entryAsset + '"></script>' +
    '<div id="root"><div id="boot-shell"></div></div>')]]);
  for (const name of [entryAsset, adapter.chat, adapter.sidebar, adapter.timeline, adapter.store, adapter.react]) {
    assets.set(name, Buffer.from('export {};'));
  }
  const hashes = Object.fromEntries([...assets].map(([name, data]) => [name, digest(data)]));
  return {assets, hashes};
}

const {assets, hashes} = fixtureHost(a);
const html = hostFiles({...a, hashes, adaptChat:unchanged, adaptSidebar:unchanged, adaptTimeline:unchanged},
  name => assets.get(name)).get('index.html').toString('utf8');
const [script] = html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g);
assert.ok(script[1].includes(bootDesktop.toString()));
assert.doesNotMatch(html, /<script[^>]+src=|rel="modulepreload"/);
assert.equal(adapterFor(a.version), a);
assert.throws(() => adapterFor('unknown'), /No tested frontend/);
assert.throws(() => createPluginApi({apiVersion:2}), /Unsupported/);
assert.throws(() => a.adaptChat('unexpected renderer', ''), /assert/i);

async function check({state, entryFailure, mainFailure, render = true, restoreFailure, noBridge, noRoot, willStart = false}) {
  const actions = [], errors = [], marks = [];
  const observers = new Set();
  let observed = 0;
  const rootNode = {
    children:[{id:'boot-shell'}],
    querySelector:selector => rootNode.children.find(child => '#' + child.id === selector),
    replaceChildren(node) {
      rootNode.children = [node];
      for (const observer of observers) queueMicrotask(() => {
        if (observers.has(observer)) observer.callback();
      });
    }
  };
  class Observer {
    constructor(callback) { this.callback = callback; }
    observe(node) { assert.equal(node, rootNode); observed++; observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  const bridge = noBridge ? undefined : {
    getUpdateState:state,
    restoreBundledFrontend:async () => {
      actions.push('restore');
      if (restoreFailure) throw Error('restore failed');
    }
  };
  const context = createContext({
    window:{desktopBridge:bridge},
    performance:{mark:name => marks.push(name)},
    console:{error:(...args) => errors.push(args)},
    document:{
      createElement:() => ({style:{}, setAttribute() {}}),
      getElementById:id => id === 'root' && !noRoot ? rootNode : null
    },
    MutationObserver:Observer, setImmediate,
    setTimeout:(fn, ms) => setTimeout(fn, Math.min(40, ms)), clearTimeout
  });
  const mod = new SourceTextModule(script[1], {context, importModuleDynamically:async spec => {
    actions.push('start');
    if (entryFailure) throw Error('broken desktop entry');
    assert.equal(spec, '/' + entryAsset);
    const entry = new SourceTextModule(`
      import('./main-fixture.js').then(() => {
        if (${render}) document.getElementById('root')?.replaceChildren({id:'app'});
      }).catch(() => document.getElementById('root')?.replaceChildren({id:'boot-error'}));
    `, {context, importModuleDynamically: async mainSpec => {
      assert.equal(mainSpec, './main-fixture.js');
      await new Promise(resolve => setImmediate(resolve));
      if (mainFailure) throw Error('broken main');
      const main = new SyntheticModule([], () => {}, {context});
      await main.link(() => assert.fail());
      await main.evaluate();
      return main;
    }});
    await entry.link(() => assert.fail());
    await entry.evaluate();
    return entry;
  }});
  await mod.link(() => assert.fail('Static dependency bypassed desktop version gate'));
  if (restoreFailure || noBridge) {
    await assert.rejects(mod.evaluate());
    assert.match(rootNode.children[0].textContent, /Restore Bundled Frontend/);
  } else await mod.evaluate();

  const started = Boolean(willStart || entryFailure || mainFailure);
  assert.deepEqual(actions, willStart ? ['start'] : started ? ['start', 'restore'] : noBridge ? [] : ['restore']);
  assert.deepEqual(marks, ['t3c-guard-ipc-start', 't3c-guard-ipc-end', ...(started ? ['t3c-guard-host-start'] : [])]);
  assert.equal(errors.length, willStart ? 0 : 1);
  assert.equal(observed, Number(started && !entryFailure && !noRoot));
  assert.equal(observers.size, 0);
  if (!willStart && !noRoot) assert.ok(rootNode.children[0].textContent);
  if (willStart) {
    rootNode.replaceChildren({id:'boot-error'});
    await Promise.resolve();
    assert.deepEqual(actions, ['start']);
  }
}

const same = () => ({currentVersion:a.version, availableVersion:'future-build'});
const newer = () => ({currentVersion:a.version + '.1'});
await check({state:same, willStart:true});
await check({state:same, willStart:true, render:false});
await check({state:same, willStart:true, noRoot:true});
await check({state:newer, noRoot:true});
await check({state:newer});
await check({state:() => ({})});
await check({state:() => Promise.reject(Error('bridge rejected'))});
await check({state:() => new Promise(() => {})});
await check({state:same, entryFailure:true});
await check({state:same, mainFailure:true});
await check({state:newer, restoreFailure:true});
await check({noBridge:true});
console.log('Desktop gate passed, including delayed main failure, root absence and observer cleanup.');

const tested = adapters.map(adapter => {
  const files = pluginFiles(root, adapter);
  assert.ok(files.has(pluginFile));
  return adapter.directory;
});
assert.deepEqual(tested, ['6746','0118','6546','6517','6120']);
console.log('ESM module graphs linked for ' + tested.join(', ') + '.');

const react = {
  createElement:(type, props, children) => ({type, props, children}),
  Component:class { constructor(props) { this.props = props; } },
  Suspense:Symbol('Suspense'), memo:fn => fn, lazy:load => load
};
const fallback = react.createElement('div', {style:{height:73}});
let loadCount = 0;
const Slot = createPluginSlot(react, undefined, async () => {
  loadCount++;
  return {activate:() => () => null};
});
const surface = Slot({fallback});
assert.equal(surface.props.fallback, fallback);
assert.equal(surface.children.props.fallback, fallback);
assert.equal(surface.children.children.type(), Slot({fallback}).children.children.type());
await surface.children.children.type();
assert.equal(loadCount, 1);
const boundary = new surface.type(surface.props);
boundary.state = surface.type.getDerivedStateFromError();
assert.equal(boundary.render(), fallback);

const runtime = createContext({AbortSignal, document:{hidden:false}});
const compiled = pluginFiles(root, a);
const pluginModules = new Map([...compiled].map(([name, bytes]) => [name,
  new SourceTextModule(bytes.toString('utf8') + (name === pluginFile ? '\nexport {createQueueHost};' : ''), {context:runtime})]));
function stub(exports, context = runtime) {
  return new SyntheticModule(Object.keys(exports), function () {
    for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
  }, {context});
}
let readSignal;
const hostModules = new Map([
  ['../' + a.react, stub({TA:{}, Ta:{}, Dt:{}, oi:{}, Pj(){}, Ij(){},
    gM:async (_, input, {signal}) => {
      readSignal = signal;
      assert.equal(input.input.relativePath, 'snapshot.json');
      return {_tag:'Success', value:{contents:'snapshot'}};
    }})],
  ['../' + a.store, stub({rS:{}, Fx:{}, Lx:{readFile:input => input}})]
]);
const plugin = pluginModules.get(pluginFile);
await plugin.link(specifier => hostModules.get(specifier) ?? pluginModules.get('assets/' + specifier.slice(2)));
await plugin.evaluate();
const {activate, createQueueHost} = plugin.namespace;
const host = {apiVersion:1, React:react};
const observe = () => () => {};
const lite = activate(host);
assert.equal(lite, activate({...host, embedded:true}));
assert.notEqual(lite, activate({...host, React:{...react}}));
const full = activate({...host, observe, embedded:true});
assert.equal(full, activate({...host, observe:() => {}, embedded:true}));
assert.notEqual(lite, full);
assert.notEqual(activate({...host, observe}), activate({...host, observe}));
const mockQueue = {...host, queueStore:{}};
assert.notEqual(activate(mockQueue), activate(mockQueue));
assert.throws(() => activate({...host, apiVersion:2}), /Unsupported/);

const queue = createQueueHost();
const cancelRead = new AbortController();
assert.equal(await queue.readProjectFile('env', '/repo', 'snapshot.json', 6000, cancelRead.signal), 'snapshot');
const combined = readSignal;
cancelRead.abort();
assert.ok(combined.aborted);
assert.equal(await queue.readProjectFile('env', '/repo', 'snapshot.json', 1), 'snapshot');
await new Promise(resolve => setTimeout(resolve, 20));
assert.ok(readSignal.aborted);

let bundledLoads = 0;
const browser = createContext({React:react, URL, performance:{timeOrigin:123}});
const sharedPlugin = stub({activate:({React}) => { assert.equal(React, react); return lite; }}, browser);
await sharedPlugin.link(() => assert.fail());
await sharedPlugin.evaluate();
for (const name of ['chat', 'sidebar']) {
  const module = new SourceTextModule('export default (' + createPluginSlot.toString() + ')({...React,default:React});', {
    context:browser,
    initializeImportMeta:meta => { meta.url = 'file:///assets/' + name + '.js'; },
    importModuleDynamically:async specifier => {
      bundledLoads++;
      assert.equal(specifier, 'file:///assets/t3-plugins-v1.js?v=123');
      return sharedPlugin;
    }
  });
  await module.link(() => assert.fail());
  await module.evaluate();
  assert.equal((await module.namespace.default({}).children.children.type()).default, lite);
}
assert.equal(bundledLoads, 1);
console.log('Slot and activation sharing, injected host isolation, and queue request cancellation passed.');

function writeArchive(file, assets) {
  const files = {};
  let offset = 0;
  for (const [name, bytes] of assets) {
    const parts = name.split('/');
    const base = parts.pop();
    let parent = files;
    for (const part of parts) parent = (parent[part] ??= {files:{}}).files;
    parent[base] = {offset:String(offset), size:bytes.length, integrity:{hash:digest(bytes)}};
    offset += bytes.length;
  }
  const index = Buffer.from(JSON.stringify({files}));
  const dataStart = 16 + Math.ceil(index.length / 4) * 4;
  const head = Buffer.alloc(dataStart);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(dataStart - 8, 4);
  head.writeUInt32LE(dataStart - 12, 8);
  head.writeUInt32LE(index.length, 12);
  index.copy(head, 16);
  fs.writeFileSync(file, Buffer.concat([head, ...assets.values()]));
}

const tempRoot = fs.realpathSync.native(os.tmpdir());
const temp = fs.mkdtempSync(path.join(tempRoot, 't3c-compat-'));
try {
  fs.mkdirSync(path.join(temp, 'adapters'));
  const sources = ['build', 'frontend', 'desktop-guard', 'plugin-slot', 'monitor', 'metrics', 'widgets', 'work',
    'runs', 'fleet', 'overview', 'queue-store', 'queue-bar', ...adapters.map(adapter => 'adapters/' + adapter.directory)];
  for (const name of sources) fs.copyFileSync(path.join(root, name + '.mjs'), path.join(temp, name + '.mjs'));
  const run = (mode, resources = temp) => execFileSync(process.execPath, ['--experimental-vm-modules', 'build.mjs', mode], {
    cwd:temp, windowsHide:true, encoding:'utf8', stdio:'pipe', env:{...process.env, T3C_RESOURCES:resources, NODE_NO_WARNINGS:'1'}
  });
  const snapshot = file => [fs.readFileSync(file, 'utf8'), fs.statSync(file, {bigint:true}).mtimeNs];
  const dir = path.join(temp, a.directory);
  const outputAssets = path.join(dir, 'assets');
  fs.mkdirSync(outputAssets, {recursive:true});
  const entry = path.join(dir, pluginFile);
  const index = path.join(dir, 'index.html');
  const chat = path.join(dir, a.chat);
  fs.writeFileSync(index, html);
  fs.writeFileSync(chat, 'chat fixture');
  const orphan = path.join(outputAssets, 't3-monitor-0000000000000000.js');
  fs.writeFileSync(orphan, 'orphan');
  const hostBefore = [snapshot(index), snapshot(chat)];
  const update = () => run('--update-plugin');
  const runsAsset = assets => assets.find(name => name.startsWith('t3-runs-'));
  const monitorAsset = assets => assets.find(name => name.startsWith('t3-monitor-'));
  assert.match(update(), /9 plugin files updated/);
  assert.ok(!fs.existsSync(orphan));
  const first = fs.readdirSync(outputAssets);
  const previous = [runsAsset(first), monitorAsset(first)].map(name => path.join(outputAssets, name));
  fs.appendFileSync(path.join(temp, 'runs.mjs'), '\n// next generation\n');
  assert.match(update(), /3 plugin files updated/);
  for (const file of previous) assert.ok(fs.existsSync(file));
  const second = snapshot(entry);
  assert.match(update(), /0 plugin files updated/);
  assert.deepEqual(snapshot(entry), second);
  for (const file of previous) assert.ok(fs.existsSync(file));
  fs.appendFileSync(path.join(temp, 'metrics.mjs'), '\n// next entry only\n');
  assert.match(update(), /1 plugin files updated/);
  for (const file of previous) assert.ok(!fs.existsSync(file));
  assert.notDeepEqual(snapshot(entry), second);

  const bar = path.join(temp, 'queue-bar.mjs');
  const barSource = fs.readFileSync(bar, 'utf8');
  fs.writeFileSync(orphan, 'still present after a failed build');
  const updated = snapshot(entry);
  const savedAssets = fs.readdirSync(outputAssets);
  fs.writeFileSync(bar, barSource.replace('export function createQueueBar', 'export function renamedQueueBar'));
  assert.throws(update, /does not provide an export named 'createQueueBar'/);
  fs.writeFileSync(bar, barSource + '\nimport "./missing.js";\n');
  assert.throws(update, /Cannot link .\/missing.js/);
  fs.writeFileSync(bar, barSource + '\nexport { !!!');
  assert.throws(update, /SyntaxError/);
  fs.writeFileSync(bar, barSource);
  assert.deepEqual(snapshot(entry), updated);
  assert.deepEqual(fs.readdirSync(outputAssets), savedAssets);
  assert.deepEqual([snapshot(index), snapshot(chat)], hostBefore);
  console.log('Hot update passed, including transitive previous-generation retention and rejection before publication.');

  const fixture = fixtureHost(stable);
  fs.copyFileSync(path.join(temp, 'adapters/0118.mjs'), path.join(temp, 'adapters/0118-original.mjs'));
  fs.writeFileSync(path.join(temp, 'adapters/0118.mjs'),
    'export {version,directory,chat,sidebar,timeline,store,react,localBindings} from "./0118-original.mjs";\n' +
    'export const hashes = ' + JSON.stringify(fixture.hashes) + ';\n' +
    'export const adaptChat = source => source, adaptSidebar = adaptChat, adaptTimeline = adaptChat;\n');
  const single = path.join(temp, 'single');
  const dual = path.join(temp, 'dual');
  fs.mkdirSync(single);
  fs.mkdirSync(dual);
  const pkg = ['package.json', Buffer.from(JSON.stringify({version:stable.version}))];
  const client = new Map([...fixture.assets].map(([name, data]) => [prefix + name, data]));
  writeArchive(path.join(single, 'app.asar'), new Map([pkg, ...client]));
  writeArchive(path.join(dual, 'app.asar'), new Map([pkg]));
  writeArchive(path.join(dual, 'server.asar'), client);
  const official = [path.join(single, 'app.asar'), path.join(dual, 'app.asar'), path.join(dual, 'server.asar')];
  const before = official.map(file => digest(fs.readFileSync(file)));
  assert.match(run('--detect', single), /Frontend archive: app\.asar[\s\S]*Adapter: 0118/);
  assert.match(run('--install', single), /13 generated files updated/);
  assert.match(run('--verify', single), /0 generated files updated/);
  const oldStable = fs.readdirSync(path.join(temp, stable.directory, 'assets'));
  fs.appendFileSync(path.join(temp, 'runs.mjs'), '\n// install next generation\n');
  const stableOrphan = path.join(temp, stable.directory, 'assets', path.basename(orphan));
  fs.writeFileSync(stableOrphan, 'install orphan');
  assert.match(run('--detect', dual), /Frontend archive: server\.asar[\s\S]*Adapter: 0118/);
  assert.match(run('--install', dual), /3 generated files updated/);
  assert.ok(!fs.existsSync(stableOrphan));
  for (const name of [runsAsset(oldStable), monitorAsset(oldStable)]) {
    assert.ok(fs.existsSync(path.join(temp, stable.directory, 'assets', name)));
  }
  assert.match(run('--verify', dual), /0 generated files updated/);
  assert.deepEqual(official.map(file => digest(fs.readFileSync(file))), before);
  console.log('Single and dual ASAR detection, installation and verification passed.');
} finally {
  const resolved = fs.realpathSync.native(temp);
  assert.equal(path.dirname(resolved), tempRoot);
  assert.ok(path.basename(resolved).startsWith('t3c-compat-'));
  fs.rmSync(resolved, {recursive:true});
}
