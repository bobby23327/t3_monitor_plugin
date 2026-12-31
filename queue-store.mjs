// Cross-machine read-only queue store combining local and T3 Connect environments.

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
const TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled', 'timed_out']);
const LIVE_THREAD_STATES = new Set(['running', 'waiting', 'preparing', 'starting']);
const GENERIC_LABELS = new Set([
  'bench', 'build', 'check', 'cmake', 'compile', 'configure', 'debug',
  'dotnet', 'ninja', 'powershell', 'python', 'release', 'shell', 'zsh'
]);
const QUEUE_STAGE_SHORT = new Map([
  ['compile', '编译'], ['configure', '配置'], ['link', '链接'], ['shader', '着色器'],
  ['gpu', 'GPU'], ['play', '试玩'], ['bench', '基准'], ['test', '测试'], ['lease', '租约']
]);
const SNAPSHOT_STALE_MS = 25_000;
const READ_TIMEOUT_MS = 5_000;
const STALE_FAILURES = 3;
const EMPTY_THREADS = [];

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

function isWindowsPath(path) {
  return /^[a-z]:(?:\/|$)/i.test(path) || path.startsWith('//');
}

export function normalizePath(value) {
  if (typeof value !== 'string') return '';
  let path = value.trim().replaceAll('\\', '/');
  const unc = /^\/\/[^/]/.test(path);
  path = path.replace(/\/+/g, '/');
  if (unc && path.length > 1) path = '/' + path;
  if (path !== '/' && !/^[a-z]:\/$/i.test(path)) path = path.replace(/\/$/, '');
  return isWindowsPath(path) ? path.toLowerCase() : path;
}

export function buildThreadIndex(threads) {
  const byId = new Map();
  for (const thread of threads ?? EMPTY_THREADS) {
    if (thread?.id && !thread.deletedAt) byId.set(thread.id, thread);
  }

  const groups = new Map();
  for (const thread of byId.values()) {
    if (thread.archivedAt) continue;
    const path = normalizePath(thread.worktreePath);
    if (!path) continue;
    let group = groups.get(path);
    if (!group) groups.set(path, group = []);
    group.push(thread);
  }

  const activeByWorktree = new Map();
  for (const [path, group] of groups) {
    const eligible = group.length === 1 ? group
      : group.filter(thread => LIVE_THREAD_STATES.has(thread.activityRunStatus ?? thread.status));
    activeByWorktree.set(path, eligible.length === 1 ? eligible[0] : null);
  }
  const activeWorktreesDesc = [...activeByWorktree.keys()].sort((a, b) => b.length - a.length);
  return { byId, activeByWorktree, activeWorktreesDesc };
}

function matchWorktree(path, { activeByWorktree, activeWorktreesDesc }) {
  if (!path || !activeWorktreesDesc.length) return null;
  if (activeByWorktree.has(path)) return { path, thread: activeByWorktree.get(path) };

  // Look up path ancestors directly, starting with the longest possible match.
  for (let end = path.lastIndexOf('/', activeWorktreesDesc[0].length); end >= 0; ) {
    if (end < 2 && path.startsWith('//')) break;
    const root = end === 0 || (end === 2 && path[1] === ':');
    const prefix = path.slice(0, root ? end + 1 : end);
    if (activeByWorktree.has(prefix)) return { path: prefix, thread: activeByWorktree.get(prefix) };
    if (root) break;
    end = path.lastIndexOf('/', end - 1);
  }
  return null;
}

function bestWorktree(paths, index) {
  let best = null;
  for (const path of paths) {
    const match = matchWorktree(normalizePath(path), index);
    if (!match) continue;
    if (!best || match.path.length > best.path.length) best = match;
    else if (match.path.length === best.path.length && match.path !== best.path) {
      best = { path: best.path, thread: null };
    }
  }
  return best;
}

