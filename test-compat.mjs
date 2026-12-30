import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';
import {adapterFor, adapters, marker, pluginFile} from './frontend.mjs';
import {bootDesktop} from './desktop-guard.mjs';
import {createPluginApi} from './monitor.mjs';

const root = fs.realpathSync.native(import.meta.dirname);
const a = adapters[0];
const installedHtml = path.join(root,a.directory,'index.html');
const html = fs.existsSync(installedHtml)
  ? fs.readFileSync(installedHtml,'utf8')
  : '<!doctype html><meta charset="utf-8">' + marker + '\n    <script type="module">await (' +
      bootDesktop.toString() + ')(window.desktopBridge, ' + JSON.stringify(a.version) +
      ', () => import("/assets/index-synthetic.js"));</script>';
const [script] = html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g);
assert.ok(script);
assert.doesNotMatch(html, /<script[^>]+src=|rel="modulepreload"/);
assert.equal(adapterFor(a.version),a);
assert.throws(()=>adapterFor('unknown'),/No tested frontend/);
assert.throws(()=>createPluginApi({apiVersion:2}),/Unsupported/);
assert.throws(()=>a.adaptChat('unexpected renderer',''),/assert/i);

async function check({state,entryFailure,restoreFailure,noBridge,willStart=false}) {
  const actions=[],errors=[];
  let notice;
  const bridge = noBridge ? undefined : {
    getUpdateState:state,
    restoreBundledFrontend:async()=>{
      actions.push('restore');
      if(restoreFailure)throw Error('restore failed');
    }
  };
  const context = createContext({
    window:{desktopBridge:bridge},
    console:{error:(...args)=>errors.push(args)},
    document:{
      createElement:()=>({style:{},setAttribute(){}}),
      getElementById:()=>({replaceChildren(node){notice=node}})
    },
    setTimeout:(fn,ms)=>setTimeout(fn, Math.min(40,ms)),clearTimeout
  });
  const mod = new SourceTextModule(script[1],{context,importModuleDynamically:async spec=>{
    actions.push('start');
    if(entryFailure)throw Error('broken entry');
    assert.match(spec,/^\/assets\/index-[\w-]+\.js$/);
    const entry = new SyntheticModule([],()=>{},{context});
    await entry.link(()=>{});
    await entry.evaluate();
    return entry;
  }});
  await mod.link(()=>assert.fail('Static dependency bypassed desktop version gate'));
  if(restoreFailure||noBridge){
    await assert.rejects(mod.evaluate());
    assert.match(notice.textContent,/Restore Bundled Frontend/);
  } else await mod.evaluate();
  assert.deepEqual(actions,willStart?['start']:entryFailure?['start','restore']:noBridge?[]:['restore']);
  assert.equal(errors.length,willStart?0:1);
  if(!willStart)assert.ok(notice.textContent);
}
const same=()=>({currentVersion:a.version,availableVersion:'future-build'});
const newer=()=>({currentVersion:a.version+'.1'});
await check({state:same,willStart:true});
await check({state:newer});
await check({state:()=>({})});
await check({state:()=>Promise.reject(Error('bridge rejected'))});
await check({state:()=>new Promise(()=>{})});
await check({state:same,entryFailure:true});
await check({state:newer,restoreFailure:true});
await check({noBridge:true});
assert.ok(script[1].includes(bootDesktop.toString()));
console.log('Desktop gate passed: same, newer, unknown, failed, timeout, entry error, restore error, missing bridge.');

// Modify a private fixture, never the trusted frontend or the user's installed desktop.
const temp = fs.mkdtempSync(path.join(root,'compat-test-'));
try {
  fs.mkdirSync(path.join(temp,'adapters'));
  for(const name of ['build.mjs','frontend.mjs','desktop-guard.mjs','plugin-slot.mjs','monitor.mjs','metrics.mjs','widgets.mjs','work.mjs','runs.mjs','fleet.mjs','overview.mjs','queue-store.mjs','queue-bar.mjs','adapters/6120.mjs','adapters/6517.mjs','adapters/6546.mjs','adapters/6746.mjs']){
    fs.copyFileSync(path.join(root,name),path.join(temp,name));
  }
  const dir = path.join(temp,a.directory);
  fs.mkdirSync(path.join(dir,'assets'),{recursive:true});
  const entry = path.join(dir,pluginFile);
  const index = path.join(dir,'index.html');
  const chat = path.join(dir,a.chat);
  fs.writeFileSync(index,html);
  fs.writeFileSync(chat,'chat fixture');
  const snapshot=file=>[fs.readFileSync(file,'utf8'),fs.statSync(file,{bigint:true}).mtimeNs];
  const before = [snapshot(index),snapshot(chat)];
  const run=()=>execFileSync(process.execPath,['--experimental-vm-modules','build.mjs','--update-plugin'],{
    cwd:temp,windowsHide:true,encoding:'utf8',stdio:'pipe',env:{...process.env,LOCALAPPDATA:temp,T3C_RESOURCES:temp,NODE_NO_WARNINGS:'1'}});
  assert.match(run(),/9 plugin files updated/);
  const original=snapshot(entry);
  assert.match(run(),/0 plugin files updated/);
  assert.deepEqual(snapshot(entry),original);
  fs.appendFileSync(path.join(temp,'metrics.mjs'),'\n// test UI change\n');
  assert.match(run(),/1 plugin files updated/);
  const updated=snapshot(entry);
  assert.notDeepEqual(updated,original);
  fs.appendFileSync(path.join(temp,'metrics.mjs'),'\nexport { !!!');
  assert.throws(run,/SyntaxError/);
  assert.deepEqual(snapshot(entry),updated);
  assert.deepEqual([snapshot(index),snapshot(chat)],before);
  console.log('Plugin-only upgrade passed: no desktop files, no host reload, invalid edit rejected before publication.');
} finally {
  assert.equal(path.dirname(fs.realpathSync.native(temp)),root);
  assert.ok(path.basename(temp).startsWith('compat-test-'));
  fs.rmSync(temp,{recursive:true});
}
