// Cross-machine read-only queue store combining local + T3 Connect environments.
// Reads `<workspaceRoot>/.cache/moze_queue_snapshot.json` via T3 Code's native
// `projects.readFile` RPC and merges live host resources + 4-level thread attribution.

export const SNAPSHOT_RELPATH = '.cache/moze_queue_snapshot.json';

const THREAD_COLORS = [
  'var(--info,#5098f6)',
  'var(--chart-4,#a78bfa)',
  'var(--success,#26ad83)',
  'var(--warning,#d69522)',
  'var(--destructive,#e75959)',
  'var(--chart-2,#38bdf8)',
  'var(--chart-3,#f59e0b)',
  'var(--chart-5,#ec4899)'
];

const ACTIVE_STATES = new Set(['running', 'waiting_lease', 'queued']);
const SNAPSHOT_STALE_MS = 25_000;

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function threadColor(threadId) {
  if (!threadId) return 'var(--muted-foreground)';
  return THREAD_COLORS[hashString(String(threadId)) % THREAD_COLORS.length];
}

export function normalizePath(p) {
  if (typeof p !== 'string' || !p) return '';
  let s = p.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  if (/^[a-z]:\//i.test(s) || s.startsWith('//')) s = s.toLowerCase();
  return s;
}

function buildDirTokens(buildDirs) {
  const out = [];
  for (const dir of buildDirs ?? []) {
    const norm = normalizePath(dir);
    if (!norm) continue;
    out.push(norm);
    const idx = norm.indexOf('/build/');
    if (idx >= 0) out.push(norm.slice(idx + 1)); // e.g. build/urine-arc or build/p0vfx/build/su
    const parts = norm.split('/').filter(Boolean);
    if (parts.length >= 2) out.push(parts.slice(-2).join('/'));
    if (parts.length >= 1 && parts.at(-1).length >= 4 && parts.at(-1) !== 'build') out.push(parts.at(-1));
  }
  return [...new Set(out)];
}

function shortHostLabel(label, primary) {
  const text = (label || '').trim();
  if (!text) return primary ? '本机' : '远端';
  if (/macbook/i.test(text)) return 'Mac';
  if (text.length <= 10) return text;
  return text.slice(0, 9) + '…';
}

function hostShortCode(label, platform, primary, index) {
  if (/mac|darwin/i.test(platform || '') || /macbook/i.test(label || '')) return 'M';
  if (/win/i.test(platform || '')) return 'W';
  if (/linux/i.test(platform || '')) return 'L';
  if (primary) return 'H';
  return String(index + 1);
}

// Shared live command index populated by monitor.mjs when projections are observed.
export function createCommandIndex() {
  const byThread = new Map(); // env:threadId -> { environmentId, threadId, parentThreadId, title, worktree, commands: [{id, input, norm}] }
  const listeners = new Set();
  return {
    update(environmentId, threadId, record) {
      const key = environmentId + '\0' + threadId;
      if (!record || !record.commands?.length) {
        if (byThread.delete(key)) listeners.forEach(fn => fn());
        return;
      }
      const prev = byThread.get(key);
      if (prev && prev.sig === record.sig) return;
      byThread.set(key, { environmentId, threadId, ...record });
      listeners.forEach(fn => fn());
    },
    forEnvironment(environmentId) {
      const list = [];
      for (const rec of byThread.values()) {
        if (rec.environmentId === environmentId) list.push(rec);
      }
      return list;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}

export const commandIndex = createCommandIndex();

export function attributeJob(item, { environmentId, threads, commands, threadItemKey }) {
  const byId = new Map();
  for (const t of threads ?? []) {
    if (t?.id && !t.deletedAt) byId.set(t.id, t);
  }

  const resolveChain = (thread, matchSource, commandItemId = null) => {
    if (!thread) return null;
    const parentId = thread.delegatedFrom?.threadId ?? thread.lineage?.parentThreadId ?? thread.parentThreadId ?? null;
    const parent = parentId ? byId.get(parentId) : null;
    const root = parent ?? thread;
    const isSub = !!parent || !!thread.delegatedFrom || thread.lineage?.relationshipToParent === 'subagent';
    return {
      threadId: thread.id,
      rootThreadId: root.id,
      threadTitle: thread.title || '未命名会话',
      rootTitle: root.title || thread.delegatedFrom?.title || thread.title || '未命名会话',
      subagentLabel: isSub ? (thread.title || '子 Agent') : null,
      branch: thread.branch || root.branch || '',
      model: thread.modelSelection?.model || root.modelSelection?.model || '',
      matchSource,
      commandItemId,
      itemKey: threadItemKey ? threadItemKey(environmentId, root.id) : `${environmentId}:${root.id}`,
      targetItemKey: threadItemKey ? threadItemKey(environmentId, thread.id) : `${environmentId}:${thread.id}`,
      color: threadColor(root.id)
    };
  };

  // Level 1: Explicit caller_thread_id or webhook_thread_id.
  for (const rawId of [item.caller_thread_id, item.webhook_thread_id]) {
    if (!rawId) continue;
    const exact = byId.get(rawId);
    if (exact) return resolveChain(exact, 'explicit');
    return {
      threadId: rawId,
      rootThreadId: rawId,
      threadTitle: rawId.slice(0, 14),
      rootTitle: rawId.slice(0, 14),
      subagentLabel: null,
      branch: '',
      model: '',
      matchSource: 'explicit-unloaded',
      commandItemId: null,
      itemKey: threadItemKey ? threadItemKey(environmentId, rawId) : `${environmentId}:${rawId}`,
      targetItemKey: threadItemKey ? threadItemKey(environmentId, rawId) : `${environmentId}:${rawId}`,
      color: threadColor(rawId)
    };
  }

  // Level 2: Match live/recent command_execution inputs observed by monitor.mjs.
  const dirTokens = buildDirTokens(item.build_dirs);
  const labelToken = (item.label || '').trim().toLowerCase();
  const cmdRecords = commands ?? [];
  let bestCmdMatch = null;
  for (const rec of cmdRecords) {
    for (let i = rec.commands.length - 1; i >= 0; i--) {
      const cmd = rec.commands[i];
      const text = cmd.norm;
      if (!text) continue;
      let score = 0;
      if (item.source === 'jobq' && item.id && text.includes(item.id.toLowerCase())) score = 100;
      else if (dirTokens.some(tok => tok.length >= 6 && text.includes(tok))) score = 80;
      else if (labelToken.length >= 5 && text.includes(labelToken)) score = 60;
      if (score > (bestCmdMatch?.score ?? 0)) {
        bestCmdMatch = { score, rec, cmd };
      }
    }
  }
  if (bestCmdMatch) {
    const th = byId.get(bestCmdMatch.rec.threadId) ?? {
      id: bestCmdMatch.rec.threadId,
      title: bestCmdMatch.rec.title,
      parentThreadId: bestCmdMatch.rec.parentThreadId
    };
    return resolveChain(th, 'command', bestCmdMatch.cmd.id ?? null);
  }

  // Level 3: Match unique worktreePath / cwd against active non-archived threads.
  const itemPath = normalizePath(item.worktree || item.cwd);
  if (itemPath) {
    const activeThreads = [...byId.values()].filter(t => !t.archivedAt);
    const exactWt = activeThreads.filter(t => t.worktreePath && normalizePath(t.worktreePath) === itemPath);
    if (exactWt.length === 1) return resolveChain(exactWt[0], 'worktree');
    // Prefer a running thread in that exact worktree if multiple exist.
    const liveWt = exactWt.filter(t => ['running', 'waiting', 'preparing', 'starting'].includes(t.activityRunStatus ?? t.status));
    if (liveWt.length === 1) return resolveChain(liveWt[0], 'worktree');
    // Check if build_dir lies strictly inside a thread's dedicated worktree (not root).
    for (const dir of item.build_dirs ?? []) {
      const nd = normalizePath(dir);
      const wtMatches = activeThreads.filter(t => t.worktreePath && nd.startsWith(normalizePath(t.worktreePath) + '/'));
      if (wtMatches.length === 1) return resolveChain(wtMatches[0], 'build-dir-worktree');
    }
  }

  // Level 4: Honest fallback — external terminal / unmanaged process.
  return {
    threadId: null,
    rootThreadId: null,
    threadTitle: item.pid ? `外部终端 (PID ${item.pid})` : '外部进程',
    rootTitle: item.pid ? `外部终端 (PID ${item.pid})` : '外部进程',
    subagentLabel: null,
    branch: '',
    model: '',
    matchSource: 'external',
    commandItemId: null,
    itemKey: null,
    targetItemKey: null,
    color: 'var(--muted-foreground)'
  };
}

export function createQueueStore(queueHost, {
  page = typeof document !== 'undefined' ? document : { hidden: false, addEventListener() {}, removeEventListener() {} },
  clock = globalThis,
  commands = commandIndex
} = {}) {
  const listeners = new Set();
  const badgeListeners = new Map();
  const envs = new Map(); // environmentId -> { meta, projects, threads, resources, snapshot, snapshotCwd, lastSeenAt, lastProbeAt, nextPollAt, inflight, missCwds, stopProjects, stopThreads, stopRes }
  const pinnedKeys = new Set();
  const prevItemStates = new Map(); // jobKey -> state
  let current = {
    visible: false,
    hosts: [],
    items: [],
    badges: new Map(),
    notifications: [],
    pinnedKeys
  };
  let notifications = [];
  let started = false;
  let stopEnvs = null;
  let stopCmds = null;
  let timer = null;
  let disposed = false;

  const notifyAll = () => {
    for (const fn of listeners) fn();
  };

  function pushNotification(note) {
    notifications = [...notifications.slice(-4), { id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), at: clock.Date.now(), ...note }];
  }

  function recompute() {
    const nowMs = clock.Date.now();
    const hosts = [];
    const items = [];
    const nextBadges = new Map();
    let anySnapshot = false;

    const sortedEnvs = [...envs.values()].sort((a, b) => Number(b.meta.primary) - Number(a.meta.primary) || a.meta.label.localeCompare(b.meta.label));
    sortedEnvs.forEach((env, idx) => {
      const snap = env.snapshot;
      if (snap) anySnapshot = true;
      const hostInfo = snap?.host ?? {};
      const res = env.resources;
      const ramAvailGb = Number.isFinite(hostInfo.ram_avail_mb)
        ? (hostInfo.ram_avail_mb / 1024).toFixed(1) + 'G'
        : Number.isFinite(res?.availableMemoryBytes)
          ? (res.availableMemoryBytes / (1024 ** 3)).toFixed(1) + 'G'
          : null;
      const cpuPct = Number.isFinite(res?.cpuUtilization) ? Math.round(res.cpuUtilization * 100) : null;
      const short = hostShortCode(env.meta.label, hostInfo.platform, env.meta.primary, idx);
      const staleMs = env.lastSeenAt ? Math.max(0, nowMs - env.lastSeenAt) : null;
      const daemonRunning = hostInfo.daemon_running !== false;
      const wallAgeMs = snap && Number.isFinite(snap.generated_at) ? Math.max(0, nowMs - snap.generated_at * 1000) : null;
      const changeAgeMs = env.snapshotChangedAt != null ? Math.max(0, nowMs - env.snapshotChangedAt) : null;
      const snapshotAgeMs = snap ? (env.meta.primary ? (wallAgeMs ?? changeAgeMs) : changeAgeMs) : null;
      const snapshotStale = !!(snap && env.meta.connected && snapshotAgeMs != null && snapshotAgeMs > SNAPSHOT_STALE_MS);
      const hasQueueData = !!snap;

      if (hasQueueData || (!env.meta.primary && env.projects.some(p => /moze/i.test(p.title || p.workspaceRoot || '')))) {
        hosts.push({
          environmentId: env.meta.environmentId,
          label: env.meta.label,
          shortLabel: shortHostLabel(env.meta.label, env.meta.primary),
          short,
          primary: env.meta.primary,
          transport: env.meta.transport,
          connected: env.meta.connected,
          phase: env.meta.phase,
          hasSnapshot: hasQueueData,
          lastSeenAt: env.lastSeenAt,
          staleMs,
          daemonRunning,
          snapshotAgeMs,
          snapshotStale,
          cpuPool: hostInfo.cpu_pool ?? null,
          cpuUsed: hostInfo.cpu_used ?? 0,
          cpuPct,
          gpuState: hostInfo.gpu_state ?? 'idle',
          gpuHolderSlug: hostInfo.gpu_holder_slug ?? null,
          ramAvailGb,
          drainingForBench: !!hostInfo.draining_for_bench,
          leaseProtectedWaiting: !!hostInfo.lease_protected_waiting,
          lanes: snap?.lanes ?? {},
          counts: snap?.counts ?? { running: 0, waiting_lease: 0, queued: 0, recent: 0 }
        });
      }

      if (!snap || !Array.isArray(snap.items)) return;
      const envCmds = commands.forEnvironment(env.meta.environmentId);
      const ageDeltaS = env.meta.connected && !snapshotStale && Number.isFinite(snap.generated_at)
        ? Math.max(0, Math.min(30, nowMs / 1000 - snap.generated_at))
        : 0;

      for (const raw of snap.items) {
        const attr = attributeJob(raw, {
          environmentId: env.meta.environmentId,
          threads: env.threads,
          commands: envCmds,
          threadItemKey: queueHost?.threadItemKey
        });
        const key = env.meta.environmentId + ':' + raw.id;
        const prevState = prevItemStates.get(key);
        if (prevState && prevState !== raw.state && pinnedKeys.has(key)) {
          if (raw.state === 'running' && (prevState === 'queued' || prevState === 'waiting_lease')) {
            pushNotification({
              tone: 'info',
              title: `${raw.slug} 已开始运行`,
              body: `${shortHostLabel(env.meta.label, env.meta.primary)} · ${attr.rootTitle}`,
              environmentId: env.meta.environmentId,
              threadId: attr.threadId
            });
          } else if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(raw.state) && ACTIVE_STATES.has(prevState)) {
            pushNotification({
              tone: raw.state === 'succeeded' ? 'success' : 'error',
              title: `${raw.slug} ${raw.state === 'succeeded' ? '已完成' : raw.state === 'cancelled' ? '已取消' : '执行失败'}`,
              body: `${shortHostLabel(env.meta.label, env.meta.primary)} · ${attr.rootTitle}`,
              environmentId: env.meta.environmentId,
              threadId: attr.threadId
            });
            pinnedKeys.delete(key);
          }
        }
        prevItemStates.set(key, raw.state);

        const item = {
          ...raw,
          key,
          environmentId: env.meta.environmentId,
          hostLabel: env.meta.label,
          hostShortLabel: shortHostLabel(env.meta.label, env.meta.primary),
          hostShort: short,
          hostConnected: env.meta.connected,
          hostDaemonRunning: daemonRunning,
          hostSnapshotStale: snapshotStale,
          snapshotAgeMs,
          transport: env.meta.transport,
          wait_s: raw.state === 'queued' || raw.state === 'waiting_lease' ? (raw.wait_s || 0) + ageDeltaS : (raw.wait_s || 0),
          run_s: raw.state === 'running' ? (raw.run_s || 0) + ageDeltaS : (raw.run_s || 0),
          blockerKeys: (raw.blocker_ids ?? []).map(b => env.meta.environmentId + ':' + b),
          attr
        };
        items.push(item);

        // Update compact per-thread sidebar badge (active jobs only).
        if (attr.rootThreadId && ACTIVE_STATES.has(raw.state)) {
          const bKey = JSON.stringify([env.meta.environmentId, attr.rootThreadId]);
          const cur = nextBadges.get(bKey) ?? { running: null, queued: 0, waitingLease: 0, stalled: false };
          if (raw.state === 'running') {
            if (!cur.running || (raw.progress?.pct != null && cur.running.progress?.pct == null)) cur.running = item;
            if (raw.stalled) cur.stalled = true;
          } else if (raw.state === 'waiting_lease') {
            cur.waitingLease += 1;
          } else {
            cur.queued += 1;
          }
          nextBadges.set(bKey, cur);
        }
      }
    });

    const prevBadges = current.badges;
    current = {
      visible: anySnapshot,
      hosts,
      items,
      badges: nextBadges,
      notifications,
      pinnedKeys
    };
    notifyAll();

    // Notify only sidebar rows whose queue badge changed.
    const touched = new Set([...prevBadges.keys(), ...nextBadges.keys()]);
    for (const k of touched) {
      const a = prevBadges.get(k), b = nextBadges.get(k);
      if (a?.queued !== b?.queued || a?.waitingLease !== b?.waitingLease || a?.stalled !== b?.stalled ||
          a?.running?.id !== b?.running?.id || Math.round(a?.running?.progress?.pct ?? -1) !== Math.round(b?.running?.progress?.pct ?? -1)) {
        badgeListeners.get(k)?.forEach(fn => fn());
      }
    }
  }

  async function pollEnv(env) {
    if (disposed || page.hidden || !env.meta.connected || env.inflight || !queueHost?.readProjectFile) return;
    const candidates = env.projects.map(p => p.workspaceRoot).filter(Boolean);
    if (!candidates.length) return;
    env.inflight = true;
    const nowMs = clock.Date.now();
    try {
      // Probe known snapshot cwd first; otherwise probe all projects (skipping recently missed non-Moze ones).
      const ordered = env.snapshotCwd && candidates.includes(env.snapshotCwd)
        ? [env.snapshotCwd, ...candidates.filter(c => c !== env.snapshotCwd)]
        : candidates;
      let bestSnap = null;
      let bestCwd = null;
      for (const cwd of ordered) {
        const lastMiss = env.missCwds.get(cwd);
        if (cwd !== env.snapshotCwd && lastMiss && nowMs - lastMiss < 30000) continue;
        let text = null;
        try {
          text = await queueHost.readProjectFile(env.meta.environmentId, cwd, SNAPSHOT_RELPATH, 5000);
        } catch {
          text = null;
        }
        if (!text) {
          env.missCwds.set(cwd, nowMs);
          continue;
        }
        try {
          const parsed = JSON.parse(text);
          if (parsed && parsed.schema_version === 1 && Array.isArray(parsed.items)) {
            env.missCwds.delete(cwd);
            if (!bestSnap || (parsed.generated_at ?? 0) >= (bestSnap.generated_at ?? 0)) {
              bestSnap = parsed;
              bestCwd = cwd;
            }
            // Fast path: once we have a valid snapshot on this environment, no need to read other projects.
            break;
          }
        } catch {
          // Ignore transient/malformed JSON.
        }
      }
      if (bestSnap) {
        const pollNow = clock.Date.now();
        const genAt = Number.isFinite(bestSnap.generated_at) ? bestSnap.generated_at : null;
        if (genAt !== env.snapshotGeneratedAt) {
          env.snapshotGeneratedAt = genAt;
          env.snapshotChangedAt = pollNow;
        }
        env.snapshot = bestSnap;
        env.snapshotCwd = bestCwd;
        env.lastSeenAt = pollNow;
        recompute();
      }
    } finally {
      env.inflight = false;
      const hasActive = (env.snapshot?.counts?.running ?? 0) + (env.snapshot?.counts?.waiting_lease ?? 0) + (env.snapshot?.counts?.queued ?? 0) > 0;
      const interval = env.snapshot
        ? (hasActive ? (env.meta.primary ? 1500 : 2500) : (env.meta.primary ? 7000 : 12000))
        : 15000;
      env.nextPollAt = clock.Date.now() + interval;
      schedulePoll();
    }
  }

  function schedulePoll() {
    if (disposed || page.hidden || !started || timer !== null) return;
    const nowMs = clock.Date.now();
    let earliest = Infinity;
    for (const env of envs.values()) {
      if (!env.meta.connected || env.inflight || !env.projects.length) continue;
      earliest = Math.min(earliest, env.nextPollAt ?? nowMs);
    }
    if (!Number.isFinite(earliest)) return;
    const delay = Math.max(250, earliest - nowMs);
    timer = clock.setTimeout(() => {
      timer = null;
      if (disposed || page.hidden) return;
      const t = clock.Date.now();
      for (const env of envs.values()) {
        if (env.meta.connected && !env.inflight && env.projects.length && (env.nextPollAt ?? 0) <= t + 50) {
          void pollEnv(env);
        }
      }
      schedulePoll();
    }, delay);
  }

  function syncEnvironments(list) {
    const nextIds = new Set();
    for (const meta of list ?? []) {
      if (!meta?.environmentId) continue;
      nextIds.add(meta.environmentId);
      let env = envs.get(meta.environmentId);
      if (!env) {
        env = {
          meta,
          projects: queueHost.getProjects?.(meta.environmentId) ?? [],
          threads: [],
          resources: null,
          snapshot: null,
          snapshotCwd: null,
          snapshotGeneratedAt: null,
          snapshotChangedAt: null,
          lastSeenAt: null,
          nextPollAt: 0,
          inflight: false,
          missCwds: new Map()
        };
        envs.set(meta.environmentId, env);
        env.stopProjects = queueHost.watchProjects?.(meta.environmentId, projects => {
          env.projects = projects ?? [];
          env.nextPollAt = 0;
          schedulePoll();
        });
        env.stopThreads = queueHost.watchThreads?.(meta.environmentId, threads => {
          env.threads = threads ?? [];
          if (env.snapshot) recompute();
        });
        env.stopRes = queueHost.watchHostResources?.(meta.environmentId, res => {
          env.resources = res;
          if (env.snapshot) recompute();
        });
      } else {
        const reconnected = !env.meta.connected && meta.connected;
        env.meta = meta;
        if (reconnected) env.nextPollAt = 0;
      }
    }
    for (const [id, env] of envs) {
      if (nextIds.has(id)) continue;
      env.stopProjects?.();
      env.stopThreads?.();
      env.stopRes?.();
      envs.delete(id);
    }
    recompute();
    schedulePoll();
  }

  function onVisibility() {
    if (page.hidden) {
      if (timer !== null) { clock.clearTimeout(timer); timer = null; }
      return;
    }
    for (const env of envs.values()) env.nextPollAt = 0;
    schedulePoll();
  }

  function start() {
    if (started || !queueHost?.watchEnvironments) return;
    started = true;
    page.addEventListener('visibilitychange', onVisibility);
    stopEnvs = queueHost.watchEnvironments(syncEnvironments);
    stopCmds = commands.subscribe(() => { if (current.visible) recompute(); });
    schedulePoll();
  }

  function stop() {
    if (!started) return;
    started = false;
    page.removeEventListener('visibilitychange', onVisibility);
    if (timer !== null) { clock.clearTimeout(timer); timer = null; }
    stopEnvs?.(); stopEnvs = null;
    stopCmds?.(); stopCmds = null;
    for (const env of envs.values()) {
      env.stopProjects?.();
      env.stopThreads?.();
      env.stopRes?.();
    }
    envs.clear();
  }

  return {
    get: () => current,
    subscribe(fn) {
      listeners.add(fn);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(fn);
        if (!listeners.size) stop();
      };
    },
    readBadge: key => current.badges.get(key) ?? null,
    listenBadge(key, fn) {
      let set = badgeListeners.get(key);
      if (!set) badgeListeners.set(key, set = new Set());
      set.add(fn);
      return () => { set.delete(fn); if (!set.size) badgeListeners.delete(key); };
    },
    togglePin(jobKey) {
      if (pinnedKeys.has(jobKey)) pinnedKeys.delete(jobKey);
      else pinnedKeys.add(jobKey);
      recompute();
      return pinnedKeys.has(jobKey);
    },
    dismissNotification(id) {
      notifications = notifications.filter(n => n.id !== id);
      recompute();
    },
    refreshNow() {
      for (const env of envs.values()) env.nextPollAt = 0;
      if (timer !== null) { clock.clearTimeout(timer); timer = null; }
      schedulePoll();
    },
    dispose() {
      disposed = true;
      stop();
    }
  };
}