function separateTokenPattern(tokens, { ignoreCase = false, path = false } = {}) {
  if (!tokens.size) return null;
  const escaped = [...tokens].map(token => token.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'));
  const tokenChar = '[\\p{L}\\p{M}\\p{N}_.@+/-]';
  const prefix = path ? '(?:\\./)?' : '';
  const suffix = path ? '/*' : '';
  return new RegExp('(?<!' + tokenChar + ')' + prefix + '(?:' + escaped.join('|') + ')' + suffix
    + '(?!' + tokenChar + ')', ignoreCase ? 'iu' : 'u');
}

function buildDirPatterns(buildDirs) {
  const exactCase = new Set();
  const folded = new Set();
  for (const dir of buildDirs) {
    const path = normalizePath(dir);
    if (!path || path === '/' || /^[a-z]:\/$/i.test(path)) continue;
    const tokens = isWindowsPath(path) ? folded : exactCase;
    tokens.add(path);
    const buildStart = path.indexOf('/build/');
    if (buildStart >= 0) tokens.add(path.slice(buildStart + 1));
    const lastSlash = path.lastIndexOf('/');
    const parentSlash = lastSlash > 0 ? path.lastIndexOf('/', lastSlash - 1) : -1;
    if (parentSlash >= 0) tokens.add(path.slice(parentSlash + 1));
  }
  return [
    separateTokenPattern(exactCase, { path: true }),
    separateTokenPattern(folded, { path: true, ignoreCase: true })
  ];
}

function matchCommand(item, commands, buildDirs, environmentId) {
  if (!commands?.length) return null;
  const id = item.source === 'jobq' && typeof item.id === 'string' && item.id
    ? separateTokenPattern(new Set([item.id]), { ignoreCase: true }) : null;
  const [exactPath, foldedPath] = buildDirPatterns(buildDirs);
  const label = typeof item.label === 'string' ? item.label.trim().toLowerCase() : '';
  const labelPattern = label.length >= 5 && !GENERIC_LABELS.has(label)
    ? separateTokenPattern(new Set([label]), { ignoreCase: true }) : null;
  if (!id && !exactPath && !foldedPath && !labelPattern) return null;

  let best = null;
  for (const record of commands) {
    if (!record?.threadId || (record.environmentId != null && record.environmentId !== environmentId)) continue;
    const history = record.commands ?? [];
    for (let i = history.length - 1; i >= 0; i--) {
      const command = history[i];
      const input = command?.input || command?.norm;
      if (typeof input !== 'string' || !input) continue;
      const text = input.replaceAll('\\', '/');
      let score = 0;
      if (id?.test(text)) score = 100;
      else if (exactPath?.test(text) || foldedPath?.test(text)) score = 80;
      else if (labelPattern?.test(text)) score = 60;
      if (!score) continue;
      if (!best || score > best.score) best = { score, record, command, ambiguous: false };
      else if (score === best.score && record.threadId !== best.record.threadId) best.ambiguous = true;
    }
  }
  return best;
}

export function shortHostLabel(label, primary) {
  const text = (label || '').trim();
  if (!text) return primary ? '本机' : '远端';
  if (/macbook/i.test(text)) return 'Mac';
  if (text.length <= 10) return text;
  return text.slice(0, 9) + '…';
}

export function hostShortCode(label, platform, primary, index) {
  if (/mac|darwin/i.test(platform || '') || /macbook/i.test(label || '')) return 'M';
  if (/win/i.test(platform || '')) return 'W';
  if (/linux/i.test(platform || '')) return 'L';
  if (primary) return 'H';
  return String(index + 1);
}

function disambiguateHostLabels(hosts, field, separator) {
  const groups = new Map();
  for (const host of hosts) {
    const label = host[field];
    let group = groups.get(label);
    if (!group) groups.set(label, group = []);
    group.push(host);
  }
  const used = new Set(groups.keys());
  for (const [label, group] of groups) {
    if (group.length < 2) continue;
    let suffix = 1;
    for (const host of group) {
      let unique;
      do { unique = label + separator + suffix++; } while (used.has(unique));
      used.add(unique);
      host[field] = unique;
    }
  }
}

// Shared by monitor.mjs and the queue store.
export function createCommandIndex() {
  const byThread = new Map();
  const listeners = new Set();
  return {
    update(environmentId, threadId, record) {
      const key = environmentId + '\0' + threadId;
      if (!record?.commands?.length) {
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
      for (const record of byThread.values()) {
        if (record.environmentId === environmentId) list.push(record);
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

function resolveAttribution(thread, context, index, matchSource, confidence, commandItemId = null) {
  const { environmentId, threadIndexForEnvironment } = context;
  const itemKey = context.threadItemKey ?? ((envId, threadId) => envId + ':' + threadId);
  let root = thread;
  let rootEnvironmentId = environmentId;
  let visited;
  while (true) {
    const delegated = root.delegatedFrom;
    const parentId = delegated?.threadId || root.lineage?.parentThreadId || root.parentThreadId;
    if (!parentId) break;
    const parentEnvironmentId = (delegated?.threadId && delegated.environmentId) || rootEnvironmentId;
    const parentIndex = parentEnvironmentId === environmentId ? index : threadIndexForEnvironment?.(parentEnvironmentId);
    const parent = parentIndex?.byId.get(parentId);
    if (!parent) break;

    visited ??= new Set([environmentId + '\0' + thread.id]);
    const key = parentEnvironmentId + '\0' + parentId;
    if (visited.has(key)) {
      root = thread;
      rootEnvironmentId = environmentId;
      break;
    }
    visited.add(key);
    root = parent;
    rootEnvironmentId = parentEnvironmentId;
  }

  const isSubagent = !!(thread.delegatedFrom || thread.lineage?.parentThreadId || thread.parentThreadId
    || thread.lineage?.relationshipToParent === 'subagent');
  return {
    threadId: thread.id,
    rootThreadId: root.id,
    threadTitle: thread.title || '未命名会话',
    rootTitle: root.title || thread.delegatedFrom?.title || thread.title || '未命名会话',
    subagentLabel: isSubagent ? (thread.title || '子 Agent') : null,
    branch: thread.branch || root.branch || '',
    model: thread.modelSelection?.model || root.modelSelection?.model || '',
    matchSource,
    commandItemId,
    itemKey: itemKey(rootEnvironmentId, root.id),
    targetItemKey: itemKey(environmentId, thread.id),
    color: threadColor(root.id),
    rootEnvironmentId,
    targetEnvironmentId: environmentId,
    confidence
  };
}

export function attributeJob(item, context) {
  const { environmentId, threads, commands } = context;
  const index = context.threadIndex ?? buildThreadIndex(threads);

  // An explicit ID which resolves in the environment wins over an unloaded ID.
  let unloadedId = null;
  for (const id of [item.caller_thread_id, item.webhook_thread_id]) {
    if (typeof id !== 'string' || !id) continue;
    const thread = index.byId.get(id);
    if (thread) return resolveAttribution(thread, context, index, 'explicit', 'high');
    unloadedId ??= id;
  }
  if (unloadedId) {
    return resolveAttribution({ id: unloadedId, title: unloadedId.slice(0, 14) },
      context, index, 'explicit-unloaded', 'medium');
  }

  const buildDirs = Array.isArray(item.build_dirs) ? item.build_dirs : [];
  const commandMatch = matchCommand(item, commands, buildDirs, environmentId);
  const strongCommand = commandMatch?.score >= 80;
  let worktreeMatch = null;
  let buildMatch = null;
  if (!strongCommand) {
    worktreeMatch = bestWorktree([item.worktree, item.cwd], index);
    if (worktreeMatch?.thread) return resolveAttribution(worktreeMatch.thread, context, index, 'worktree', 'medium');

    buildMatch = bestWorktree(buildDirs, index);
    if (buildMatch?.thread) return resolveAttribution(buildMatch.thread, context, index, 'build-dir-worktree', 'medium');
  }

  if (commandMatch && !commandMatch.ambiguous) {
    const { record, command, score } = commandMatch;
    const thread = index.byId.get(record.threadId) ?? { ...record, id: record.threadId };
    return resolveAttribution(thread, context, index, 'command', score === 100 ? 'high' : 'medium', command.id ?? null);
  }

  const title = item.pid ? '外部终端 (PID ' + item.pid + ')' : '外部进程';
  return {
    threadId: null,
    rootThreadId: null,
    threadTitle: title,
    rootTitle: title,
    subagentLabel: null,
    branch: '',
    model: '',
    matchSource: 'external',
    commandItemId: null,
    itemKey: null,
    targetItemKey: null,
    color: 'var(--muted-foreground)',
    rootEnvironmentId: null,
    targetEnvironmentId: null,
    confidence: commandMatch?.ambiguous || worktreeMatch || buildMatch ? 'ambiguous' : 'external'
  };
}

function formatBadge(badge) {
  const { running, queued, waitingLease, stalled } = badge;
  const stage = running?.stage ?? null;
  const label = running ? running.label || running.slug || running.id : null;
  const pct = Number.isFinite(running?.progress?.pct) ? Math.round(running.progress.pct) : null;
  let text = null;
  let tone = null;
  let tooltip = null;
  if (running) {
    const stageText = QUEUE_STAGE_SHORT.get(stage) ?? '队列';
    const quiet = stalled || running.stalled;
    text = quiet ? '静默' : pct === null ? stageText + '中' : stageText + ' ' + pct + '%';
    tone = quiet ? 'wait' : 'active';
    tooltip = '队列任务：' + label;
  } else if (waitingLease > 0 || queued > 0) {
    text = waitingLease > 0 ? '等租约' : '排 ×' + queued;
    tone = waitingLease > 0 ? 'wait' : 'normal';
    const waitingText = waitingLease > 0 ? waitingLease + ' 项等租约 ' : '';
    const queuedText = queued > 0 ? queued + ' 项排队' : '';
    tooltip = ('排队中：' + waitingText + queuedText).trim();
  }
  return { running, queued, waitingLease, stalled, stage, label, text, tooltip, tone, pct };
}

export function queueBadgeLabel(badge) {
  if (!badge) return null;
  const view = Object.hasOwn(badge, 'text') ? badge : formatBadge(badge);
  return view.text === null ? null : [view.text, view.tone];
}

function sameBadge(previous, next) {
  return previous && previous.running?.id === next.running?.id
    && previous.queued === next.queued && previous.waitingLease === next.waitingLease
    && previous.stalled === next.stalled && previous.stage === next.stage
    && previous.label === next.label && previous.text === next.text
    && previous.tooltip === next.tooltip && previous.tone === next.tone && previous.pct === next.pct;
}


function snapshotAge(env, snapshot, generatedMono, wallNow, monotonicNow) {
  const generated = snapshot.generated_at;
  if (env.meta.primary && Number.isFinite(generated)) return Math.max(0, wallNow - generated * 1000);
  return Math.max(0, monotonicNow - generatedMono);
}

function snapshotTiming(env, wallNow, monotonicNow) {
  if (!env.snapshot) {
    return { snapshotAgeMs: null, snapshotStale: false, ageDeltaS: 0, activeTimerBucket: null, staleAgeBucket: null };
  }
  const snapshotAgeMs = snapshotAge(env, env.snapshot, env.snapshotGeneratedMono, wallNow, monotonicNow);
  const snapshotStale = env.meta.connected
    && (snapshotAgeMs > SNAPSHOT_STALE_MS || env.consecutiveFailures >= STALE_FAILURES);
  const ticking = env.meta.connected && !snapshotStale && env.hasActive;
  return {
    snapshotAgeMs,
    snapshotStale,
    ageDeltaS: ticking ? Math.min(30, snapshotAgeMs / 1000) : 0,
    activeTimerBucket: ticking ? Math.floor(monotonicNow / 1000) : null,
    staleAgeBucket: snapshotStale ? Math.floor(snapshotAgeMs / 1000) : null
  };
}

function resourceMetrics(env) {
  const ramBytes = env.resources?.availableMemoryBytes;
  const ramMegabytes = env.snapshot?.host?.ram_avail_mb;
  const cpu = env.resources?.cpuUtilization;
  return {
    cpuPct: Number.isFinite(cpu) ? Math.round(cpu * 100) : null,
    ramAvailGb: Number.isFinite(ramBytes) ? (ramBytes / 1024 ** 3).toFixed(1) + 'G'
      : Number.isFinite(ramMegabytes) ? (ramMegabytes / 1024).toFixed(1) + 'G' : null
  };
}

function parseSnapshot(text, env) {
  if (typeof text !== 'string' || !text) return null;
  if (text === env.rawText) return env.snapshot;
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (snapshot?.schema_version !== 1 || !Array.isArray(snapshot.items)) return null;
  snapshot.items = snapshot.items.filter(item => item && typeof item === 'object' && !Array.isArray(item)
    && typeof item.id === 'string' && item.id.trim());
  return snapshot;
}

function snapshotGenerationMono(env, snapshot, text, now) {
  const previous = env.snapshot;
  const { generated_at: generated, heartbeat_at: heartbeat, content_rev: revision } = snapshot;
  const hasGenerationTime = Number.isFinite(generated);
  const hasHeartbeat = Number.isFinite(heartbeat);
  const sameStamp = previous && generated === previous.generated_at && heartbeat === previous.heartbeat_at
    && revision === previous.content_rev && (hasGenerationTime || hasHeartbeat || revision != null || text === env.rawText);
  const gap = hasGenerationTime && hasHeartbeat ? Math.max(0, (heartbeat - generated) * 1000) : 0;
  const generation = sameStamp ? env.snapshotGeneratedMono : now - gap;

  // A fresh host resource sample supplies a clock observation even on the first file read.
  const sample = env.resourceSample;
  if (env.meta.primary || !hasGenerationTime || !sample || now - sample.observedAt > SNAPSHOT_STALE_MS) return generation;
  const fromSample = sample.observedAt - (sample.sampledAt - generated * 1000);
  return Math.min(generation, fromSample);
}

function newestSnapshot(candidate, previous) {
  if (!previous) return true;
  const timestamp = snap => Number.isFinite(snap.generated_at) ? snap.generated_at
    : Number.isFinite(snap.heartbeat_at) ? snap.heartbeat_at : -Infinity;
  const a = timestamp(candidate);
  const b = timestamp(previous);
  return a > b || (a === b && (candidate.heartbeat_at ?? -Infinity) > (previous.heartbeat_at ?? -Infinity));
}

const EMPTY_THREAD_INDEX = buildThreadIndex(EMPTY_THREADS);

export function createQueueStore(queueHost, {
  page = typeof document !== 'undefined' ? document : { hidden: false, addEventListener() {}, removeEventListener() {} },
  clock = globalThis,
  commands = commandIndex
} = {}) {
  const listeners = new Set();
  const badgeListeners = new Map();
  const envs = new Map();
  const pinnedKeys = new Set();
  let prevItemStates = new Map();
  let notifications = [];
  const emptyState = () => ({ visible: false, hosts: [], items: [], badges: new Map(), notifications, pinnedKeys });
  let current = emptyState();
  let started = false;
  let stopEnvs = null;
  let stopCmds = null;
  let timer = null;
  let timerAt = Infinity;
  let disposed = false;

  const monotonicNow = () => clock.performance?.now?.() ?? clock.Date.now();
  const threadIndexForEnvironment = id => envs.get(id)?.threadIndex;
  const notifyAll = () => {
    for (const fn of listeners) fn();
  };
  const notifyBadge = key => badgeListeners.get(key)?.forEach(fn => fn());

  function pushNotification(note) {
    const at = clock.Date.now();
    notifications = [...notifications.slice(-4), { id: at + '-' + Math.random().toString(36).slice(2, 6), at, ...note }];
  }

  function recompute() {
    const wallNow = clock.Date.now();
    const monoNow = monotonicNow();
    const hosts = [];
    const items = [];
    const nextBadges = new Map();
    const nextItemStates = new Map();
    let visible = false;

    const sortedEnvs = [...envs.values()].sort((a, b) => Number(b.meta.primary) - Number(a.meta.primary)
      || (a.meta.label ?? '').localeCompare(b.meta.label ?? '')
      || a.meta.environmentId.localeCompare(b.meta.environmentId));

    for (const [index, env] of sortedEnvs.entries()) {
      const { environmentId, label, primary, transport, connected, phase } = env.meta;
      const snap = env.snapshot;
      if (snap) visible = true;
      const timing = snapshotTiming(env, wallNow, monoNow);
      env.renderedTiming = timing;
      if (!snap && (primary || !env.hasMozeProject)) continue;

      const hostInfo = snap?.host ?? {};
      hosts.push({
        environmentId,
        label,
        shortLabel: shortHostLabel(label, primary),
        short: hostShortCode(label, hostInfo.platform, primary, index),
        primary,
        transport,
        connected,
        phase,
        hasSnapshot: !!snap,
        lastSeenAt: env.lastSeenAt,
        staleMs: env.lastSeenMono === null ? null : Math.max(0, monoNow - env.lastSeenMono),
        daemonRunning: hostInfo.daemon_running !== false,
        snapshotAgeMs: timing.snapshotAgeMs,
        snapshotStale: timing.snapshotStale,
        cpuPool: hostInfo.cpu_pool ?? null,
        cpuUsed: hostInfo.cpu_used ?? 0,
        gpuState: hostInfo.gpu_state ?? 'idle',
        gpuHolderSlug: hostInfo.gpu_holder_slug ?? null,
        ...resourceMetrics(env),
        drainingForBench: !!hostInfo.draining_for_bench,
        leaseProtectedWaiting: !!hostInfo.lease_protected_waiting,
        lanes: snap?.lanes ?? {},
        counts: snap?.counts ?? { running: 0, waiting_lease: 0, queued: 0, recent: 0 },
        truncatedQueued: snap?.truncated_queued ?? 0
      });
    }
    if (hosts.length > 1) {
      disambiguateHostLabels(hosts, 'shortLabel', ' ');
      disambiguateHostLabels(hosts, 'short', '');
    }

    for (const host of hosts) {
      const { environmentId, label, shortLabel, short, connected, daemonRunning, snapshotStale, snapshotAgeMs, transport } = host;
      const env = envs.get(environmentId);
      if (!env.snapshot) continue;
      const { ageDeltaS } = env.renderedTiming;
      const context = {
        environmentId,
        threadIndex: env.threadIndex,
        threadIndexForEnvironment,
        commands: commands.forEnvironment(environmentId),
        threadItemKey: queueHost?.threadItemKey
      };

      for (const raw of env.snapshot.items) {
        const attr = attributeJob(raw, context);
        const key = environmentId + ':' + raw.id;
        const previous = prevItemStates.get(key);
        if (previous && previous !== raw.state && pinnedKeys.has(key)) {
          const startedRunning = raw.state === 'running' && (previous === 'queued' || previous === 'waiting_lease');
          const finished = ACTIVE_STATES.has(previous) && TERMINAL_STATES.has(raw.state);
          if (startedRunning || finished) {
            const suffix = startedRunning ? '已开始运行' : raw.state === 'succeeded' ? '已完成'
              : raw.state === 'cancelled' ? '已取消' : '执行失败';
            pushNotification({
              tone: startedRunning ? 'info' : raw.state === 'succeeded' ? 'success' : 'error',
              title: raw.slug + ' ' + suffix,
              body: shortLabel + ' · ' + attr.rootTitle,
              environmentId: attr.targetEnvironmentId ?? environmentId,
              threadId: attr.threadId
            });
          }
          if (finished) pinnedKeys.delete(key);
        }
        nextItemStates.set(key, raw.state);

        const item = {
          ...raw,
          key,
          environmentId,
          hostLabel: label,
          hostShortLabel: shortLabel,
          hostShort: short,
          hostConnected: connected,
          hostDaemonRunning: daemonRunning,
          hostSnapshotStale: snapshotStale,
          snapshotAgeMs,
          transport,
          wait_s: (raw.wait_s || 0) + (raw.state === 'queued' || raw.state === 'waiting_lease' ? ageDeltaS : 0),
          run_s: (raw.run_s || 0) + (raw.state === 'running' ? ageDeltaS : 0),
          blockerKeys: Array.isArray(raw.blocker_ids) ? raw.blocker_ids.map(id => environmentId + ':' + id) : [],
          attr
        };
        items.push(item);

        if (!attr.rootThreadId || !ACTIVE_STATES.has(raw.state)) continue;
        const badgeKey = JSON.stringify([attr.rootEnvironmentId, attr.rootThreadId]);
        let badge = nextBadges.get(badgeKey);
        if (!badge) nextBadges.set(badgeKey, badge = { running: null, queued: 0, waitingLease: 0, stalled: false });
        if (raw.state === 'running') {
          if (!badge.running || (Number.isFinite(raw.progress?.pct) && !Number.isFinite(badge.running.progress?.pct))) {
            badge.running = item;
          }
          if (raw.stalled) badge.stalled = true;
        } else if (raw.state === 'waiting_lease') {
          badge.waitingLease++;
        } else {
          badge.queued++;
        }
      }
    }

    prevItemStates = nextItemStates;
    for (const key of pinnedKeys) {
      if (!prevItemStates.has(key)) pinnedKeys.delete(key);
    }

    const prevBadges = current.badges;
    for (const [key, badge] of nextBadges) {
      const next = formatBadge(badge);
      const previous = prevBadges.get(key);
      nextBadges.set(key, sameBadge(previous, next) ? previous : next);
    }
    current = { visible, hosts, items, badges: nextBadges, notifications, pinnedKeys };
    notifyAll();
    for (const [key, badge] of nextBadges) {
      if (prevBadges.get(key) !== badge) notifyBadge(key);
    }
    for (const key of prevBadges.keys()) {
      if (!nextBadges.has(key)) notifyBadge(key);
    }
  }

  async function readCandidate(environmentId, cwd, pollSignal) {
    const deadline = new AbortController();
    const signal = AbortSignal.any([pollSignal, deadline.signal]);
    const timeout = clock.setTimeout(() => deadline.abort(), READ_TIMEOUT_MS);
    let cancel;
    const cancelled = new Promise(resolve => {
      cancel = () => {
        clock.clearTimeout(timeout);
        resolve(null);
      };
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      // The fifth argument is optional for host bridges with their own RPC timeout.
      const text = await Promise.race([
        cancelled,
        queueHost.readProjectFile(environmentId, cwd, SNAPSHOT_RELPATH, READ_TIMEOUT_MS, signal)
      ]);
      return signal.aborted ? null : text;
    } catch {
      return null;
    } finally {
      clock.clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
    }
  }

  function updateSnapshotView(env, contentChanged) {
    if (!env.snapshot) return;
    const next = snapshotTiming(env, clock.Date.now(), monotonicNow());
    const previous = env.renderedTiming;
    if (contentChanged || !previous || next.snapshotStale !== previous.snapshotStale
        || next.activeTimerBucket !== previous.activeTimerBucket || next.staleAgeBucket !== previous.staleAgeBucket) {
      recompute();
      return;
    }

    publishResourceMetrics(env);
  }

  async function pollEnv(env) {
    const generation = env.connGen;
    const controller = new AbortController();
    env.pollController = controller;
    const { environmentId } = env.meta;
    const knownKey = env.snapshotCwd;
    const knownCwd = env.candidates.get(knownKey);
    const candidates = knownCwd
      ? [[knownKey, knownCwd], ...[...env.candidates].filter(([key]) => key !== knownKey)]
      : env.candidates;
    const probeAll = env.probeAllRoots || snapshotTiming(env, clock.Date.now(), monotonicNow()).snapshotStale;
    let attempted = false;
    let best = null;
    let contentChanged = false;

    try {
      for (const [key, cwd] of candidates) {
        const badRoot = env.badRoots.get(key);
        if (badRoot && monotonicNow() < badRoot.retryAt) continue;
        attempted = true;
        const text = await readCandidate(environmentId, cwd, controller.signal);
        if (generation !== env.connGen) return;

        const snapshot = parseSnapshot(text, env);
        const now = monotonicNow();
        if (!snapshot) {
          const failures = (badRoot?.failures ?? 0) + 1;
          const backoff = Math.min(60_000, 1000 * 2 ** Math.min(failures - 1, 6));
          env.badRoots.set(key, { failures, retryAt: now + backoff });
          continue;
        }

        env.badRoots.delete(key);
        const generatedMono = snapshotGenerationMono(env, snapshot, text, now);
        if (newestSnapshot(snapshot, best?.snapshot)) best = { snapshot, key, text, generatedMono };
        if (key === knownKey && !probeAll && snapshotAge(env, snapshot, generatedMono, clock.Date.now(), now) <= SNAPSHOT_STALE_MS) {
          break;
        }
      }

      if (best) {
        const { snapshot, key, text, generatedMono } = best;
        const revision = snapshot.content_rev;
        const stableRevision = (Number.isFinite(revision) || (typeof revision === 'string' && revision.length > 0))
          && revision === env.snapshot?.content_rev;
        contentChanged = key !== env.snapshotCwd || (text !== env.rawText && !stableRevision)
          || snapshot.truncated_queued !== env.snapshot?.truncated_queued;
        env.snapshot = snapshot;
        env.snapshotCwd = key;
        if (text !== env.rawText) {
          const counts = snapshot.counts;
          env.hasActive = counts?.running > 0 || counts?.waiting_lease > 0 || counts?.queued > 0
            || snapshot.items.some(item => ACTIVE_STATES.has(item.state));
          env.rawText = text;
        }
        env.snapshotGeneratedMono = generatedMono;
        env.lastSeenAt = clock.Date.now();
        env.lastSeenMono = monotonicNow();
        env.consecutiveFailures = 0;
        env.probeAllRoots = false;
      } else if (attempted) {
        env.consecutiveFailures++;
      }
    } finally {
      if (generation === env.connGen) {
        env.pollController = null;
        const now = monotonicNow();
        const { primary } = env.meta;
        const interval = env.snapshot ? (env.hasActive ? (primary ? 1500 : 2500) : (primary ? 7000 : 12000)) : 15000;
        let retryAt = Infinity;
        for (const key of env.candidates.keys()) {
          retryAt = Math.min(retryAt, env.badRoots.get(key)?.retryAt ?? now);
        }
        env.nextPollAt = Math.max(now + interval, retryAt);
        schedulePoll();
      }
    }

    updateSnapshotView(env, contentChanged);
  }

  function canPoll(env) {
    return env.meta.connected && !env.pollController && env.candidates.size > 0;
  }

  function schedulePoll() {
    let earliest = Infinity;
    if (started && !disposed && !page.hidden && queueHost?.readProjectFile) {
      for (const env of envs.values()) {
        if (canPoll(env)) earliest = Math.min(earliest, env.nextPollAt);
      }
    }

    if (earliest === timerAt) return;
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    timerAt = earliest;
    if (!Number.isFinite(earliest)) return;

    timer = clock.setTimeout(() => {
      timer = null;
      timerAt = Infinity;
      if (!started || disposed || page.hidden) return;
      const now = monotonicNow();
      for (const env of envs.values()) {
        if (canPoll(env) && env.nextPollAt <= now) void pollEnv(env);
      }
      schedulePoll();
    }, Math.max(0, earliest - monotonicNow()));
  }

  function invalidatePoll(env) {
    env.connGen++;
    const controller = env.pollController;
    env.pollController = null;
    controller?.abort();
  }

  function stopResources(env) {
    const watch = env.resourceWatch;
    env.resourceWatch = null;
    watch?.stop?.();
  }

  function publishResourceMetrics(env) {
    const index = current.hosts.findIndex(host => host.environmentId === env.meta.environmentId);
    if (index === -1) return;
    const host = current.hosts[index];
    const metrics = resourceMetrics(env);
    if (host.cpuPct === metrics.cpuPct && host.ramAvailGb === metrics.ramAvailGb) return;
    const hosts = current.hosts.slice();
    hosts[index] = { ...host, ...metrics };
    current = { ...current, hosts };
    notifyAll();
  }

  function syncResources(env) {
    if (!started || page.hidden || !env.meta.connected) {
      stopResources(env);
      return;
    }
    if (env.resourceWatch || !queueHost.watchHostResources) return;

    const watch = { stop: null };
    env.resourceWatch = watch;
    const { environmentId } = env.meta;
    watch.stop = queueHost.watchHostResources(environmentId, resources => {
      if (env.resourceWatch !== watch) return;
      env.resources = resources;
      const sampledAt = resources?.sampledAt;
      if (Number.isFinite(sampledAt) && sampledAt !== env.resourceSample?.sampledAt) {
        env.resourceSample = { sampledAt, observedAt: monotonicNow() };
      }
      publishResourceMetrics(env);
    });
    if (env.resourceWatch !== watch) watch.stop?.();
  }

  function updateProjects(env, projects) {
    const candidates = new Map();
    for (const project of projects ?? []) {
      const cwd = project?.workspaceRoot;
      const key = normalizePath(cwd);
      if (key && !candidates.has(key)) candidates.set(key, cwd);
    }

    const previousCandidates = env.candidates;
    env.candidates = candidates;
    if (candidates.size !== previousCandidates.size || [...candidates.keys()].some(key => !previousCandidates.has(key))) {
      invalidatePoll(env);
      for (const key of env.badRoots.keys()) {
        if (!candidates.has(key)) env.badRoots.delete(key);
      }
      env.probeAllRoots = true;
      env.nextPollAt = 0;
      schedulePoll();
    }

    const hadMozeProject = env.hasMozeProject;
    env.hasMozeProject = (projects ?? []).some(p => /moze/i.test(p?.title || p?.workspaceRoot || ''));
    return hadMozeProject !== env.hasMozeProject;
  }

  function makeEnvironment(meta) {
    const { environmentId } = meta;
    const env = {
      meta: { ...meta },
      hasMozeProject: false,
      candidates: new Map(),
      threads: EMPTY_THREADS,
      threadIndex: EMPTY_THREAD_INDEX,
      resources: null,
      resourceSample: null,
      resourceWatch: null,
      snapshot: null,
      snapshotCwd: null,
      snapshotGeneratedMono: null,
      rawText: null,
      renderedTiming: null,
      hasActive: false,
      lastSeenAt: null,
      lastSeenMono: null,
      nextPollAt: 0,
      connGen: 0,
      pollController: null,
      probeAllRoots: true,
      badRoots: new Map(),
      consecutiveFailures: 0
    };
    envs.set(environmentId, env);
    updateProjects(env, queueHost.getProjects?.(environmentId));
    let initializing = true;
    env.stopProjects = queueHost.watchProjects?.(environmentId, projects => {
      if (envs.get(environmentId) !== env) return;
      const changed = updateProjects(env, projects);
      if (!initializing && changed && !env.snapshot && !env.meta.primary) recompute();
    });
    env.stopThreads = queueHost.watchThreads?.(environmentId, threads => {
      const next = threads ?? EMPTY_THREADS;
      if (envs.get(environmentId) !== env || next === env.threads) return;
      env.threads = next;
      env.threadIndex = buildThreadIndex(next);
      if (!initializing && current.visible) recompute();
    });
    initializing = false;
  }

  function removeEnvironment(id, env) {
    envs.delete(id);
    invalidatePoll(env);
    stopResources(env);
    env.stopProjects?.();
    env.stopThreads?.();
  }

  function syncEnvironments(list) {
    if (!started) return;
    const nextIds = new Set();
    let changed = false;
    for (const meta of list ?? []) {
      if (!meta?.environmentId) continue;
      const id = meta.environmentId;
      nextIds.add(id);
      const env = envs.get(id);
      if (!env) {
        makeEnvironment(meta);
        changed = true;
        continue;
      }

      const old = env.meta;
      if (old.connected !== meta.connected) {
        invalidatePoll(env);
        env.resourceSample = null;
        if (meta.connected) {
          env.badRoots.clear();
          env.nextPollAt = 0;
        }
      }
      if (old.connected !== meta.connected || old.primary !== meta.primary || old.label !== meta.label
          || old.phase !== meta.phase || old.transport !== meta.transport) changed = true;
      env.meta = { ...meta };
    }

    for (const [id, env] of envs) {
      if (nextIds.has(id)) continue;
      removeEnvironment(id, env);
      changed = true;
    }
    if (changed) recompute();
    for (const env of envs.values()) syncResources(env);
    schedulePoll();
  }

  function onVisibility() {
    for (const env of envs.values()) {
      if (page.hidden) invalidatePoll(env);
      else env.nextPollAt = 0;
      syncResources(env);
    }
    schedulePoll();
  }

  function start() {
    if (started || disposed || !queueHost?.watchEnvironments) return;
    started = true;
    page.addEventListener('visibilitychange', onVisibility);
    const unwatch = queueHost.watchEnvironments(syncEnvironments);
    if (!started) {
      unwatch?.();
      return;
    }
    stopEnvs = unwatch;
    stopCmds = commands.subscribe(() => { if (current.visible) recompute(); });
    schedulePoll();
  }

  function stop() {
    if (!started) return;
    started = false;
    page.removeEventListener('visibilitychange', onVisibility);
    schedulePoll();
    stopEnvs?.(); stopEnvs = null;
    stopCmds?.(); stopCmds = null;
    for (const [id, env] of envs) removeEnvironment(id, env);
    pinnedKeys.clear();
    prevItemStates.clear();
    notifications = [];
    current = emptyState();
    notifyAll();
    for (const key of badgeListeners.keys()) notifyBadge(key);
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
      if (!prevItemStates.has(jobKey)) return false;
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
      schedulePoll();
    },
    dispose() {
      disposed = true;
      stop();
    }
  };
}
