import assert from 'node:assert/strict';
import {attributeJob, createCommandIndex, createQueueStore, normalizePath, SNAPSHOT_RELPATH} from './queue-store.mjs';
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

console.log('Queue attribution, cross-machine store, sidebar badges, pinned notifications, offline/sleep degradation and visibility pause passed.');
