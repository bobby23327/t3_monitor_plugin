import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {SourceTextModule} from 'node:vm';
import {adapters, adapterFor, digest, hostFiles, pluginFile, pluginFiles, marker} from './frontend.mjs';

const root = fs.realpathSync.native(import.meta.dirname);
const prefix = 'apps/server/dist/client/';

function hasArchives(dir) {
  return Boolean(dir && fs.statSync(path.join(dir, 'app.asar'), {throwIfNoEntry:false})?.isFile());
}

function resolveResourcesDir() {
  if (process.env.T3C_RESOURCES) {
    const explicit = path.resolve(process.env.T3C_RESOURCES);
    assert.ok(hasArchives(explicit), 'T3C_RESOURCES does not contain app.asar: ' + explicit);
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
        '/Applications/T3 Code (Beta).app/Contents/Resources',
        path.join(home, 'Applications', 'T3 Code (Nightly).app', 'Contents', 'Resources'),
        path.join(home, 'Applications', 'T3 Code.app', 'Contents', 'Resources'),
        path.join(home, 'Applications', 'T3 Code (Beta).app', 'Contents', 'Resources')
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
    'Could not find T3 Code resources directory (app.asar). Set T3C_RESOURCES to your T3 Code resources path and retry.'
  );
  return found;
}

