import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {adapters, adapterFor, digest, hostFiles, pluginFiles, marker} from './frontend.mjs';

const root = fs.realpathSync.native(import.meta.dirname);
const prefix = 'apps/server/dist/client/';

function hasArchives(dir) {
  return Boolean(dir) && fs.existsSync(path.join(dir, 'app.asar')) && fs.existsSync(path.join(dir, 'server.asar'));
}

function resolveResourcesDir() {
  if (process.env.T3C_RESOURCES) {
    const explicit = path.resolve(process.env.T3C_RESOURCES);
    assert.ok(hasArchives(explicit), 'T3C_RESOURCES does not contain app.asar and server.asar: ' + explicit);
    return explicit;
  }
  const home = os.homedir();
  const candidates = process.platform === 'win32'
    ? [
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 't3code', 'resources'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'T3 Code (Nightly)', 'resources'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'T3 Code', 'resources'),
        path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'T3 Code', 'resources')
      ]
    : process.platform === 'darwin'
    ? [
        '/Applications/T3 Code (Nightly).app/Contents/Resources',
        '/Applications/T3 Code.app/Contents/Resources',
        path.join(home, 'Applications', 'T3 Code (Nightly).app', 'Contents', 'Resources'),
        path.join(home, 'Applications', 'T3 Code.app', 'Contents', 'Resources')
      ]
    : [
        '/opt/T3 Code (Nightly)/resources',
        '/opt/T3 Code/resources',
        '/usr/lib/t3code/resources',
        '/usr/share/t3code/resources',
        path.join(home, '.local', 'share', 't3code', 'resources')
      ];
  const found = candidates.find(hasArchives);
  assert.ok(
    found,
    'Could not find T3 Code resources directory (app.asar + server.asar). Set T3C_RESOURCES to your T3 Code resources path and retry.'
  );
  return found;
}

function archive(resources,name) {
  const fd = fs.openSync(path.join(resources, name + '.asar'), 'r');
  function read(offset, size) {
    const b = Buffer.alloc(size);
    assert.equal(fs.readSync(fd,b,0,size,offset), size);
    return b;
  }
  const head = read(0,16);
  const start = 8 + head.readUInt32LE(4);
  const index = new Map();
  function walk(files, base) {
    for(const [k,v] of Object.entries(files)){
      if(v.files) walk(v.files,base+k+'/');
      else index.set(base+k,v);
    }
  }
  walk(JSON.parse(read(16,head.readUInt32LE(12))).files,'');
  const unpackedDir = path.resolve(resources, name + '.asar.unpacked');
  return {index, close:()=>fs.closeSync(fd), get(p) {
    const entry = index.get(p);
    assert.ok(entry, p);
    let b;
    if (entry.unpacked) {
      const unpackedPath = path.resolve(unpackedDir, ...p.split('/'));
      assert.ok(unpackedPath.startsWith(unpackedDir + path.sep), p);
      b = fs.readFileSync(unpackedPath);
    } else {
      b = read(start+Number(entry.offset),entry.size);
    }
    assert.equal(b.length, entry.size, p);
    assert.equal(digest(b), entry.integrity.hash, p);
    return b;
  }};
}

function target(dir,name) {
  const file = path.resolve(dir, name);
  assert.ok(file.startsWith(dir + path.sep), name);
  return file;
}

function publish(dir, files, verify = false) {
  let changed = 0;
  for (const [name,data] of files) {
    const file = target(dir,name);
    assert.equal(fs.realpathSync.native(path.dirname(file)),path.dirname(file));
    if (fs.existsSync(file)) {
      assert.equal(fs.realpathSync.native(file),file);
      if (fs.readFileSync(file).equals(data)) continue;
    }
    assert.ok(!verify, 'Missing or changed: ' + name);
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp,data,{flag:'wx'});
    assert.ok(fs.readFileSync(temp).equals(data),temp);
    fs.renameSync(temp,file);
    changed++;
  }
  return changed;
}

// Independent plugin upgrades never inspect the T3 installation or rewrite index.html.
function updatePlugins() {
  const installed = adapters.filter(a=>fs.existsSync(path.join(root,a.directory)));
  assert.ok(installed.length, 'No installed plugin host');
  for (const adapter of installed) {
    const dir=path.join(root,adapter.directory);
    const files=pluginFiles(root,adapter);
    assert.equal(fs.realpathSync.native(dir),dir);
    assert.ok(fs.readFileSync(path.join(dir,'index.html'),'utf8').includes(marker), 'Install host v1 first');
    console.log(dir, publish(dir,files), 'plugin files updated');
  }
}

function detect() {
  const resources = resolveResourcesDir();
  const app = archive(resources, 'app');
  const version = JSON.parse(app.get('package.json').toString('utf8')).version;
  app.close();
  const adapter = adapters.find(a => a.version === version);
  const outputDir = adapter ? path.join(root, adapter.directory) : null;
  console.log('Resources:', resources);
  console.log('T3 Code version:', version);
  console.log('Supported versions:', adapters.map(a => a.version).join(', '));
  if (adapter) {
    console.log('Adapter:', adapter.directory, fs.existsSync(outputDir) ? '(installed at ' + outputDir + ')' : '(ready; run --install)');
  } else {
    console.log('Adapter: NONE (no tested adapter for ' + version + '; see docs/ADAPTING.md)');
    process.exitCode = 2;
  }
}

function build(verify) {
  const resources = resolveResourcesDir();
  const app = archive(resources,'app');
  const adapter = adapterFor(JSON.parse(app.get('package.json').toString('utf8')).version);
  app.close();
  const server = archive(resources,'server');
  const get = name => server.get(prefix + name);
  const files = new Map([...pluginFiles(root,adapter), ...hostFiles(adapter,get)]);
  const dir = path.join(root,adapter.directory);
  const fresh = !fs.existsSync(dir);
  if (fresh) {
    assert.ok(!verify, 'No installed frontend');
    fs.mkdirSync(dir);
  }
  assert.equal(fs.realpathSync.native(dir),dir);
  let count = 0;
  // Existing host assets must match the installed release before any write.
  for (const [key,entry] of server.index) {
    if (!key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length);
    if (files.has(name)) continue;
    const file = target(dir,name);
    if (fresh) {
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,get(name),{flag:'wx'});
    } else {
      assert.equal(digest(fs.readFileSync(file)),entry.integrity.hash,name);
    }
    count++;
  }
  server.close();
  // The desktop watches index.html. Switching it last is the only reload point.
  const changed = publish(dir,files,verify);
  console.log(adapter.version, dir, count + files.size, 'files checked,', changed, 'generated files updated');
}

const [mode,...rest] = process.argv.slice(2);
assert.equal(rest.length,0);
switch(mode) {
  case '--detect': detect(); break;
  case '--update-plugin':
  case '--refresh-chat': updatePlugins(); break;
  case '--install': build(false); break;
  case '--verify': build(true); break;
  default: throw Error('Use node --experimental-vm-modules build.mjs --detect | --install | --verify | --update-plugin');
}
