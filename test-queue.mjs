import assert from 'node:assert/strict';
import {attributeJob, buildThreadIndex, createCommandIndex, createQueueStore, normalizePath, queueBadgeLabel as storeQueueBadgeLabel, SNAPSHOT_RELPATH} from './queue-store.mjs';
import {queueBadgeLabel} from './widgets.mjs';

// 1. Path normalization & 4-level thread attribution.
{
  assert.equal(normalizePath('H:\\Moze\\build\\su\\'), 'h:/moze/build/su');
  assert.equal(normalizePath('/Users/bobby/moze/build/'), '/Users/bobby/moze/build');

  const threads = [
    { id: 't-root', title: '阴影系统重构', branch: 'feat/shadows', modelSelection: { model: 'gemini-4-neon' }, worktreePath: 'H:\\moze' },
    { id: 't-sub', title: '编译子任务', delegatedFrom: { threadId: 't-root', title: '阴影系统重构' }, worktreePath: 'H:\\moze' },
    { id: 't-wt', title: '独立工作树', worktreePath: 'H:\\moze-wt-audio', activityRunStatus: 'running' }
  ];
  const cmdIdx = createCommandIndex();
  cmdIdx.update('env-win', 't-sub', {
    title: '编译子任务',
    parentThreadId: 't-root',
    sig: 'r1:2',
    commands: [
      { id: 'cmd-1', input: 'python tools/build.py --build-dir build/urine-arc', norm: 'python tools/build.py --build-dir build/urine-arc' },
      { id: 'cmd-2', input: 'python tools/jobq.py wait jq-7788', norm: 'python tools/jobq.py wait jq-7788' }
    ]
  });
  const envCmds = cmdIdx.forEnvironment('env-win');
  const keyFn = (e, t) => `${e}:${t}`;

  // Level 1: explicit caller_thread_id (subagent resolves to rootThreadId)
  const a1 = attributeJob({ id: 'j1', source: 'jobq', caller_thread_id: 't-sub' }, { environmentId: 'env-win', threads, commands: envCmds, threadItemKey: keyFn });
  assert.equal(a1.matchSource, 'explicit');
  assert.equal(a1.threadId, 't-sub');
  assert.equal(a1.rootThreadId, 't-root');
  assert.equal(a1.itemKey, 'env-win:t-root');
  assert.equal(a1.subagentLabel, '编译子任务');

  // Level 1b: explicit unloaded thread id
  const a1u = attributeJob({ id: 'j1u', source: 'jobq', webhook_thread_id: 't-unknown-123456' }, { environmentId: 'env-win', threads, commands: envCmds, threadItemKey: keyFn });
  assert.equal(a1u.matchSource, 'explicit-unloaded');
  assert.equal(a1u.rootThreadId, 't-unknown-123456');

  // Level 2: live commandIndex match by job_id (score 100) and build_dir (score 80)
  const a2a = attributeJob({ id: 'jq-7788', source: 'jobq', label: 'build' }, { environmentId: 'env-win', threads, commands: envCmds, threadItemKey: keyFn });
  assert.equal(a2a.matchSource, 'command');
  assert.equal(a2a.rootThreadId, 't-root');
  assert.equal(a2a.commandItemId, 'cmd-2');

  const a2b = attributeJob({ id: 'lease-1', source: 'lease', build_dirs: ['H:\\moze\\build\\urine-arc'], label: 'direct' }, { environmentId: 'env-win', threads, commands: envCmds, threadItemKey: keyFn });
  assert.equal(a2b.matchSource, 'command');
  assert.equal(a2b.rootThreadId, 't-root');
  assert.equal(a2b.commandItemId, 'cmd-1');

  // Level 3: unique worktree match
  const a3 = attributeJob({ id: 'lease-2', source: 'lease', worktree: 'H:/moze-wt-audio', label: 'audio-test' }, { environmentId: 'env-win', threads, commands: [], threadItemKey: keyFn });
  assert.equal(a3.matchSource, 'worktree');
  assert.equal(a3.rootThreadId, 't-wt');

  // Level 4: honest external fallback (ambiguous root worktree with 2 threads)
  const a4 = attributeJob({ id: 'lease-3', source: 'lease', cwd: 'H:/moze', pid: 4321, label: 'manual-run' }, { environmentId: 'env-win', threads, commands: [], threadItemKey: keyFn });
  assert.equal(a4.matchSource, 'external');
  assert.equal(a4.threadId, null);
  assert.match(a4.rootTitle, /PID 4321/);
}