export function archive(resources,name) {
  const fd = fs.openSync(path.join(resources, name + '.asar'), 'r');
  function read(offset, size) {
    const b = Buffer.alloc(size);
    assert.equal(fs.readSync(fd,b,0,size,offset), size);
    return b;
  }
  const index = new Map();
  function walk(files, base) {
    for(const [k,v] of Object.entries(files)){
      if(v.files) walk(v.files,base+k+'/');
      else index.set(base+k,v);
    }
  }
  let start;
  try {
    const head = read(0,16);
    start = 8 + head.readUInt32LE(4);
    walk(JSON.parse(read(16,head.readUInt32LE(12))).files,'');
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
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

function withDesktopArchives(resources, use) {
  const app = archive(resources, 'app');
  let frontend = app;
  try {
    const version = JSON.parse(app.get('package.json').toString('utf8')).version;
    const separate = fs.existsSync(path.join(resources, 'server.asar'));
    if (separate) frontend = archive(resources, 'server');
    const name = separate ? 'server.asar' : 'app.asar';
    assert.ok(frontend.index.has(prefix + 'index.html'), name + ' does not contain the desktop client');
    return use(version, frontend, name);
  } finally {
    if (frontend !== app) frontend.close();
    app.close();
  }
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
    const fd = fs.openSync(temp, 'wx');
    try {
      try {
        fs.writeFileSync(fd, data);
      } finally {
        fs.closeSync(fd);
      }
      assert.ok(fs.readFileSync(temp).equals(data),temp);
      fs.renameSync(temp,file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    changed++;
  }
  return changed;
}

const hashedPlugin = /^t3-[\w-]+-[0-9a-f]{16}\.js$/;
const previousDependencies = /\n\/\/ T3C previous dependencies: ([^\n]+)\n$/;

function pluginDependencies(entry, read) {
  const needed = new Set();
  const pending = [entry];
  for (const source of pending) {
    const module = new SourceTextModule(source);
    const imports = module.moduleRequests?.map(request => request.specifier) ?? module.dependencySpecifiers;
    for (const specifier of imports) {
      const name = specifier.slice(2);
      if (!specifier.startsWith('./') || !hashedPlugin.test(name) || needed.has(name)) continue;
      needed.add(name);
      pending.push(read(name));
    }
  }
  return needed;
}

function publishFrontend(dir, files, verify) {
  const entry = target(dir, pluginFile);
  const next = files.get(pluginFile).toString('utf8');
  let previous = [];
  if (fs.existsSync(entry)) {
    assert.equal(fs.realpathSync.native(entry), entry);
    const published = fs.readFileSync(entry, 'utf8');
    const history = previousDependencies.exec(published);
    const current = history ? published.slice(0, history.index) : published;
    // Keep the previous generation on repeated updates that have no changes.
    previous = current === next ? (history?.[1].split(',') ?? []) :
      [...pluginDependencies(current, name => fs.readFileSync(target(dir, 'assets/' + name), 'utf8'))];
    assert.ok(previous.every(name => hashedPlugin.test(name)), 'Invalid previous plugin dependencies');
  }
  const current = pluginDependencies(next, name => files.get('assets/' + name).toString('utf8'));
  // Record retention in the same atomic rename that publishes the new entry.
  if (previous.length) files.set(pluginFile, Buffer.from(next + '\n// T3C previous dependencies: ' + previous.join(',') + '\n'));
  const changed = publish(dir, files, verify);
  if (!verify) {
    const assets = path.join(dir, 'assets');
    const keep = new Set([...current, ...previous]);
    for (const file of fs.readdirSync(assets, {withFileTypes:true})) {
      if (file.isFile() && hashedPlugin.test(file.name) && !keep.has(file.name)) {
        fs.unlinkSync(path.join(assets, file.name));
      }
    }
  }
  return changed;
}

function withPublication(dir, publish) {
  const lock = path.join(dir, '.t3c-publish.lock');
  fs.mkdirSync(lock);
  try {
    return publish();
  } finally {
    fs.rmdirSync(lock);
  }
}

// Independent plugin upgrades never inspect the T3 installation or rewrite index.html.
function updatePlugins() {
  const installed = adapters.filter(a=>fs.existsSync(path.join(root,a.directory)));
  assert.ok(installed.length, 'No installed plugin host');
  const updates = installed.map(adapter => {
    const dir = target(root, adapter.directory);
    assert.equal(fs.realpathSync.native(dir),dir);
    assert.ok(fs.readFileSync(path.join(dir,'index.html'),'utf8').includes(marker), 'Install host v1 first');
    return {dir, files: pluginFiles(root, adapter)};
  });
  for (const {dir, files} of updates) {
    const changed = withPublication(dir, () => publishFrontend(dir, files, false));
    console.log(dir, changed, 'plugin files updated');
  }
}

function detect() {
  const resources = resolveResourcesDir();
  withDesktopArchives(resources, (version, _frontend, name) => {
    const adapter = adapters.find(a => a.version === version);
    console.log('Resources:', resources);
    console.log('T3 Code version:', version);
    console.log('Frontend archive:', name);
    console.log('Supported versions:', adapters.map(a => a.version).join(', '));
    if (adapter) {
      const outputDir = target(root, adapter.directory);
      console.log('Adapter:', adapter.directory, fs.existsSync(outputDir) ? '(installed at ' + outputDir + ')' : '(ready; run --install)');
    } else {
      console.log('Adapter: NONE (no tested adapter for ' + version + '; see docs/ADAPTING.md)');
      process.exitCode = 2;
    }
  });
}

function build(verify) {
  const resources = resolveResourcesDir();
  withDesktopArchives(resources, (version, frontend) => {
    const adapter = adapterFor(version);
    const get = name => frontend.get(prefix + name);
    const files = new Map([...pluginFiles(root,adapter), ...hostFiles(adapter,get)]);
    const dir = target(root, adapter.directory);
    const fresh = !fs.existsSync(dir);
    assert.ok(!verify || !fresh, 'No installed frontend');
    const output = fresh ? fs.mkdtempSync(dir + '.stage-') : dir;
    assert.equal(fs.realpathSync.native(output), output);

    function buildFrontend() {
      let count = 0;
      // Existing host assets must match the installed release before any write.
      for (const [key,entry] of frontend.index) {
        if (!key.startsWith(prefix)) continue;
        const name = key.slice(prefix.length);
        if (files.has(name)) continue;
        const file = target(output, name);
        if (fresh) {
          fs.mkdirSync(path.dirname(file), {recursive:true});
          fs.writeFileSync(file, get(name), {flag:'wx'});
        } else {
          assert.equal(digest(fs.readFileSync(file)), entry.integrity.hash, name);
        }
        count++;
      }
      // The desktop watches index.html, which hostFiles places last.
      const changed = publishFrontend(output, files, verify);
      return {count, changed};
    }

    let result;
    if (fresh) {
      try {
        result = buildFrontend();
        assert.equal(path.dirname(output), root);
        fs.renameSync(output, dir);
      } finally {
        if (fs.existsSync(output)) {
          assert.equal(path.dirname(fs.realpathSync.native(output)), root);
          fs.rmSync(output, {recursive:true});
        }
      }
    } else {
      result = verify ? buildFrontend() : withPublication(dir, buildFrontend);
    }
    console.log(version, dir, result.count + files.size, 'files checked,', result.changed, 'generated files updated');
  });
}

const script = process.argv[1];
if (import.meta.main ?? (script && fs.existsSync(script) && pathToFileURL(fs.realpathSync.native(script)).href === import.meta.url)) {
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
}
