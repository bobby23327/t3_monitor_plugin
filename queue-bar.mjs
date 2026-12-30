// Always-2-row read-only Global Queue Ribbon mounted across the top of T3 Code.
// Supports local + T3 Connect multi-machine views, blocker X-Ray, hover peek with
// live sanitized log tail, in-place log drawer, 5-lane swimlanes, sidebar spotlight
// with smooth auto-scroll, and reverse sidebar-to-queue hover highlighting.

const ICONS = {
  compile:   ['M5 5h6v6H5z', 'M7 2v3M9 2v3M7 11v3M9 11v3M2 7h3M2 9h3M11 7h3M11 9h3'],
  configure: ['M5 5h6v6H5z', 'M7 2v3M9 2v3M7 11v3M9 11v3'],
  link:      ['M6.5 9.5l3-3', 'M8.5 5.5l1.3-1.3a2.2 2.2 0 0 1 3.1 3.1L11.6 8.6', 'M7.5 10.5l-1.3 1.3a2.2 2.2 0 0 1-3.1-3.1l1.3-1.3'],
  shader:    ['M2 4h12v8H2z', 'M6.2 8m-1.7 0a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0', 'M10.5 6.5v3M12 6.5v3'],
  gpu:       ['M2 4h12v8H2z', 'M6.2 8m-1.7 0a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0', 'M10.5 6.5v3M12 6.5v3'],
  play:      ['M5 3.5l8 4.5-8 4.5z'],
  bench:     ['M8 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10', 'M8 6.5V9l1.8 1.2', 'M6.5 2h3'],
  test:      ['M6 2.5h4', 'M7 2.5v4l-3.2 5.2a1.3 1.3 0 0 0 1.1 1.8h6.2a1.3 1.3 0 0 0 1.1-1.8L9 6.5v-4'],
  check:     ['M3 8.5 6.5 12 13 4.5'],
  fail:      ['M4 4l8 8', 'M12 4l-8 8'],
  lease:     ['M3.5 7h9v6.5h-9z', 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2'],
  stall:     ['M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11', 'M8 5v3.5', 'M8 10.8v.4'],
  gate:      ['M2 5h12v4.5H2z', 'M5 5l-1.5 4.5M8.5 5L7 9.5M12 5l-1.5 4.5', 'M4 9.5V13M12 9.5V13']
};

const LANES = {
  'fast-check':      { label: '快检',     cap: 4, color: 'var(--success,#26ad83)' },
  'cpu-build':       { label: 'CPU构建',  cap: 1, color: 'var(--info,#5098f6)' },
  'gpu-exclusive':   { label: 'GPU独占',  cap: 1, color: 'var(--chart-4,#a78bfa)' },
  'gpu-interactive': { label: '交互试玩', cap: 1, color: 'var(--warning,#d69522)' },
  'bench-exclusive': { label: '基准独占', cap: 1, color: 'var(--destructive,#e75959)' },
  'direct-lease':    { label: '直连租约', cap: 0, color: 'var(--muted-foreground,#888)' }
};

const STATE_TEXT = {
  running: '运行中',
  waiting_lease: '已派发，正等底层租约',
  queued: '排队等待中',
  succeeded: '已完成',
  failed: '执行失败',
  cancelled: '已取消',
  timed_out: '已超时'
};

const CSS = `
[data-t3-queue-shell]:has([data-t3-queue-bar]) [data-slot="sidebar-wrapper"]{
  position:relative !important;min-height:0 !important;height:auto !important;flex:1 1 0% !important;overflow:hidden !important;
}
[data-t3-queue-shell]:has([data-t3-queue-bar]) [data-slot="sidebar-container"]{
  position:absolute !important;top:0 !important;bottom:0 !important;height:100% !important;
}
[data-t3-queue-shell]:has([data-t3-queue-bar]) [data-slot="sidebar-inset"],
[data-t3-queue-shell]:has([data-t3-queue-bar]) [data-slot="sidebar-wrapper"] > main,
[data-t3-queue-shell]:has([data-t3-queue-bar]) [data-slot="sidebar-wrapper"] > div.h-dvh{
  height:100% !important;max-height:100% !important;min-height:0 !important;
}
[data-t3-queue-bar]{
  position:relative;flex:none;width:100%;z-index:35;
  background:color-mix(in srgb,var(--card,var(--background)) 94%,var(--foreground));
  border-bottom:1px solid var(--border);color:var(--foreground);
  font-size:11px;line-height:1.35;font-variant-numeric:tabular-nums;
  user-select:none;-webkit-app-region:no-drag;
}
[data-t3-queue-bar] *,[data-t3-queue-bar] *::before,[data-t3-queue-bar] *::after{box-sizing:border-box}
[data-t3-queue-bar] .qb-meta,[data-t3-queue-bar] .qb-collapsed{
  display:flex;align-items:center;justify-content:center;gap:8px;
  padding:0 calc(var(--workspace-controls-right,12px) + 10.5rem) 0 max(4.75rem,calc(var(--workspace-controls-left,12px) + var(--workspace-titlebar-control-size,2rem) + 1.25rem));
  min-height:var(--workspace-topbar-height,40px);
  -webkit-app-region:drag;
}
[data-t3-queue-bar] .qb-meta{
  border-bottom:1px solid color-mix(in srgb,var(--border) 72%,transparent);
}
[data-t3-queue-bar] .qb-center{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  max-width:100%;min-width:0;position:relative;z-index:2;
  -webkit-app-region:no-drag;
}
[data-t3-queue-bar] .qb-center *,[data-t3-queue-bar] button{-webkit-app-region:no-drag}
[data-t3-queue-bar] .qb-left,[data-t3-queue-bar] .qb-right{display:flex;align-items:center;gap:6px;min-width:0}
[data-t3-queue-bar] .qb-msep{width:1px;height:14px;background:var(--border);flex:none;opacity:.85}
[data-t3-queue-bar] .qb-tabs{
  display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:7px;
  background:var(--muted);flex-shrink:0;
}
[data-t3-queue-bar] .qb-tab{
  appearance:none;border:0;background:transparent;color:var(--muted-foreground);
  font:inherit;font-size:10.5px;padding:1.5px 7px;border-radius:5px;cursor:pointer;
  display:inline-flex;align-items:center;gap:4px;white-space:nowrap;
}
[data-t3-queue-bar] .qb-tab:hover{color:var(--foreground)}
[data-t3-queue-bar] .qb-tab[aria-selected=true]{
  background:var(--card,var(--background));color:var(--foreground);font-weight:600;
  box-shadow:0 1px 2px color-mix(in srgb,var(--foreground) 10%,transparent);
}
[data-t3-queue-bar] .qb-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--success,#26ad83)}
[data-t3-queue-bar] .qb-dot.off{background:var(--muted-foreground);opacity:.45}
[data-t3-queue-bar] .qb-vitals{
  display:inline-flex;align-items:center;gap:7px;font-family:var(--font-mono,monospace);
  font-size:10.5px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
[data-t3-queue-bar] .qb-vitals b{color:var(--foreground);font-weight:600}
[data-t3-queue-bar] .qb-btn{
  appearance:none;border:1px solid transparent;background:transparent;color:var(--muted-foreground);
  font:inherit;font-size:10.5px;padding:2px 6px;border-radius:5px;cursor:pointer;
  display:inline-flex;align-items:center;gap:3px;white-space:nowrap;flex-shrink:0;
}
[data-t3-queue-bar] .qb-btn:hover{background:var(--secondary,color-mix(in srgb,var(--foreground) 8%,transparent));color:var(--foreground)}
[data-t3-queue-bar] .qb-btn[aria-pressed=true]{
  background:color-mix(in srgb,var(--primary,var(--accent)) 16%,transparent);
  border-color:color-mix(in srgb,var(--primary,var(--accent)) 45%,var(--border));
  color:var(--foreground);font-weight:600;
}
[data-t3-queue-bar] .qb-track-row{
  display:flex;align-items:center;gap:6px;padding:5px 10px;min-height:32px;
}
[data-t3-queue-bar] .qb-track-row + .qb-track-row{
  border-top:1px dashed color-mix(in srgb,var(--border) 78%,transparent);min-height:30px;padding-block:4px;
}
[data-t3-queue-bar] .qb-host-badge{
  display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;
  padding:2px 6px;border-radius:5px;background:var(--muted);color:var(--foreground);
  flex:none;min-width:68px;white-space:nowrap;
}
[data-t3-queue-bar] .qb-host-badge.off{color:var(--muted-foreground);opacity:.78}
[data-t3-queue-bar] .qb-stream{
  display:flex;align-items:center;gap:5px;flex:1 1 auto;min-width:0;
  overflow-x:auto;scrollbar-width:none;padding:1px;
}
[data-t3-queue-bar] .qb-stream::-webkit-scrollbar{height:3px}
[data-t3-queue-bar] .qb-stream::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
[data-t3-queue-bar] .qb-zone{font-size:10px;font-weight:650;color:var(--muted-foreground);white-space:nowrap;flex:none}
[data-t3-queue-bar] .qb-sep{width:1px;height:15px;background:var(--border);flex:none;margin:0 1px}
[data-t3-queue-bar] .qb-gate{
  appearance:none;border:1px solid color-mix(in srgb,var(--destructive,#e75959) 55%,var(--border));
  background:color-mix(in srgb,var(--destructive,#e75959) 14%,var(--card,var(--background)));
  color:var(--destructive,#e75959);font:inherit;font-size:10px;font-weight:650;
  height:21px;padding:0 6px;border-radius:999px;cursor:pointer;
  display:inline-flex;align-items:center;gap:3px;white-space:nowrap;flex:none;
}
[data-t3-queue-bar] .qb-pill{
  position:relative;appearance:none;border:1px solid color-mix(in srgb,var(--tint) 42%,var(--border));
  background:color-mix(in srgb,var(--tint) 9%,var(--card,var(--background)));color:var(--foreground);
  font:inherit;font-size:10.5px;line-height:1;height:22px;padding:0 6px;border-radius:999px;
  cursor:pointer;display:inline-flex;align-items:center;gap:3.5px;white-space:nowrap;flex:none;
  overflow:hidden;transition:transform 110ms ease,opacity 130ms ease,box-shadow 130ms ease,border-color 130ms ease;
}
[data-t3-queue-bar] .qb-pill::before{
  content:"";position:absolute;left:0;top:0;bottom:0;width:var(--pct,0%);
  background:color-mix(in srgb,var(--tint) 24%,transparent);pointer-events:none;transition:width 350ms linear;
}
[data-t3-queue-bar] .qb-pill > *{position:relative;z-index:1}
[data-t3-queue-bar] .qb-pill.queued{background:color-mix(in srgb,var(--tint) 5%,var(--card,var(--background)));border-color:color-mix(in srgb,var(--tint) 30%,var(--border))}
[data-t3-queue-bar] .qb-pill.direct{background-image:repeating-linear-gradient(-45deg,transparent 0 4px,color-mix(in srgb,var(--tint) 11%,transparent) 4px 8px)}
[data-t3-queue-bar] .qb-pill.wait-lease{border-style:dashed;border-color:color-mix(in srgb,var(--warning,#d69522) 68%,var(--border))}
[data-t3-queue-bar] .qb-pill.stalled{border-color:var(--warning,#d69522);box-shadow:0 0 0 1.5px color-mix(in srgb,var(--warning,#d69522) 30%,transparent)}
[data-t3-queue-bar] .qb-pill.stale{border-style:dashed;border-color:color-mix(in srgb,var(--warning,#d69522) 72%,var(--border));opacity:.68}
[data-t3-queue-bar] .qb-stale-tag{
  font-size:9.5px;font-weight:650;padding:1px 5px;border-radius:999px;white-space:nowrap;flex-shrink:0;
  color:var(--destructive,#e75959);
  background:color-mix(in srgb,var(--destructive,#e75959) 12%,var(--card,var(--background)));
  border:1px solid color-mix(in srgb,var(--destructive,#e75959) 42%,var(--border));
}
[data-t3-queue-bar] .qb-pill.recent{opacity:.72;border-style:dotted}
[data-t3-queue-bar] .qb-pill:hover,[data-t3-queue-bar] .qb-pill.hovered{
  transform:translateY(-1px);border-color:var(--tint);
  box-shadow:0 0 0 2px color-mix(in srgb,var(--tint) 32%,transparent);z-index:3;opacity:1;
}
[data-t3-queue-bar] .qb-pill.blocker{
  border-color:var(--destructive,#e75959);
  box-shadow:0 0 0 2px color-mix(in srgb,var(--destructive,#e75959) 44%,transparent);z-index:4;opacity:1;
}
[data-t3-queue-bar] .qb-pill.match{
  border-color:var(--tint);box-shadow:0 0 0 2px color-mix(in srgb,var(--tint) 36%,transparent);opacity:1;
}
[data-t3-queue-bar] .qb-pill.dimmed{opacity:.32}
[data-t3-queue-bar] .qb-pill.pinned::after{
  content:"";position:absolute;top:2px;right:3px;width:4px;height:4px;border-radius:50%;
  background:var(--primary,var(--accent));z-index:2;
}
[data-t3-queue-bar] .qb-tdot{width:5px;height:5px;border-radius:50%;flex:none}
[data-t3-queue-bar] .qb-hmini{
  font-family:var(--font-mono,monospace);font-size:9px;font-weight:700;padding:0 2.5px;border-radius:3px;
  background:color-mix(in srgb,var(--foreground) 10%,transparent);color:var(--muted-foreground);
}
[data-t3-queue-bar] .qb-slug{font-weight:560;max-width:74px;overflow:hidden;text-overflow:ellipsis}
[data-t3-queue-bar] .qb-pmeta{font-family:var(--font-mono,monospace);font-size:9.5px;color:var(--muted-foreground)}
[data-t3-queue-bar] .qb-bflag{font-size:9px;font-weight:700;color:var(--destructive,#e75959)}
[data-t3-queue-bar] .qb-cnt{
  font-family:var(--font-mono,monospace);font-size:9.5px;font-weight:700;padding:1px 4px;border-radius:999px;
  background:color-mix(in srgb,var(--tint) 24%,transparent);
}
[data-t3-queue-bar] .qb-peek{
  position:absolute;top:calc(100% + 4px);width:min(440px,calc(100vw - 24px));z-index:60;
  background:var(--popover,var(--card,var(--background)));color:var(--popover-foreground,var(--foreground));
  border:1px solid var(--border);border-radius:var(--radius,8px);padding:10px 12px;
  box-shadow:0 12px 30px #0004;user-select:text;
}
[data-t3-queue-bar] .qb-phead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
[data-t3-queue-bar] .qb-ptitle{font-weight:650;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-t3-queue-bar] .qb-badge{
  font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;white-space:nowrap;
  border:1px solid var(--border);background:var(--muted);
}
[data-t3-queue-bar] .qb-pgrid{
  display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px 10px;
  font-size:10.5px;color:var(--muted-foreground);margin-bottom:7px;
}
[data-t3-queue-bar] .qb-pgrid b{color:var(--foreground);font-weight:560}
[data-t3-queue-bar] .qb-pblock{
  padding:5px 8px;border-radius:6px;margin-bottom:7px;font-size:10.5px;
  background:color-mix(in srgb,var(--warning,#d69522) 12%,var(--card,var(--background)));
  border:1px solid color-mix(in srgb,var(--warning,#d69522) 44%,var(--border));
}
[data-t3-queue-bar] .qb-pblock.danger{
  background:color-mix(in srgb,var(--destructive,#e75959) 12%,var(--card,var(--background)));
  border-color:color-mix(in srgb,var(--destructive,#e75959) 44%,var(--border));
}
[data-t3-queue-bar] .qb-pprog{height:5px;border-radius:999px;background:var(--muted);overflow:hidden;margin-bottom:7px}
[data-t3-queue-bar] .qb-pprog > i{display:block;height:100%;border-radius:999px;transition:width 300ms linear}
[data-t3-queue-bar] .qb-plog{
  font-family:var(--font-mono,monospace);font-size:10px;line-height:1.45;
  background:var(--code-background,var(--muted));color:var(--foreground);
  border:1px solid var(--border);border-radius:6px;padding:6px 8px;margin:0 0 7px;
  white-space:pre-wrap;word-break:break-all;max-height:78px;overflow:hidden;
}
[data-t3-queue-bar] .qb-pfoot{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--muted-foreground)}
[data-t3-queue-bar] .qb-swim{
  border-top:1px solid var(--border);background:color-mix(in srgb,var(--muted) 45%,var(--card,var(--background)));
  padding:8px 12px;
}
[data-t3-queue-bar] .qb-swim-grid{display:grid;grid-template-columns:108px 1fr;gap:4px 8px;align-items:center}
[data-t3-queue-bar] .qb-lane-track{
  display:flex;align-items:center;gap:5px;min-height:26px;padding:2px 6px;border-radius:6px;
  background:var(--card,var(--background));border:1px solid var(--border);overflow-x:auto;scrollbar-width:none;
}
[data-t3-queue-bar] .qb-drawer{
  border-top:1px solid var(--border);background:var(--code-background,var(--muted));
  padding:8px 12px;user-select:text;
}
[data-t3-queue-bar] .qb-drawer pre{
  margin:5px 0 0;font-family:var(--font-mono,monospace);font-size:10.5px;line-height:1.48;
  max-height:150px;overflow-y:auto;white-space:pre-wrap;word-break:break-all;
}
[data-t3-queue-bar] .qb-toasts{
  position:fixed;right:14px;bottom:14px;z-index:70;display:flex;flex-direction:column;gap:6px;pointer-events:none;
}
[data-t3-queue-bar] .qb-toast{
  pointer-events:auto;display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;
  background:var(--popover,var(--card,var(--background)));border:1px solid var(--border);
  box-shadow:0 8px 24px #0004;font-size:11px;max-width:320px;
}
[data-thread-item][data-t3-queue-spot="true"]{
  outline:1.5px solid var(--t3-spot-color,var(--info,#5098f6)) !important;
  outline-offset:-1px;
  background:color-mix(in srgb,var(--t3-spot-color,var(--info,#5098f6)) 14%,transparent) !important;
  border-radius:6px;
  box-shadow:inset 3px 0 0 var(--t3-spot-color,var(--info,#5098f6));
}
`;

function fmtSec(s) {
  if (s == null || !Number.isFinite(s)) return '—';
  s = Math.max(0, Math.floor(s));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60), r = s % 60;
  return m + 'm' + (r < 10 ? '0' : '') + r + 's';
}