// 2. Cross-machine store, sidebar badges, pinned notifications, offline/reconnect & visibility pause.
{
  let now = 1_700_000_000_000;
  let nextId = 1;
  const timers = new Map();
  let visHandler = null;
  const page = {
    hidden: false,
    addEventListener(type, fn) { if (type === 'visibilitychange') visHandler = fn; },
    removeEventListener(type, fn) { if (type === 'visibilitychange' && visHandler === fn) visHandler = null; }
  };
  const clock = {
    Date: { now: () => now },
    setTimeout(fn, ms) { const id = nextId++; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  async function advance(ms) {
    now += ms;
    const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
    for (const [id, t] of due) {
      timers.delete(id);
      t.fn();
    }
    await Promise.resolve();
    await Promise.resolve();
  }

  let envCb = null;
  const resCbs = new Map();
  const threadCbs = new Map();
  const snapshots = new Map();
  let readCalls = 0;

  const winSnap = (state2 = 'queued') => JSON.stringify({
    schema_version: 1,
    generated_at: now / 1000,
    host: { platform: 'win32', cpu_pool: 24, cpu_used: 16, gpu_state: 'idle', ram_avail_mb: 16384, draining_for_bench: false },
    counts: { running: 1, waiting_lease: 1, queued: state2 === 'queued' ? 1 : 0, recent: 0 },
    lanes: {},
    items: [
      { id: 'j-run', source: 'jobq', lane: 'cpu-build', state: 'running', stage: 'compile', slug: 'shadows', label: 'build shadows', caller_thread_id: 't-1', run_s: 12, wait_s: 1, progress: { current: 64, total: 100, pct: 64 } },
      { id: 'j-wait', source: 'jobq', lane: 'gpu-exclusive', state: 'waiting_lease', stage: 'lease', slug: 'capture', label: 'gpu capture', caller_thread_id: 't-2', wait_s: 9, lease_ticket: 3 },
      { id: 'j-q', source: 'jobq', lane: 'cpu-build', state: state2, stage: 'test', slug: 'unit', label: 'unit tests', caller_thread_id: 't-3', wait_s: 5, run_s: state2 === 'succeeded' ? 8 : 0 }
    ]
  });

  const macSnap = () => JSON.stringify({
    schema_version: 1,
    generated_at: now / 1000,
    host: { platform: 'darwin', cpu_pool: 12, cpu_used: 8, gpu_state: 'exclusive', ram_avail_mb: 12288, draining_for_bench: false },
    counts: { running: 1, waiting_lease: 0, queued: 0, recent: 0 },
    lanes: {},
    items: [
      { id: 'm-1', source: 'jobq', lane: 'gpu-exclusive', state: 'running', stage: 'shader', slug: 'metal', label: 'metal shaders', caller_thread_id: 't-mac', run_s: 20, progress: { pct: 40 } }
    ]
  });

  snapshots.set('env-win|H:/moze', winSnap('queued'));
  snapshots.set('env-mac|/Users/bobby/moze', macSnap());

  const queueHost = {
    watchEnvironments(cb) {
      envCb = cb;
      cb([
        { environmentId: 'env-win', label: 'bobby217558', primary: true, phase: 'connected', connected: true, transport: '本机直连' },
        { environmentId: 'env-mac', label: '1234的MacBook Pro', primary: false, phase: 'connected', connected: true, transport: 'T3 Connect' }
      ]);
      return () => { envCb = null; };
    },
    getProjects: id => id === 'env-win' ? [{ workspaceRoot: 'H:/moze', title: 'moze' }] : [{ workspaceRoot: '/Users/bobby/moze', title: 'moze' }],
    watchProjects(id, cb) { cb(this.getProjects(id)); return () => {}; },
    watchThreads(id, cb) {
      threadCbs.set(id, cb);
      cb(id === 'env-win'
        ? [{ id: 't-1', title: '阴影构建' }, { id: 't-2', title: '截帧验证' }, { id: 't-3', title: '单测' }]
        : [{ id: 't-mac', title: 'Metal 编译' }]);
      return () => threadCbs.delete(id);
    },
    watchHostResources(id, cb) {
      resCbs.set(id, cb);
      cb({ cpuUtilization: id === 'env-win' ? 0.55 : 0.3, availableMemoryBytes: 12 * 1024 ** 3 });
      return () => resCbs.delete(id);
    },
    async readProjectFile(envId, cwd, rel) {
      assert.equal(rel, SNAPSHOT_RELPATH);
      readCalls++;
      return snapshots.get(`${envId}|${cwd}`) ?? null;
    },
    threadItemKey: (e, t) => `${e}:${t}`
  };

  const store = createQueueStore(queueHost, { page, clock });
  let updates = 0;
  const off = store.subscribe(() => updates++);
  const bKey1 = JSON.stringify(['env-win', 't-1']);
  const bKey2 = JSON.stringify(['env-win', 't-2']);
  const bKey3 = JSON.stringify(['env-win', 't-3']);
  let badgeEvents = 0;
  const offB1 = store.listenBadge(bKey1, () => badgeEvents++);

  await advance(300);
  const s1 = store.get();
  assert.equal(s1.visible, true);
  assert.equal(s1.hosts.length, 2);
  assert.equal(s1.hosts[0].short, 'W');
  assert.equal(s1.hosts[1].short, 'M');
  assert.equal(s1.hosts[1].shortLabel, 'Mac');
  assert.equal(s1.items.length, 4);
  assert.deepEqual(queueBadgeLabel(store.readBadge(bKey1)), ['编译 64%', 'active']);
  assert.deepEqual(queueBadgeLabel(store.readBadge(bKey2)), ['等租约', 'wait']);
  assert.deepEqual(queueBadgeLabel(store.readBadge(bKey3)), ['排 ×1', 'normal']);
  assert.equal(badgeEvents, 1);

  // Pin j-q, transition queued -> running -> succeeded
  assert.equal(store.togglePin('env-win:j-q'), true);
  snapshots.set('env-win|H:/moze', winSnap('running'));
  await advance(1600);
  assert.equal(store.get().notifications.length, 1);
  assert.match(store.get().notifications[0].title, /已开始运行/);

  snapshots.set('env-win|H:/moze', winSnap('succeeded'));
  await advance(1600);
  assert.equal(store.get().notifications.length, 2);
  assert.match(store.get().notifications[1].title, /已完成/);
  assert.equal(store.get().pinnedKeys.has('env-win:j-q'), false);
  store.dismissNotification(store.get().notifications[0].id);
  assert.equal(store.get().notifications.length, 1);

  // Remote Mac goes offline/sleep -> preserved as disconnected host, no polls to offline host.
  envCb([
    { environmentId: 'env-win', label: 'bobby217558', primary: true, phase: 'connected', connected: true, transport: '本机直连' },
    { environmentId: 'env-mac', label: '1234的MacBook Pro', primary: false, phase: 'disconnected', connected: false, transport: 'T3 Connect' }
  ]);
  assert.equal(store.get().hosts[1].connected, false);
  assert.equal(store.get().hosts[1].hasSnapshot, true);

  // Stale snapshot detection: when generated_at stops advancing past 25s, flag snapshotStale and freeze extrapolation.
  const frozenSnap = winSnap('running');
  snapshots.set('env-win|H:/moze', frozenSnap);
  await advance(1600);
  assert.equal(store.get().hosts[0].snapshotStale, false);
  for (let i = 0; i < 18; i++) await advance(1600);
  const staleWin = store.get().hosts[0];
  const staleRunItem = store.get().items.find(it => it.id === 'j-run');
  assert.equal(staleWin.snapshotStale, true);
  assert.ok(staleWin.snapshotAgeMs > 25_000);
  assert.equal(staleRunItem.hostSnapshotStale, true);
  assert.equal(staleRunItem.run_s, 12);

  // daemon_running: false propagates cleanly without flipping snapshotStale when fresh.
  const stoppedSnap = JSON.parse(winSnap('succeeded'));
  stoppedSnap.host.daemon_running = false;
  snapshots.set('env-win|H:/moze', JSON.stringify(stoppedSnap));
  await advance(1600);
  assert.equal(store.get().hosts[0].snapshotStale, false);
  assert.equal(store.get().hosts[0].daemonRunning, false);

  // Page hidden pauses all polling cleanly.
  page.hidden = true;
  visHandler();
  const readsBeforeHidden = readCalls;
  await advance(10_000);
  assert.equal(readCalls, readsBeforeHidden);
  assert.equal(timers.size, 0);

  // Page visible resumes polling immediately.
  page.hidden = false;
  visHandler();
  await advance(300);
  assert.ok(readCalls > readsBeforeHidden);

  offB1();
  off();
  assert.equal(timers.size, 0);
  assert.equal(visHandler, null);
}

// 3. Non-Moze workspace stays invisible (visible === false).
{
  let timers = [];
  const store = createQueueStore({
    watchEnvironments(cb) { cb([{ environmentId: 'e', label: 'local', primary: true, phase: 'connected', connected: true, transport: '本机直连' }]); return () => {}; },
    getProjects: () => [{ workspaceRoot: '/tmp/other', title: 'other' }],
    watchProjects: (_, cb) => { cb([{ workspaceRoot: '/tmp/other', title: 'other' }]); return () => {}; },
    watchThreads: (_, cb) => { cb([]); return () => {}; },
    watchHostResources: (_, cb) => { cb(null); return () => {}; },
    readProjectFile: async () => null
  }, {
    page: { hidden: false, addEventListener() {}, removeEventListener() {} },
    clock: { Date: { now: () => 1000 }, setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {} }
  });
  const off = store.subscribe(() => {});
  const fn = timers.shift();
  fn?.();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(store.get().visible, false);
  off();
}

// 4. Independent command tokens and platform-specific worktree matching.
{
  assert.equal(normalizePath('\\\\Server\\Share\\Moze\\'), '//server/share/moze');
  assert.equal(normalizePath('H:\\'), 'h:/');
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('/Repos/Moze'), '/Repos/Moze');

  const threads = [
    { id: 'base', worktreePath: 'H:/Moze' },
    { id: 'inner', worktreePath: 'H:/Moze/Worktrees/Inner' },
    { id: 'posix', worktreePath: '/src/Moze' },
    { id: 'unc', worktreePath: '\\\\SERVER\\Share\\Repo' },
    { id: 'archived', worktreePath: 'H:/Moze/Worktrees/Inner', archivedAt: '2025-01-01' },
    { id: 'deleted', worktreePath: 'H:/Moze', deletedAt: '2025-01-01' }
  ];
  const threadIndex = buildThreadIndex(threads);
  assert.equal(threadIndex.activeWorktreesDesc[0], 'h:/moze/worktrees/inner');
  assert.equal(threadIndex.byId.has('archived'), true);
  assert.equal(threadIndex.byId.has('deleted'), false);
  const attribute = (item, commands = []) => attributeJob(item, { environmentId: 'local', threadIndex, commands });
  const record = (threadId, ...inputs) => ({
    threadId,
    commands: inputs.map((input, id) => ({ id, input, norm: input.toLowerCase() }))
  });

  const explicit = attribute({ id: 'j', caller_thread_id: 'not-loaded', webhook_thread_id: 'inner' });
  assert.equal(explicit.threadId, 'inner');
  assert.equal(explicit.confidence, 'high');
  assert.equal(attribute({ id: 'j', caller_thread_id: 'base', webhook_thread_id: 'inner' }).threadId, 'base');

  const job = { source: 'jobq', id: 'jq-123' };
  assert.equal(attribute(job, [record('base', 'jobq wait jq-1234 jq-123-extra foo-jq-123')]).confidence, 'external');
  const command = attribute(job, [record('base', 'jobq wait jq-1234'), record('inner', 'jobq wait --id=jq-123')]);
  assert.equal(command.threadId, 'inner');
  assert.equal(command.commandItemId, 0);
  const ambiguous = attribute(job, [record('base', 'jobq wait jq-123'), record('inner', 'jobq status "jq-123"')]);
  assert.equal(ambiguous.threadId, null);
  assert.equal(ambiguous.confidence, 'ambiguous');
  assert.equal(attribute(job, [record('base', 'jobq status jq-123', 'jobq wait jq-123')]).commandItemId, 1);

  const build = { id: 'lease', build_dirs: ['/src/Moze/build/target'] };
  const falsePaths = record('base', 'tool build/target-extra build/target/sub /else/build/target build/Target');
  assert.equal(attribute(build, [falsePaths]).threadId, 'posix');
  assert.equal(attribute(build, [falsePaths]).matchSource, 'build-dir-worktree');
  assert.equal(attribute(build, [record('inner', 'cmake --build=./build/target/')]).commandItemId, 0);
  assert.equal(attribute({ id: 'j', build_dirs: ['H:/Moze/build/Target'] }, [
    record('inner', 'cmake --build=".\\build\\TARGET\\"')
  ]).threadId, 'inner');
  assert.equal(attribute({ id: 'j', cwd: 'H:/Moze/Worktrees/Inner/src', label: 'shadow rebuild' }, [
    record('base', 'echo shadow rebuild')
  ]).threadId, 'inner');
  assert.equal(attribute({ id: 'j', label: 'build' }, [record('base', 'cmake build')]).confidence, 'external');
  assert.equal(attribute({ id: 'j', cwd: '/src/moze/sub' }).confidence, 'external');
  assert.equal(attribute({ id: 'j', cwd: '/src/Moze-other' }).confidence, 'external');
  assert.equal(attribute({ id: 'j', cwd: '//server/SHARE/REPO/sub' }).threadId, 'unc');
  assert.equal(attribute({ id: 'j', build_dirs: ['H:/Moze/out', 'H:/Moze/Worktrees/Inner/out'] }).threadId, 'inner');

  const shared = buildThreadIndex([
    { id: 'waiting', worktreePath: 'H:/moze', activityRunStatus: 'waiting' },
    { id: 'idle', worktreePath: 'H:/moze' }
  ]);
  assert.equal(attributeJob({ id: 'j', cwd: 'H:/moze/nested' }, { environmentId: 'local', threadIndex: shared }).threadId, 'waiting');
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const local = { environmentId: 'local', label: 'Workstation', primary: true, phase: 'connected', connected: true };
const remote = { environmentId: 'remote', label: 'Studio MacBook', primary: false, phase: 'connected', connected: true };
const root = 'H:/moze';
const remoteRoot = '/Volumes/Work/moze';
const badgeKey = (environmentId, threadId) => JSON.stringify([environmentId, threadId]);

function snapshot(at, items, fields = {}) {
  return JSON.stringify({ schema_version: 1, generated_at: at / 1000, items, ...fields });
}

function queueFixture(initialEnvironments = [local]) {
  let wall = 1_700_000_000_000;
  let mono = 0;
  let timerId = 0;
  let onEnvironment;
  let onVisibility;
  let updates = 0;
  let attributionCalls = 0;
  const timers = new Map();
  const resources = new Map();
  const projects = new Map();
  const projectWatches = new Map();
  const threads = new Map();
  const threadWatches = new Map();
  const files = new Map();
  const reads = [];
  const page = {
    hidden: false,
    addEventListener(_, fn) { onVisibility = fn; },
    removeEventListener() { onVisibility = null; }
  };
  const clock = {
    Date: { now: () => wall },
    performance: { now: () => mono },
    setTimeout(fn, delay) { timers.set(++timerId, { fn, at: mono + delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); }
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const store = createQueueStore({
    watchEnvironments(cb) { onEnvironment = cb; cb(initialEnvironments); return () => { onEnvironment = null; }; },
    getProjects: id => projects.get(id) ?? [],
    watchProjects(id, cb) {
      projectWatches.set(id, cb);
      cb(projects.get(id) ?? []);
      return () => projectWatches.delete(id);
    },
    watchThreads(id, cb) {
      threadWatches.set(id, cb);
      cb(threads.get(id) ?? []);
      return () => threadWatches.delete(id);
    },
    watchHostResources(id, cb) {
      resources.set(id, cb);
      return () => resources.delete(id);
    },
    readProjectFile(id, cwd, rel, timeout, signal) {
      assert.equal(rel, SNAPSHOT_RELPATH);
      assert.equal(timeout, 5000);
      assert.equal(signal.aborted, false);
      const call = { id, cwd, at: mono, signal };
      reads.push(call);
      const file = files.get(id + '\0' + cwd);
      return typeof file === 'function' ? file(call) : file;
    },
    threadItemKey(id, threadId) {
      attributionCalls++;
      return id + '/' + threadId;
    }
  }, { page, clock, commands: createCommandIndex() });

  return {
    store, reads, resources, timers,
    now: () => wall,
    updates: () => updates,
    attributionCalls: () => attributionCalls,
    start: () => store.subscribe(() => updates++),
    setProjects(id, ...paths) {
      const list = paths.map(workspaceRoot => ({ workspaceRoot }));
      projects.set(id, list);
      projectWatches.get(id)?.(list);
    },
    setThreads(id, list) {
      threads.set(id, list);
      threadWatches.get(id)?.(list);
    },
    setFile(id, cwd, file) { files.set(id + '\0' + cwd, file); },
    setEnvironments(list) { onEnvironment(list); },
    setHidden(hidden) { page.hidden = hidden; onVisibility(); },
    jumpWall(ms) { wall += ms; },
    settle,
    async advance(ms = 0) {
      const until = mono + ms;
      let steps = 0;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        assert.ok(++steps <= 1000, 'poll timer did not advance');
        const [id, timer] = next;
        wall += timer.at - mono;
        mono = timer.at;
        timers.delete(id);
        timer.fn();
        await settle();
      }
      wall += until - mono;
      mono = until;
      await settle();
    }
  };
}

// 5. Index reuse across polls, resource samples, and repeated thread projections.
{
  const fixture = queueFixture();
  fixture.setProjects('local', root);
  let pathReads = 0;
  const threads = Array.from({ length: 4830 }, (_, i) => ({
    id: 'thread-' + i,
    get worktreePath() { pathReads++; return root + '/worktrees/w' + i; }
  }));
  fixture.setThreads('local', threads);
  const jobs = Array.from({ length: 20 }, (_, i) => ({
    id: 'j-' + i, state: 'running', cwd: root + '/worktrees/w' + i + '/src', stage: 'compile'
  }));
  fixture.setFile('local', root, snapshot(fixture.now(), jobs, {
    host: { ram_avail_mb: 1024 }, content_rev: '1', heartbeat_at: fixture.now() / 1000
  }));
  const off = fixture.start();
  await fixture.advance();
  assert.equal(pathReads, 4830);
  assert.deepEqual(fixture.store.get().items.map(item => item.attr.threadId), threads.slice(0, 20).map(thread => thread.id));
  const original = fixture.store.get();
  const initialUpdates = fixture.updates();
  const attrCalls = fixture.attributionCalls();
  assert.equal(original.hosts[0].ramAvailGb, '1.0G');

  fixture.store.refreshNow();
  await fixture.advance();
  fixture.setThreads('local', threads);
  assert.equal(fixture.store.get(), original);
  assert.equal(fixture.updates(), initialUpdates);
  assert.equal(fixture.attributionCalls(), attrCalls);

  fixture.resources.get('local')({ cpuUtilization: 0.43, availableMemoryBytes: 16 * 1024 ** 3 });
  const withResources = fixture.store.get();
  assert.equal(withResources.hosts[0].cpuPct, 43);
  assert.equal(withResources.hosts[0].ramAvailGb, '16.0G');
  assert.equal(withResources.items, original.items);
  assert.equal(withResources.badges, original.badges);
  assert.equal(fixture.updates(), initialUpdates + 1);
  assert.equal(fixture.attributionCalls(), attrCalls);
  fixture.resources.get('local')({ cpuUtilization: 0.431, availableMemoryBytes: 16 * 1024 ** 3 });
  assert.equal(fixture.store.get(), withResources);

  await fixture.advance(100);
  fixture.setFile('local', root, snapshot(fixture.now(), jobs, {
    host: { ram_avail_mb: 1024 }, content_rev: '1', heartbeat_at: fixture.now() / 1000
  }));
  fixture.store.refreshNow();
  await fixture.advance();
  assert.equal(fixture.store.get(), withResources);
  assert.equal(fixture.updates(), initialUpdates + 1);
  await fixture.advance(1500);
  assert.ok(fixture.store.get().items[0].run_s > 0);
  assert.equal(pathReads, 4830);
  fixture.setThreads('local', threads.slice());
  assert.equal(pathReads, 9660);
  off();
}

// 6. Cross-environment parent chains, cycles, and distinct short labels for same-platform hosts.
{
  const secondaryMac = { ...remote, environmentId: 'mac-2', label: 'Workshop MacBook' };
  const fixture = queueFixture([remote, secondaryMac, local]);
  fixture.setProjects('remote', remoteRoot);
  fixture.setProjects('mac-2', remoteRoot);
  fixture.setThreads('local', [{ id: 'root', title: 'Root session', branch: 'feat/queue', modelSelection: { model: 'sol' } }]);
  fixture.setThreads('remote', [
    { id: 'leaf', title: 'Leaf agent', delegatedFrom: { threadId: 'middle', environmentId: 'mac-2' } },
    { id: 'middle', title: 'Unrelated local ID collision' }
  ]);
  fixture.setThreads('mac-2', [
    { id: 'middle', lineage: { parentThreadId: 'previous' } },
    { id: 'previous', delegatedFrom: { threadId: 'root', environmentId: 'local' } },
    { id: 'cycle-a', parentThreadId: 'cycle-b' },
    { id: 'cycle-b', parentThreadId: 'cycle-a' }
  ]);
  const host = { platform: 'darwin' };
  fixture.setFile('remote', remoteRoot, snapshot(fixture.now(), [
    { id: 'leaf-job', state: 'running', caller_thread_id: 'leaf' }
  ], { host }));
  fixture.setFile('mac-2', remoteRoot, snapshot(fixture.now(), [
    { id: 'cycle-job', state: 'queued', caller_thread_id: 'cycle-a' }
  ], { host }));
  const off = fixture.start();
  await fixture.advance();
  const { hosts, items } = fixture.store.get();
  assert.deepEqual(hosts.map(({ short, shortLabel }) => [short, shortLabel]), [['M1', 'Mac 1'], ['M2', 'Mac 2']]);
  assert.equal(items[0].hostShort, 'M1');
  const [leaf, cycle] = items.map(item => item.attr);
  assert.deepEqual([leaf.threadId, leaf.rootThreadId, leaf.targetEnvironmentId, leaf.rootEnvironmentId],
    ['leaf', 'root', 'remote', 'local']);
  assert.equal(leaf.itemKey, 'local/root');
  assert.equal(leaf.targetItemKey, 'remote/leaf');
  assert.equal(leaf.branch, 'feat/queue');
  assert.equal(leaf.model, 'sol');
  assert.equal(fixture.store.readBadge(badgeKey('local', 'root')).running.id, 'leaf-job');
  assert.equal(fixture.store.readBadge(badgeKey('remote', 'root')), null);
  assert.equal(cycle.rootThreadId, 'cycle-a');
  fixture.setThreads('local', [{ id: 'root', title: 'Renamed root' }]);
  assert.equal(fixture.store.get().items[0].attr.rootTitle, 'Renamed root');
  off();
}

// 7. Badge stage and tooltip changes at the same percentage, stable objects, and shutdown notification.
{
  const fixture = queueFixture();
  fixture.setProjects('local', root);
  fixture.setThreads('local', [{ id: 'owner' }]);
  const running = { id: 'j', state: 'running', caller_thread_id: 'owner', label: 'Compile game', stage: 'compile', progress: { pct: 42 } };
  const key = badgeKey('local', 'owner');
  let badgeEvents = 0;
  let absentEvents = 0;
  const offBadge = fixture.store.listenBadge(key, () => badgeEvents++);
  const offAbsent = fixture.store.listenBadge(badgeKey('local', 'absent'), () => absentEvents++);
  async function publish(revision, items) {
    fixture.setFile('local', root, snapshot(fixture.now(), items, { content_rev: revision }));
    fixture.store.refreshNow();
    await fixture.advance();
    return fixture.store.readBadge(key);
  }
  const off = fixture.start();
  const initial = await publish(1, [running]);
  assert.equal(initial.stage, 'compile');
  assert.equal(initial.label, 'Compile game');
  assert.equal(initial.pct, 42);
  assert.equal(initial.tooltip, '队列任务：Compile game');
  assert.equal(initial.text, '编译 42%');
  assert.equal(initial.tone, 'active');
  assert.deepEqual(storeQueueBadgeLabel(initial), queueBadgeLabel(initial));
  assert.deepEqual(storeQueueBadgeLabel({ running }), queueBadgeLabel({ running }));
  assert.equal(badgeEvents, 1);

  const rounded = await publish(2, [{ ...running, progress: { pct: 42.4 } }]);
  assert.equal(rounded, initial);
  assert.equal(badgeEvents, 1);
  assert.equal(fixture.store.get().items[0].progress.pct, 42.4);

  const linked = await publish(3, [{ ...running, stage: 'link' }]);
  assert.equal(linked.pct, 42);
  assert.equal(linked.stage, 'link');
  assert.deepEqual(queueBadgeLabel(linked), ['链接 42%', 'active']);
  assert.equal(badgeEvents, 2);

  const newLabel = await publish(4, [{ ...running, stage: 'link', label: 'Link editor' }]);
  assert.equal(newLabel.text, linked.text);
  assert.equal(newLabel.tooltip, '队列任务：Link editor');
  assert.equal(badgeEvents, 3);

  const stalled = await publish(5, [{ ...running, stalled: true }]);
  assert.equal(stalled.stalled, true);
  assert.deepEqual(storeQueueBadgeLabel(stalled), ['静默', 'wait']);
  assert.equal(badgeEvents, 4);

  const waiting = await publish(6, [
    { id: 'waiting', state: 'waiting_lease', caller_thread_id: 'owner' },
    { id: 'queued', state: 'queued', caller_thread_id: 'owner' }
  ]);
  assert.equal(waiting.waitingLease, 1);
  assert.equal(waiting.queued, 1);
  assert.equal(waiting.tooltip, '排队中：1 项等租约 1 项排队');
  assert.deepEqual(storeQueueBadgeLabel(waiting), ['等租约', 'wait']);
  assert.equal(badgeEvents, 5);

  off();
  assert.equal(fixture.store.readBadge(key), null);
  assert.equal(badgeEvents, 6);
  assert.equal(absentEvents, 1);
  offAbsent();
  offBadge();
}

// 8. Malformed items, path deduplication, read timeouts and selection of the newest valid root.
{
  const fixture = queueFixture();
  const broken = 'H:/Broken';
  const slow = 'H:/Slow';
  const old = 'H:/moze-old';
  fixture.setProjects('local', broken, 'h:\\BROKEN\\', slow, old, root);
  fixture.setFile('local', broken, '{broken JSON');
  const slowRead = deferred();
  fixture.setFile('local', slow, () => slowRead.promise);
  const valid = { id: 'kept', source: 'jobq', label: 3, state: 'running', build_dirs: {}, blocker_ids: {} };
  const counts = { running: 1, waiting_lease: 0, queued: 155, recent: 0 };
  const oldText = snapshot(fixture.now() + 5000, [null, {}, 42, [], { id: '' }, valid], {
    content_rev: 'old', heartbeat_at: (fixture.now() + 5000) / 1000, counts, truncated_queued: 150
  });
  fixture.setFile('local', old, oldText);
  fixture.setFile('local', root, snapshot(fixture.now(), [{ id: 'older-root' }], { content_rev: 'older' }));
  const off = fixture.start();
  await fixture.advance();
  assert.deepEqual(fixture.reads.map(read => read.cwd), [broken, slow]);
  await fixture.advance(5000);
  assert.equal(fixture.reads[1].signal.aborted, true);
  assert.deepEqual(fixture.reads.map(read => read.cwd), [broken, slow, old, root]);
  assert.deepEqual(fixture.store.get().items.map(item => item.id), ['kept']);
  assert.equal(fixture.store.get().hosts[0].counts.queued, 155);
  assert.equal(fixture.store.get().hosts[0].truncatedQueued, 150);

  fixture.setFile('local', slow, null);
  fixture.setFile('local', root, () => snapshot(fixture.now(), [{ id: 'current-root', state: 'running' }]));
  await fixture.advance(6000);
  assert.equal(fixture.reads.filter(read => read.cwd === root).length, 1);
  await fixture.advance(20_000);
  assert.deepEqual(fixture.store.get().items.map(item => item.id), ['current-root']);
  assert.equal(fixture.store.get().hosts[0].snapshotStale, false);
  slowRead.reject(new Error('reply from expired RPC'));
  await fixture.settle();
  off();
}

// 9. Read failures back off per root and a recovered root reenters the rotation.
{
  const fixture = queueFixture();
  fixture.setProjects('local', root);
  fixture.setFile('local', root, 'broken');
  const off = fixture.start();
  await fixture.advance();
  assert.equal(fixture.reads.length, 1);

  async function refreshAfter(ms) {
    await fixture.advance(ms);
    fixture.store.refreshNow();
    await fixture.advance();
    return fixture.reads.length;
  }
  assert.equal(await refreshAfter(999), 1);
  assert.equal(await refreshAfter(1), 2);
  assert.equal(await refreshAfter(1999), 2);
  fixture.setFile('local', root, () => snapshot(fixture.now(), []));
  assert.equal(await refreshAfter(1), 3);
  assert.equal(fixture.store.get().visible, true);
  assert.deepEqual(fixture.reads.map(read => read.at), [0, 1000, 3000]);
  off();
}

// 10. Remote timing uses local monotonic observations and the snapshot heartbeat gap.
{
  const fixture = queueFixture([remote]);
  fixture.setProjects('remote', remoteRoot);
  const running = { id: 'remote-job', state: 'running', run_s: 12 };
  const remoteNow = fixture.now() - 3_600_000;
  fixture.setFile('remote', remoteRoot, snapshot(remoteNow, [running], {
    content_rev: 'live', heartbeat_at: remoteNow / 1000
  }));
  const off = fixture.start();
  await fixture.advance();
  assert.equal(fixture.store.get().hosts[0].snapshotAgeMs, 0);
  assert.equal(fixture.store.get().items[0].run_s, 12);
  fixture.jumpWall(7_200_000);
  await fixture.advance(2500);
  assert.equal(fixture.store.get().hosts[0].snapshotAgeMs, 2500);
  assert.equal(fixture.store.get().items[0].run_s, 14.5);

  fixture.setFile('remote', remoteRoot, () => { throw new Error('RPC unavailable'); });
  await fixture.advance(5000);
  assert.equal(fixture.store.get().hosts[0].snapshotStale, false);
  await fixture.advance(2500);
  assert.equal(fixture.store.get().hosts[0].connected, true);
  assert.equal(fixture.store.get().hosts[0].snapshotStale, true);
  assert.equal(fixture.store.get().items[0].hostSnapshotStale, true);
  assert.equal(fixture.store.get().items[0].run_s, 12);

  fixture.setFile('remote', remoteRoot, snapshot(remoteNow + 14_000, [running], {
    content_rev: 'recovered', heartbeat_at: (remoteNow + 14_000) / 1000
  }));
  await fixture.advance(4000);
  assert.equal(fixture.store.get().hosts[0].snapshotStale, false);
  assert.equal(fixture.store.get().hosts[0].snapshotAgeMs, 0);
  off();

  const firstRead = queueFixture([remote]);
  firstRead.setProjects('remote', remoteRoot);
  firstRead.setFile('remote', remoteRoot, snapshot(remoteNow - 300_000, [running], {
    content_rev: 'old', heartbeat_at: remoteNow / 1000
  }));
  const stop = firstRead.start();
  await firstRead.advance();
  assert.equal(firstRead.store.get().hosts[0].snapshotAgeMs, 300_000);
  assert.equal(firstRead.store.get().hosts[0].snapshotStale, true);
  assert.equal(firstRead.store.get().items[0].run_s, 12);
  stop();

  const sampled = queueFixture([remote]);
  sampled.setProjects('remote', remoteRoot);
  const generated = remoteNow - 300_000;
  sampled.setFile('remote', remoteRoot, snapshot(generated, [running], { heartbeat_at: generated / 1000 }));
  const stopSampled = sampled.start();
  sampled.resources.get('remote')({ sampledAt: remoteNow, cpuUtilization: 0.55 });
  await sampled.advance();
  assert.equal(sampled.store.get().hosts[0].snapshotAgeMs, 300_000);
  assert.equal(sampled.store.get().hosts[0].snapshotStale, true);
  assert.equal(sampled.store.get().items[0].run_s, 12);
  stopSampled();
}

// 11. Reconnect preempts the idle timer, and obsolete reads cannot publish.
{
  const fixture = queueFixture();
  fixture.setProjects('local', root);
  fixture.setThreads('local', [{ id: 'owner' }]);
  fixture.setFile('local', root, snapshot(fixture.now(), []));
  const off = fixture.start();
  await fixture.advance();
  assert.deepEqual([...fixture.timers.values()].map(timer => timer.at), [7000]);

  const disconnected = { ...local, connected: false, phase: 'disconnected' };
  await fixture.advance(100);
  fixture.setEnvironments([disconnected]);
  assert.equal(fixture.timers.size, 0);
  fixture.setEnvironments([local]);
  assert.deepEqual([...fixture.timers.values()].map(timer => timer.at), [100]);
  await fixture.advance();
  assert.deepEqual(fixture.reads.map(read => read.at), [0, 100]);

  const obsoleteConnection = deferred();
  fixture.setFile('local', root, () => obsoleteConnection.promise);
  fixture.store.refreshNow();
  await fixture.advance();
  const oldConnectionSignal = fixture.reads.at(-1).signal;
  fixture.setEnvironments([disconnected]);
  assert.equal(oldConnectionSignal.aborted, true);

  const obsoleteVisibility = deferred();
  fixture.setFile('local', root, () => obsoleteVisibility.promise);
  fixture.setEnvironments([local]);
  await fixture.advance();
  const oldVisibilitySignal = fixture.reads.at(-1).signal;
  const oldResourceCallback = fixture.resources.get('local');
  fixture.setHidden(true);
  assert.equal(oldVisibilitySignal.aborted, true);
  assert.equal(fixture.timers.size, 0);
  assert.equal(fixture.resources.size, 0);
  const hidden = fixture.store.get();
  oldResourceCallback({ cpuUtilization: 0.99 });
  assert.equal(fixture.store.get(), hidden);

  const running = { id: 'fresh', state: 'running', caller_thread_id: 'owner' };
  fixture.setFile('local', root, snapshot(fixture.now(), [running]));
  fixture.setHidden(false);
  assert.equal(fixture.resources.size, 1);
  await fixture.advance();
  assert.deepEqual(fixture.store.get().items.map(item => item.id), ['fresh']);
  assert.equal(fixture.store.readBadge(badgeKey('local', 'owner')).running.id, 'fresh');

  obsoleteConnection.resolve(snapshot(fixture.now(), [{ id: 'from-old-connection' }]));
  obsoleteVisibility.resolve(snapshot(fixture.now(), [{ id: 'from-hidden-window' }]));
  await fixture.settle();
  assert.deepEqual(fixture.store.get().items.map(item => item.id), ['fresh']);

  const obsoleteStop = deferred();
  fixture.setFile('local', root, () => obsoleteStop.promise);
  fixture.store.refreshNow();
  await fixture.advance();
  const oldStopSignal = fixture.reads.at(-1).signal;
  fixture.store.dispose();
  assert.equal(oldStopSignal.aborted, true);
  assert.equal(fixture.resources.size, 0);
  assert.equal(fixture.store.readBadge(badgeKey('local', 'owner')), null);
  obsoleteStop.reject(new Error('reply after stop'));
  await fixture.settle();
  assert.equal(fixture.store.get().visible, false);
  assert.equal(fixture.timers.size, 0);
  off();
}

// 12. State and pins stay inside the all-environment active and recent snapshot window.
{
  const fixture = queueFixture();
  fixture.setProjects('local', root);
  const first = { id: 'historical', slug: 'historical', state: 'queued' };
  fixture.setFile('local', root, snapshot(fixture.now(), [first]));
  const off = fixture.start();
  await fixture.advance();
  assert.equal(fixture.store.togglePin('local:historical'), true);
  for (let page = 0; page < 200; page++) {
    const jobs = Array.from({ length: 100 }, (_, i) => ({ id: 'stream-' + (page * 100 + i), state: 'queued' }));
    fixture.setFile('local', root, snapshot(fixture.now(), jobs));
    fixture.store.refreshNow();
    await fixture.advance();
    assert.ok(fixture.store.get().pinnedKeys.size <= 1);
    assert.equal(fixture.store.togglePin('local:' + jobs[0].id), true);
  }
  assert.deepEqual([...fixture.store.get().pinnedKeys], ['local:stream-19900']);
  assert.equal(fixture.store.togglePin('local:historical'), false);
  assert.equal(fixture.store.togglePin('local:stream-0'), false);
  fixture.setFile('local', root, snapshot(fixture.now(), [{ ...first, state: 'running' }]));
  fixture.store.refreshNow();
  await fixture.advance();
  assert.equal(fixture.store.get().notifications.length, 0);
  assert.equal(fixture.store.togglePin('local:historical'), true);
  fixture.setFile('local', root, snapshot(fixture.now(), [{ ...first, state: 'succeeded' }]));
  fixture.store.refreshNow();
  await fixture.advance();
  assert.equal(fixture.store.get().notifications.length, 1);
  assert.match(fixture.store.get().notifications[0].title, /已完成/);
  assert.equal(fixture.store.get().pinnedKeys.size, 0);
  off();
}

// 13. Adding a candidate invalidates an in-flight scan and probes the new root immediately.
{
  const fixture = queueFixture();
  const other = 'H:/moze-new';
  fixture.setProjects('local', root);
  const pending = deferred();
  fixture.setFile('local', root, () => pending.promise);
  const off = fixture.start();
  await fixture.advance();
  const oldSignal = fixture.reads[0].signal;

  fixture.setProjects('local', other);
  fixture.setFile('local', other, snapshot(fixture.now(), [{ id: 'from-new-root', state: 'queued' }]));
  await fixture.advance();
  assert.equal(oldSignal.aborted, true);
  assert.deepEqual(fixture.reads.map(read => read.cwd), [root, other]);
  pending.resolve(snapshot(fixture.now(), [{ id: 'from-removed-root' }]));
  await fixture.settle();
  assert.deepEqual(fixture.store.get().items.map(item => item.id), ['from-new-root']);
  off();
}

console.log('Queue tests passed for attribution, index reuse, badge snapshots, root polling, remote clocks, connection races, and state pruning.');