function fmtAgo(ms) {
  if (!Number.isFinite(ms)) return '未知';
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + ' 秒前';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' 分钟前';
  return Math.floor(m / 60) + ' 小时前';
}

export function createQueueBar({ React, queueStore, locate }) {
  const { createElement: h, useState, useRef, useEffect, useMemo, useSyncExternalStore } = React;

  function glyph(name, color) {
    const paths = ICONS[name] || ICONS.compile;
    return h('svg', {
      width: 11, height: 11, viewBox: '0 0 16 16', fill: 'none',
      stroke: color || 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true, style: { flexShrink: 0 }
    }, paths.map((d, i) => h('path', { key: i, d })));
  }

  return React.memo(function QueueBar({ navigate, threadItemKey }) {
    const snap = useSyncExternalStore(queueStore.subscribe, queueStore.get);
    const [hostScope, setHostScope] = useState('all');
    const [dualTracks, setDualTracks] = useState(false);
    const [groupByThread, setGroupByThread] = useState(true);
    const [collapsed, setCollapsed] = useState(false);
    const [swimOpen, setSwimOpen] = useState(false);
    const [hovered, setHovered] = useState(null); // { kind:'job'|'cluster'|'gate', id, jobs?, hostId?, x }
    const [reverseItemKey, setReverseItemKey] = useState(null);
    const [drawerKey, setDrawerKey] = useState(null);

    const barRef = useRef(null);
    const hideTimer = useRef(null);
    const peekSticky = useRef(false);
    const spottedEl = useRef(null);

    // Effective scope fallback if selected host disappeared.
    const activeScope = hostScope !== 'all' && !snap.hosts.some(x => x.environmentId === hostScope) ? 'all' : hostScope;
    const multiHost = snap.hosts.length > 1;

    // Resolve which sidebar item key should be spotlighted + smoothly scrolled into view.
    const spotlightInfo = useMemo(() => {
      if (!hovered) return null;
      if (hovered.kind === 'job') {
        const it = snap.items.find(j => j.key === hovered.id);
        return it?.attr?.itemKey ? { key: it.attr.itemKey, color: it.attr.color } : null;
      }
      if (hovered.kind === 'cluster') {
        const first = hovered.jobs?.[0];
        return first?.attr?.itemKey ? { key: first.attr.itemKey, color: first.attr.color } : null;
      }
      if (hovered.kind === 'gate') {
        const cause = snap.items.find(j => j.environmentId === hovered.hostId && (j.is_drain_cause || j.protected || j.strict_timing));
        return cause?.attr?.itemKey ? { key: cause.attr.itemKey, color: cause.attr.color } : null;
      }
      return null;
    }, [hovered, snap.items]);

    // Sidebar spotlight + smooth auto-scroll to conversation row!
    useEffect(() => {
      if (spottedEl.current) {
        spottedEl.current.removeAttribute('data-t3-queue-spot');
        spottedEl.current.style.removeProperty('--t3-spot-color');
        spottedEl.current = null;
      }
      if (!spotlightInfo?.key || typeof document === 'undefined') return;
      const selector = `[data-thread-item="${CSS.escape ? CSS.escape(spotlightInfo.key) : spotlightInfo.key.replace(/"/g, '\\"')}"]`;
      const el = document.querySelector(selector);
      if (!el) return;
      el.setAttribute('data-t3-queue-spot', 'true');
      el.style.setProperty('--t3-spot-color', spotlightInfo.color || 'var(--info,#5098f6)');
      spottedEl.current = el;
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      return () => {
        if (spottedEl.current === el) {
          el.removeAttribute('data-t3-queue-spot');
          el.style.removeProperty('--t3-spot-color');
          spottedEl.current = null;
        }
      };
    }, [spotlightInfo?.key, spotlightInfo?.color]);

    // Reverse hover: hovering any sidebar thread row highlights its queue capsules.
    useEffect(() => {
      if (!snap.visible || typeof document === 'undefined') return;
      const onOver = e => {
        const row = e.target?.closest?.('[data-thread-item]');
        if (row) {
          const k = row.getAttribute('data-thread-item');
          setReverseItemKey(prev => (prev === k ? prev : k));
        }
      };
      const onOut = e => {
        if (e.target?.closest?.('[data-thread-item]') && !e.relatedTarget?.closest?.('[data-thread-item]')) {
          setReverseItemKey(null);
        }
      };
      document.addEventListener('mouseover', onOver, true);
      document.addEventListener('mouseout', onOut, true);
      return () => {
        document.removeEventListener('mouseover', onOver, true);
        document.removeEventListener('mouseout', onOut, true);
      };
    }, [snap.visible]);

    useEffect(() => () => clearTimeout(hideTimer.current), []);

    if (!snap.visible) return null;

    const cancelHide = () => clearTimeout(hideTimer.current);
    const scheduleHide = () => {
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => {
        if (!peekSticky.current) setHovered(null);
      }, 170);
    };

    const anchorX = el => {
      const bar = barRef.current;
      if (!bar || !el) return 12;
      return Math.max(10, el.getBoundingClientRect().left - bar.getBoundingClientRect().left);
    };

    const blockers = new Set();
    if (hovered?.kind === 'job') {
      const it = snap.items.find(j => j.key === hovered.id);
      for (const bk of it?.blockerKeys ?? []) blockers.add(bk);
    } else if (hovered?.kind === 'gate') {
      for (const it of snap.items) {
        if (it.environmentId === hovered.hostId && (it.is_drain_cause || it.state === 'running' || it.protected)) {
          blockers.add(it.key);
        }
      }
    }

    const jumpTo = (item, openDrawerOnly = false) => {
      if (openDrawerOnly || !item?.attr?.threadId) {
        setDrawerKey(item.key);
        setHovered(null);
        peekSticky.current = false;
        return;
      }
      setHovered(null);
      peekSticky.current = false;
      navigate?.(item.environmentId, item.attr.rootThreadId || item.attr.threadId);
      if (item.attr.commandItemId && locate) {
        setTimeout(() => locate({ environmentId: item.environmentId, threadId: item.attr.rootThreadId || item.attr.threadId }, item.attr.commandItemId), 120);
      }
    };

    const onWheelX = e => {
      const el = e.currentTarget;
      if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    const renderPill = (item, showHost) => {
      const lane = LANES[item.lane] || LANES['direct-lease'];
      const isHovered = hovered?.kind === 'job' && hovered.id === item.key;
      const isBlocker = blockers.has(item.key);
      const isMatch = reverseItemKey && (item.attr.itemKey === reverseItemKey || item.attr.targetItemKey === reverseItemKey);
      const isDimmed = (reverseItemKey && !isMatch) || (blockers.size > 0 && !isBlocker && !isHovered && hovered?.kind !== 'gate');
      const isRecent = ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(item.state);
      const isStaleActive = !!(item.hostSnapshotStale && !isRecent);

      const cls = ['qb-pill'];
      if (item.state === 'queued') cls.push('queued');
      if (item.state === 'waiting_lease') cls.push('wait-lease', 'queued');
      if (item.source === 'lease') cls.push('direct');
      if (item.stalled) cls.push('stalled');
      if (isStaleActive) cls.push('stale');
      if (isRecent) cls.push('recent');
      if (isHovered) cls.push('hovered');
      if (isBlocker) cls.push('blocker');
      if (isMatch) cls.push('match');
      if (isDimmed) cls.push('dimmed');
      if (snap.pinnedKeys.has(item.key)) cls.push('pinned');

      const tint = item.state === 'failed' || item.state === 'timed_out'
        ? 'var(--destructive,#e75959)'
        : (item.stalled || isStaleActive) ? 'var(--warning,#d69522)' : lane.color;
      const pct = item.state === 'running' && item.progress?.pct != null ? item.progress.pct : 0;
      const meta = item.state === 'running'
        ? (isStaleActive ? '停更'
          : item.stalled ? '静' + Math.max(1, Math.floor((item.silent_s || 180) / 60)) + 'm'
          : item.progress?.pct != null ? Math.round(item.progress.pct) + '%' : fmtSec(item.run_s))
        : item.state === 'waiting_lease'
          ? (item.lease_ticket ? '#' + item.lease_ticket : '等租约')
          : item.state === 'queued'
            ? fmtSec(item.wait_s)
            : (item.state === 'succeeded' ? fmtSec(item.run_s) : item.state === 'cancelled' ? '取消' : '失败');

      const iconName = item.state === 'failed' || item.state === 'timed_out' ? 'fail'
        : item.state === 'succeeded' ? 'check' : item.stage;

      return h('button', {
        key: item.key, type: 'button', className: cls.join(' '),
        'data-t3-queue-pill': item.id,
        style: { '--tint': tint, '--pct': pct + '%' },
        'aria-label': item.label,
        onMouseEnter: e => { cancelHide(); setHovered({ kind: 'job', id: item.key, x: anchorX(e.currentTarget) }); },
        onMouseLeave: scheduleHide,
        onClick: e => jumpTo(item, e.altKey)
      },
      h('span', { className: 'qb-tdot', style: { background: item.attr.color } }),
      showHost && h('span', { className: 'qb-hmini' }, item.hostShort),
      glyph(iconName, tint),
      h('span', { className: 'qb-slug' }, item.slug),
      h('span', { className: 'qb-pmeta' }, meta),
      isBlocker && h('span', { className: 'qb-bflag' }, '阻'));
    };

    const renderCluster = (clusterId, list, showHost) => {
      const first = list[0];
      const lane = LANES[first.lane] || LANES['direct-lease'];
      const isHovered = hovered?.kind === 'cluster' && hovered.id === clusterId;
      const isMatch = reverseItemKey && first.attr.itemKey === reverseItemKey;
      const isDimmed = reverseItemKey && !isMatch;
      const cls = ['qb-pill', 'queued'];
      if (first.source === 'lease') cls.push('direct');
      if (isHovered) cls.push('hovered');
      if (isMatch) cls.push('match');
      if (isDimmed) cls.push('dimmed');

      return h('button', {
        key: clusterId, type: 'button', className: cls.join(' '),
        'data-t3-queue-cluster': clusterId,
        style: { '--tint': lane.color, '--pct': '0%' },
        onMouseEnter: e => { cancelHide(); setHovered({ kind: 'cluster', id: clusterId, jobs: list, x: anchorX(e.currentTarget) }); },
        onMouseLeave: scheduleHide,
        onClick: () => jumpTo(first, false)
      },
      h('span', { className: 'qb-tdot', style: { background: first.attr.color } }),
      showHost && h('span', { className: 'qb-hmini' }, first.hostShort),
      glyph(first.stage, lane.color),
      h('span', { className: 'qb-slug' }, first.slug.split('·')[0]),
      h('span', { className: 'qb-cnt' }, '×' + list.length));
    };

    const renderStream = (list, showHost, hostObjForGate) => {
      const running = list.filter(j => j.state === 'running');
      const queued = list.filter(j => j.state === 'queued' || j.state === 'waiting_lease');
      const recent = list.filter(j => ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(j.state));

      const gateHost = hostObjForGate
        ? (hostObjForGate.drainingForBench || hostObjForGate.leaseProtectedWaiting ? hostObjForGate : null)
        : snap.hosts.find(x => x.connected && (x.drainingForBench || x.leaseProtectedWaiting));

      const queuedNodes = [];
      if (groupByThread && queued.length > 1) {
        const groups = new Map();
        for (const j of queued) {
          const solo = j.is_drain_cause || j.state === 'waiting_lease' || !j.attr.rootThreadId;
          const gk = solo ? ('solo:' + j.key) : (`${j.environmentId}:${j.attr.rootThreadId}:${j.source}`);
          if (!groups.has(gk)) groups.set(gk, []);
          groups.get(gk).push(j);
        }
        for (const [gk, arr] of groups) {
          queuedNodes.push(arr.length > 1 ? renderCluster(gk, arr, showHost) : renderPill(arr[0], showHost));
        }
      } else {
        for (const j of queued) queuedNodes.push(renderPill(j, showHost));
      }

      return h('div', { className: 'qb-stream', onWheel: onWheelX },
        h('span', { className: 'qb-zone' }, '进行 ' + running.length),
        running.length ? running.map(j => renderPill(j, showHost)) : h('span', { className: 'qb-zone', style: { fontWeight: 400, opacity: .6 } }, '空闲'),
        gateHost && queued.length > 0
          ? h('button', {
              type: 'button', className: 'qb-gate', 'data-t3-queue-gate': gateHost.environmentId,
              onMouseEnter: e => { cancelHide(); setHovered({ kind: 'gate', hostId: gateHost.environmentId, x: anchorX(e.currentTarget) }); },
              onMouseLeave: scheduleHide
            }, glyph('gate'), gateHost.drainingForBench ? '排空' : '独占等待')
          : h('span', { className: 'qb-sep' }),
        h('span', { className: 'qb-zone' }, '排队 ' + queued.length),
        queuedNodes,
        recent.length > 0 && h('span', { className: 'qb-sep' }),
        recent.map(j => renderPill(j, showHost))
      );
    };

    const scopedItems = activeScope === 'all'
      ? snap.items.filter(j => j.hostConnected)
      : snap.items.filter(j => j.environmentId === activeScope);

    const totalRunning = snap.items.filter(j => j.hostConnected && j.state === 'running').length;
    const totalQueued = snap.items.filter(j => j.hostConnected && (j.state === 'queued' || j.state === 'waiting_lease')).length;
    const anyGate = snap.hosts.some(x => x.connected && (x.drainingForBench || x.leaseProtectedWaiting));
    const anyStale = snap.hosts.some(x => x.connected && x.snapshotStale);

    // Render Hover Peek Card
    let peekNode = null;
    if (hovered) {
      const barW = barRef.current?.clientWidth || 720;
      const cardW = Math.min(440, barW - 20);
      const left = Math.max(10, Math.min((hovered.x || 12) - 50, barW - cardW - 10));

      if (hovered.kind === 'gate') {
        const gh = snap.hosts.find(x => x.environmentId === hovered.hostId);
        const causes = snap.items.filter(j => j.environmentId === hovered.hostId && (j.is_drain_cause || j.protected || j.strict_timing));
        peekNode = h('div', {
          className: 'qb-peek', 'data-t3-queue-peek': 'gate', style: { left },
          onMouseEnter: () => { peekSticky.current = true; cancelHide(); },
          onMouseLeave: () => { peekSticky.current = false; scheduleHide(); }
        },
        h('div', { className: 'qb-phead' },
          h('span', { className: 'qb-ptitle' }, gh?.drainingForBench ? 'Bench 独占排空闸门 (draining_for_bench)' : '底层严格计时/受保护租约排空'),
          h('span', { className: 'qb-badge', style: { color: 'var(--destructive,#e75959)' } }, gh?.shortLabel || '')),
        h('div', { className: 'qb-pblock danger' },
          causes.length
            ? `触发任务：${causes.map(c => `「${c.slug}」`).join('、')} 正在等待当前运行项收尾后独占主机，期间暂停放行新排队。`
            : '当前主机正在排空运行中任务以放行高优先级独占任务。'),
        h('div', { className: 'qb-pfoot' }, h('span', null, '已同步高亮触发项与待收尾任务')));
      } else if (hovered.kind === 'cluster' && hovered.jobs?.length) {
        const first = hovered.jobs[0];
        peekNode = h('div', {
          className: 'qb-peek', 'data-t3-queue-peek': 'cluster', style: { left },
          onMouseEnter: () => { peekSticky.current = true; cancelHide(); },
          onMouseLeave: () => { peekSticky.current = false; scheduleHide(); }
        },
        h('div', { className: 'qb-phead' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
            h('span', { className: 'qb-tdot', style: { background: first.attr.color, width: 7, height: 7 } }),
            h('span', { className: 'qb-ptitle' }, `${first.attr.rootTitle}（${hovered.jobs.length} 项排队）`)),
          h('span', { className: 'qb-badge' }, first.hostShortLabel)),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8, maxHeight: 150, overflowY: 'auto' } },
          hovered.jobs.map(j => h('div', {
            key: j.key,
            style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '3px 6px', borderRadius: 5, background: 'var(--muted)', fontSize: 10.5 }
          },
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, h('b', null, j.slug), ' · ', j.label),
          h('span', { style: { fontFamily: 'var(--font-mono,monospace)', fontSize: 10, color: 'var(--muted-foreground)', flex: 'none' } },
            '等 ' + fmtSec(j.wait_s) + (j.lease_ticket ? ' · #' + j.lease_ticket : ''))))),
        h('div', { className: 'qb-pfoot' },
          h('span', null, '单击跳转主对话 · 左侧已柔和滚动定位'),
          first.attr.threadId && h('button', { type: 'button', className: 'qb-btn', onClick: () => jumpTo(first, false) }, '定位对话 →')));
      } else if (hovered.kind === 'job') {
        const it = snap.items.find(j => j.key === hovered.id);
        if (it) {
          const lane = LANES[it.lane] || LANES['direct-lease'];
          const pinned = snap.pinnedKeys.has(it.key);
          peekNode = h('div', {
            className: 'qb-peek', 'data-t3-queue-peek': it.id, style: { left },
            onMouseEnter: () => { peekSticky.current = true; cancelHide(); },
            onMouseLeave: () => { peekSticky.current = false; scheduleHide(); }
          },
          h('div', { className: 'qb-phead' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
              h('span', { className: 'qb-tdot', style: { background: it.attr.color, width: 7, height: 7 } }),
              h('span', { className: 'qb-ptitle', title: it.label }, it.label)),
            h('span', { className: 'qb-badge', style: { color: lane.color } }, lane.label)),
          h('div', { className: 'qb-pgrid' },
            h('div', null, '节点：', h('b', null, it.hostShortLabel), ` (${it.transport})`),
            h('div', null, '来源：', h('b', null, it.source === 'jobq' ? 'jobq 队列' : 'runtime-leases 直连')),
            h('div', null, '归属：', h('b', { title: it.attr.rootTitle }, it.attr.rootTitle.slice(0, 16))),
            h('div', null, '发起：', h('b', null, it.attr.subagentLabel || (it.pid ? `PID ${it.pid}` : '顶层会话'))),
            h('div', null, '状态：', h('b', null,
              it.hostSnapshotStale && !['succeeded', 'failed', 'cancelled', 'timed_out'].includes(it.state)
                ? `${STATE_TEXT[it.state] || it.state}（快照已过期）`
                : it.stalled ? '运行中（疑似静默）' : (STATE_TEXT[it.state] || it.state))),
            h('div', null, '配额：', h('b', null, it.granted_jobs ? it.granted_jobs + ' 核' : '待分配'), it.gpu_mode !== 'none' ? ` · GPU ${it.gpu_mode}` : ''),
            h('div', null, '耗时：', h('b', null, `排 ${fmtSec(it.wait_s)} · 跑 ${fmtSec(it.run_s)}`)),
            h('div', null, '进度/ETA：', h('b', null,
              (it.progress?.current != null && it.progress?.total != null
                ? `${it.progress.current}/${it.progress.total}${it.progress.unit || ''} (${Math.round(it.progress.pct)}%)`
                : it.progress?.pct != null ? Math.round(it.progress.pct) + '%' : '—') +
              ' · 剩 ' + fmtSec(it.eta_s)))),
          it.state === 'running' && it.progress?.pct != null && h('div', { className: 'qb-pprog' },
            h('i', { style: { width: it.progress.pct + '%', background: (it.stalled || it.hostSnapshotStale) ? 'var(--warning,#d69522)' : lane.color } })),
          it.hostSnapshotStale && h('div', { className: 'qb-pblock danger', 'data-t3-queue-peek-stale': it.id },
            h('b', null, '快照停更预警：'),
            `已 ${fmtAgo(it.snapshotAgeMs)} 未刷新，以下状态可能已过期，请勿据此判断进程存活` +
            (it.hostDaemonRunning === false ? '（jobq 守护进程未运行）。' : '。')),
          !it.hostSnapshotStale && it.hostDaemonRunning === false && h('div', { className: 'qb-pblock' },
            h('b', null, '守护未运行：'), 'jobq 守护进程当前未运行，以下仅反映快照写入时刻状态。'),
          !it.hostSnapshotStale && it.stalled && h('div', { className: 'qb-pblock' },
            h('b', null, '静默雷达预警：'), `已连续 ${fmtSec(it.silent_s)} 无新日志输出，可能卡在等待输入或死锁。`),
          !it.stalled && !it.hostSnapshotStale && it.blocker_reason && h('div', { className: 'qb-pblock' + (it.is_drain_cause ? ' danger' : '') },
            h('b', null, '阻塞因果：'), it.blocker_reason),
          it.tail_lines?.length > 0 && h('pre', { className: 'qb-plog' }, it.tail_lines.join('\n')),
          h('div', { className: 'qb-pfoot' },
            h('span', null, it.attr.threadId ? '单击直达对话 · 左侧已滚动高亮' : '非 T3 会话（点击开只读日志）'),
            h('div', { style: { display: 'inline-flex', gap: 4 } },
              h('button', { type: 'button', className: 'qb-btn', 'aria-pressed': pinned, onClick: () => queueStore.togglePin(it.key) }, pinned ? '已盯紧' : '盯紧'),
              h('button', { type: 'button', className: 'qb-btn', onClick: () => jumpTo(it, true) }, '原位日志'),
              it.attr.threadId && h('button', { type: 'button', className: 'qb-btn', onClick: () => jumpTo(it, false) }, '定位对话 →'))));
        }
      }
    }

    const drawerItem = drawerKey ? snap.items.find(j => j.key === drawerKey) : null;

    // Render Collapsed Mini Pill Mode
    if (collapsed) {
      return h('section', { ref: barRef, 'data-t3-queue-bar': 'collapsed', 'aria-label': '全局任务队列' },
        h('style', null, CSS),
        h('div', { className: 'qb-collapsed' },
          h('div', { className: 'qb-center' },
            h('div', { className: 'qb-left' },
              h('button', { type: 'button', className: 'qb-btn', 'aria-pressed': true, onClick: () => setCollapsed(false) },
                `队列 · 进行 ${totalRunning} · 排队 ${totalQueued}${anyGate ? ' · 排空闸门' : ''}${anyStale ? ' · 快照停更' : ''}`),
              h('span', { className: 'qb-vitals' },
                snap.hosts.map((x, i) => h('span', { key: x.environmentId },
                  i > 0 ? ' · ' : '', x.shortLabel, ' ',
                  h('b', null, x.connected ? (x.cpuPool ? `${x.cpuUsed}/${x.cpuPool}核` : '在线') : '离线'))))),
            h('span', { className: 'qb-msep' }),
            h('button', { type: 'button', className: 'qb-btn', onClick: () => setCollapsed(false) }, '展开细条 ▾'))));
    }

    // Build Row 1 vitals summary
    const vitalNodes = [];
    const vitalHosts = activeScope === 'all' ? snap.hosts : snap.hosts.filter(x => x.environmentId === activeScope);
    vitalHosts.forEach((x, idx) => {
      if (idx > 0) vitalNodes.push(h('span', { key: 'sep-' + idx, style: { opacity: .4 } }, '·'));
      if (!x.connected) {
        vitalNodes.push(h('span', { key: x.environmentId }, x.shortLabel, ' ', h('b', null, '离线')));
      } else {
        vitalNodes.push(h('span', { key: x.environmentId },
          vitalHosts.length > 1 ? x.shortLabel + ' ' : 'CPU ',
          h('b', null, x.cpuPool ? `${x.cpuUsed}/${x.cpuPool}` : (x.cpuPct != null ? x.cpuPct + '%' : '—')),
          x.gpuState && x.gpuState !== 'idle' ? ` GPU${x.gpuState === 'exclusive' ? '独占' : '试玩'}` : '',
          vitalHosts.length === 1 && x.ramAvailGb ? ` · RAM ${x.ramAvailGb}` : ''));
        if (x.snapshotStale) {
          vitalNodes.push(h('span', {
            key: 'stale-' + x.environmentId, className: 'qb-stale-tag',
            'data-t3-queue-stale': x.environmentId,
            title: '快照超过 25s 未刷新，请检查 jobq 守护进程是否运行或为旧版本'
          }, `${vitalHosts.length > 1 ? x.shortLabel + ' ' : ''}快照停更 ${fmtAgo(x.snapshotAgeMs)}`));
        } else if (x.daemonRunning === false) {
          vitalNodes.push(h('span', {
            key: 'doff-' + x.environmentId, className: 'qb-stale-tag',
            'data-t3-queue-daemon-off': x.environmentId
          }, `${vitalHosts.length > 1 ? x.shortLabel + ' ' : ''}守护未跑`));
        }
      }
    });

    // Build Row 2 (or 2 stacked machine tracks in Dual-Track mode)
    let trackRows;
    if (dualTracks && multiHost && activeScope === 'all') {
      trackRows = snap.hosts.map(host => {
        const list = snap.items.filter(j => j.environmentId === host.environmentId);
        return h('div', { key: host.environmentId, className: 'qb-track-row' },
          h('span', { className: 'qb-host-badge' + (host.connected ? '' : ' off'), title: `${host.label} (${host.transport})` },
            h('i', { className: 'qb-dot' + (host.connected ? '' : ' off') }),
            host.shortLabel),
          host.connected
            ? renderStream(list, false, host)
            : h('span', { className: 'qb-zone', style: { fontWeight: 400 } },
                `${host.label} (${host.transport}) 离线休眠${host.staleMs != null ? ' · 上次同步 ' + fmtAgo(host.staleMs) : ''}`));
      });
    } else {
      const selectedHost = activeScope === 'all' ? null : snap.hosts.find(x => x.environmentId === activeScope);
      trackRows = [h('div', { key: 'single', className: 'qb-track-row' },
        selectedHost && !selectedHost.connected
          ? h('span', { className: 'qb-zone', style: { fontWeight: 400 } },
              `${selectedHost.label} (${selectedHost.transport}) 当前离线休眠 · 重连后自动恢复只读同步`)
          : renderStream(scopedItems, activeScope === 'all' && multiHost, selectedHost))];
    }

    return h('section', { ref: barRef, 'data-t3-queue-bar': 'expanded', 'aria-label': '全局任务队列' },
      h('style', null, CSS),
      // Row 1: Host tabs + vitals + controls centered cleanly clear of T3 left/right window controls
      h('div', { className: 'qb-meta' },
        h('div', { className: 'qb-center' },
          h('div', { className: 'qb-left' },
            h('div', { className: 'qb-tabs', role: 'tablist', 'aria-label': '机器视角' },
              multiHost && h('button', {
                type: 'button', role: 'tab', className: 'qb-tab', 'aria-selected': activeScope === 'all',
                onClick: () => setHostScope('all')
              }, `全部 ${snap.hosts.length} 机`),
              snap.hosts.map(x => h('button', {
                key: x.environmentId, type: 'button', role: 'tab', className: 'qb-tab',
                'aria-selected': activeScope === x.environmentId || (!multiHost && activeScope === 'all'),
                title: `${x.label} · ${x.transport}`,
                onClick: () => { setHostScope(x.environmentId); setDualTracks(false); }
              }, h('i', { className: 'qb-dot' + (x.connected ? '' : ' off') }), x.shortLabel))),
            h('span', { className: 'qb-vitals' }, vitalNodes)),
          h('span', { className: 'qb-msep' }),
          h('div', { className: 'qb-right' },
            multiHost && h('button', {
              type: 'button', className: 'qb-btn', 'aria-pressed': dualTracks && activeScope === 'all',
              onClick: () => { setDualTracks(v => !v); setHostScope('all'); }
            }, '双机双轨'),
            h('button', {
              type: 'button', className: 'qb-btn', 'aria-pressed': groupByThread,
              onClick: () => setGroupByThread(v => !v)
            }, '按对话聚合'),
            h('button', {
              type: 'button', className: 'qb-btn', 'aria-pressed': swimOpen,
              onClick: () => setSwimOpen(v => !v)
            }, '泳道 ' + (swimOpen ? '▴' : '▾')),
            h('button', { type: 'button', className: 'qb-btn', onClick: () => setCollapsed(true) }, '收起')))),
      // Row 2: Full-width capsule track(s)
      trackRows,
      // Hover Peek Popover
      peekNode,
      // Expandable Five-Lane + Direct-Lease Swimlane Panel
      swimOpen && h('div', { className: 'qb-swim', 'data-t3-queue-swim': 'open' },
        h('div', { className: 'qb-swim-grid' },
          Object.entries(LANES).flatMap(([laneKey, spec]) => {
            const laneJobs = scopedItems.filter(j => j.lane === laneKey && ['running', 'waiting_lease', 'queued'].includes(j.state));
            const runCount = laneJobs.filter(j => j.state === 'running').length;
            const capText = laneKey === 'direct-lease' ? `${laneJobs.length} 项` : `${runCount}/${spec.cap}`;
            return [
              h('div', { key: 'l-' + laneKey, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10.5, fontWeight: 600 } },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
                  h('span', { style: { width: 8, height: 8, borderRadius: 2, background: spec.color, display: 'inline-block' } }),
                  spec.label),
                h('span', { style: { fontFamily: 'var(--font-mono,monospace)', fontSize: 9.5, color: 'var(--muted-foreground)' } }, capText)),
              h('div', { key: 't-' + laneKey, className: 'qb-lane-track', onWheel: onWheelX },
                laneJobs.length
                  ? laneJobs.map(j => renderPill(j, activeScope === 'all' && multiHost))
                  : h('span', { style: { fontSize: 10, color: 'var(--muted-foreground)', opacity: .65 } }, '空闲'))
            ];
          }))),
      // In-place Read-Only Log Inspector Drawer
      drawerItem && h('div', { className: 'qb-drawer', 'data-t3-queue-drawer': drawerItem.id },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('span', { style: { fontWeight: 650, fontSize: 11 } },
            `只读实时日志 · ${drawerItem.label} (${drawerItem.hostShortLabel} · ${drawerItem.transport})`),
          h('div', { style: { display: 'inline-flex', gap: 6 } },
            drawerItem.attr.threadId && h('button', { type: 'button', className: 'qb-btn', onClick: () => jumpTo(drawerItem, false) }, '定位对话 →'),
            h('button', { type: 'button', className: 'qb-btn', onClick: () => setDrawerKey(null) }, '关闭 ✕'))),
        h('pre', null,
          [
            ...(drawerItem.command_preview ? ['$ ' + drawerItem.command_preview] : []),
            ...(drawerItem.blocker_reason ? ['[阻塞] ' + drawerItem.blocker_reason] : []),
            ...(drawerItem.tail_lines || []),
            drawerItem.log_path ? `[log] ${drawerItem.log_path}` : ''
          ].filter(Boolean).join('\n'))),
      // Pinned Watch Transition Toasts
      snap.notifications.length > 0 && h('div', { className: 'qb-toasts', role: 'status' },
        snap.notifications.map(n => h('div', { key: n.id, className: 'qb-toast' },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { fontWeight: 650 } }, n.title),
            h('div', { style: { fontSize: 10, color: 'var(--muted-foreground)' } }, n.body)),
          n.threadId && h('button', {
            type: 'button', className: 'qb-btn',
            onClick: () => { navigate?.(n.environmentId, n.threadId); queueStore.dismissNotification(n.id); }
          }, '查看'),
          h('button', { type: 'button', className: 'qb-btn', onClick: () => queueStore.dismissNotification(n.id) }, '✕')))));
  });
}
