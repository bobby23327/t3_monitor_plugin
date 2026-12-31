// Read-only Global Queue Ribbon mounted across the top of T3 Code.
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
  gate:      ['M2 5h12v4.5H2z', 'M5 5l-1.5 4.5M8.5 5L7 9.5M12 5l-1.5 4.5', 'M4 9.5V13M12 9.5V13'],
  tracks:    ['M2.5 5h11M2.5 11h11', 'M5 3.5v3m6 3v3'],
  group:     ['M3 4h10v8H3z', 'M6 7h4M6 9h4'],
  lanes:     ['M3 4h10M3 8h10M3 12h10'],
  left:      ['M10 3.5L5.5 8l4.5 4.5'],
  right:     ['M6 3.5L10.5 8 6 12.5']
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

const QUEUE_CSS = `
[data-t3-queue-shell]:has(> [data-t3-queue-bar]) > [data-slot="sidebar-wrapper"]{
  position:relative !important;min-height:0 !important;height:auto !important;flex:1 1 0% !important;overflow:hidden !important;
}
[data-t3-queue-shell]:has(> [data-t3-queue-bar]) > [data-slot="sidebar-wrapper"] > [data-slot="sidebar"] > [data-slot="sidebar-container"],
[data-t3-queue-shell]:has(> [data-t3-queue-bar]) > [data-slot="sidebar-wrapper"] > [data-slot="sidebar-container"]{
  position:absolute !important;top:0 !important;bottom:0 !important;height:100% !important;
}
[data-t3-queue-shell]:has(> [data-t3-queue-bar]) > [data-slot="sidebar-wrapper"] > :is([data-slot="sidebar-inset"],main,div.h-dvh){
  height:100% !important;max-height:100% !important;min-height:0 !important;
}
[data-t3-queue-bar]{
  --qb-card:var(--card,var(--background,Canvas));
  --qb-track-bg:color-mix(in srgb,var(--qb-card) 94%,var(--foreground,CanvasText));
  position:relative;flex:none;width:100%;box-sizing:border-box;
  background:var(--qb-track-bg);
  border-bottom:1px solid var(--border);color:var(--foreground,CanvasText);
  font-size:11px;line-height:1.35;font-variant-numeric:tabular-nums;
  user-select:none;-webkit-app-region:no-drag;
}
[data-t3-queue-bar] *,[data-t3-queue-bar] *::before,[data-t3-queue-bar] *::after{box-sizing:border-box}
[data-t3-queue-bar] .qb-toolbar{container:qb-toolbar / inline-size}
[data-t3-queue-bar] .qb-meta,[data-t3-queue-bar] .qb-collapsed{
  display:flex;align-items:center;justify-content:center;
  padding:0 calc(var(--workspace-controls-right,12px) + clamp(7rem,11.25vw,8.75rem)) 0 max(4.75rem,calc(var(--workspace-controls-left,12px) + var(--workspace-titlebar-control-size,2rem) + 1.25rem));
  min-height:var(--workspace-topbar-height,40px);
  -webkit-app-region:drag;
}
[data-t3-queue-bar] .qb-meta{
  border-bottom:1px solid color-mix(in srgb,var(--border) 72%,transparent);
}
[data-t3-queue-bar] .qb-center{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  max-width:100%;min-width:0;
  -webkit-app-region:no-drag;
}
[data-t3-queue-bar] .qb-center *,[data-t3-queue-bar] button{-webkit-app-region:no-drag}
[data-t3-queue-bar] .qb-left,[data-t3-queue-bar] .qb-right{display:flex;align-items:center;gap:6px;min-width:0}
[data-t3-queue-bar] .qb-right,[data-t3-queue-bar] .qb-warnings{flex:none}
[data-t3-queue-bar] .qb-warnings{display:flex;align-items:center;gap:4px}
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
[data-t3-queue-bar] .qb-host-select{
  display:none;min-width:0;max-width:112px;height:24px;padding:0 3px;border:1px solid var(--border);border-radius:5px;
  color:inherit;background:var(--qb-card);font:inherit;cursor:pointer;
}
[data-t3-queue-bar] .qb-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--success,#26ad83)}
[data-t3-queue-bar] .qb-dot.off{background:var(--muted-foreground);opacity:.45}
[data-t3-queue-bar] .qb-vitals{
  min-width:0;font-family:var(--font-mono,monospace);
  font-size:10.5px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
[data-t3-queue-bar] .qb-vitals b{color:inherit;font-weight:600}
[data-t3-queue-bar] .qb-vital-compact{display:none;color:inherit}
[data-t3-queue-bar] .qb-btn{
  appearance:none;border:1px solid transparent;background:transparent;color:var(--muted-foreground);
  font:inherit;font-size:10.5px;padding:2px 6px;border-radius:5px;cursor:pointer;
  display:inline-flex;align-items:center;gap:3px;white-space:nowrap;flex-shrink:0;
}
[data-t3-queue-bar] .qb-secondary svg{display:none}
[data-t3-queue-bar] .qb-btn:hover{background:var(--secondary,color-mix(in srgb,var(--foreground) 8%,transparent));color:var(--foreground)}
[data-t3-queue-bar] .qb-btn[aria-pressed=true]{
  background:color-mix(in srgb,var(--primary,var(--accent)) 16%,transparent);
  border-color:color-mix(in srgb,var(--primary,var(--accent)) 45%,var(--border));
  color:var(--foreground);font-weight:600;
}
[data-t3-queue-bar] :is(button,select,input,[tabindex]):focus-visible{
  outline:2px solid currentColor;outline-offset:-2px;
}
[data-t3-queue-bar] .qb-toolbar[data-many] :is(.qb-tabs,.qb-vital-full,.qb-stale-age,.qb-secondary span){display:none}
[data-t3-queue-bar] .qb-toolbar[data-many] :is(.qb-host-select,.qb-vital-compact,.qb-secondary svg){display:inline-block}
@container qb-toolbar (width < 1120px){
  [data-t3-queue-bar] :is(.qb-tabs,.qb-vital-full,.qb-stale-age,.qb-secondary span){display:none}
  [data-t3-queue-bar] :is(.qb-host-select,.qb-vital-compact,.qb-secondary svg){display:inline-block}
  [data-t3-queue-bar] .qb-center,[data-t3-queue-bar] .qb-right{gap:4px}
}
[data-t3-queue-bar] .qb-content{
  max-height:calc(32px + min(42vh,260px));overflow-y:auto;overscroll-behavior-y:contain;
  scrollbar-width:thin;
}
[data-t3-queue-bar] .qb-tracks[data-many]{max-height:min(100px,22vh);overflow-y:auto;scrollbar-width:thin}
[data-t3-queue-bar] .qb-track-row{
  display:flex;align-items:center;gap:6px;padding:4px 10px;min-height:32px;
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
[data-t3-queue-bar] .qb-track-status{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-t3-queue-bar] .qb-stream-wrap{position:relative;flex:1 1 auto;min-width:0}
[data-t3-queue-bar] .qb-stream{
  overflow-x:auto;scrollbar-width:none;padding:1px;
}
[data-t3-queue-bar] .qb-stream-inner{
  display:flex;align-items:center;gap:5px;width:max-content;min-width:100%;min-height:22px;
}
[data-t3-queue-bar] :is(.qb-stream,.qb-lane-track)::-webkit-scrollbar{display:none}
[data-t3-queue-bar] .qb-stream-wrap::before,[data-t3-queue-bar] .qb-stream-wrap::after{
  display:none;content:"";position:absolute;inset-block:0;width:30px;z-index:5;pointer-events:none;
}
[data-t3-queue-bar] .qb-stream-wrap::before{left:0;background:linear-gradient(to right,var(--qb-track-bg),transparent)}
[data-t3-queue-bar] .qb-stream-wrap::after{right:0;background:linear-gradient(to left,var(--qb-track-bg),transparent)}
[data-t3-queue-bar] .qb-stream-wrap[data-scroll-left]::before,[data-t3-queue-bar] .qb-stream-wrap[data-scroll-right]::after{display:block}
[data-t3-queue-bar] .qb-scroll{
  display:none;position:absolute;top:50%;transform:translateY(-50%);z-index:6;
  align-items:center;justify-content:center;width:18px;height:20px;padding:0;
  background:var(--qb-card);color:inherit;border:1px solid var(--border);border-radius:5px;cursor:pointer;
}
[data-t3-queue-bar] .qb-scroll-left{left:0}
[data-t3-queue-bar] .qb-scroll-right{right:0}
[data-t3-queue-bar] [data-scroll-left] > .qb-scroll-left,[data-t3-queue-bar] [data-scroll-right] > .qb-scroll-right,
[data-t3-queue-bar] .qb-scroll:focus{display:inline-flex}
[data-t3-queue-bar] .qb-zone{font-size:10px;font-weight:650;color:var(--muted-foreground);white-space:nowrap;flex:none}
[data-t3-queue-bar] .qb-truncated{padding:2px 6px;border:1px dashed var(--border);border-radius:999px;color:inherit}
[data-t3-queue-bar] .qb-sep{width:1px;height:15px;background:var(--border);flex:none;margin:0 1px}
[data-t3-queue-bar] .qb-gate{
  --qb-gate-bg:color-mix(in srgb,var(--destructive,#e75959) 14%,var(--qb-card));
  appearance:none;border:1px solid color-mix(in srgb,var(--destructive,#e75959) 55%,var(--border));
  background:var(--qb-gate-bg);color:inherit;color:contrast-color(var(--qb-gate-bg));font:inherit;font-size:10px;font-weight:650;
  height:21px;padding:0 6px;border-radius:999px;cursor:pointer;
  display:inline-flex;align-items:center;gap:3px;white-space:nowrap;flex:none;
}
[data-t3-queue-bar] .qb-pill{
  --qb-pill-bg:color-mix(in srgb,var(--tint) 9%,var(--qb-card));
  position:relative;appearance:none;border:1px solid color-mix(in srgb,var(--tint) 42%,var(--border));
  background:var(--qb-pill-bg);color:inherit;color:contrast-color(var(--qb-pill-bg));
  font:inherit;font-size:10.5px;line-height:1;height:22px;padding:0 6px;border-radius:999px;
  cursor:pointer;display:inline-flex;align-items:center;gap:3.5px;white-space:nowrap;flex:none;
  overflow:hidden;transition:transform 110ms ease;
}
[data-t3-queue-bar] .qb-pill::before{
  content:"";position:absolute;left:0;top:0;bottom:0;width:100%;
  background:color-mix(in srgb,var(--tint) 18%,transparent);pointer-events:none;
  transform-origin:left;transform:scaleX(var(--pct-scale,0));transition:transform 350ms linear;
}
[data-t3-queue-bar] .qb-pill.has-progress::before,[data-t3-queue-bar] .qb-pprog > i{will-change:transform}
[data-t3-queue-bar] .qb-pill > *{position:relative;z-index:1}
[data-t3-queue-bar] .qb-pill.queued{--qb-pill-bg:color-mix(in srgb,var(--tint) 5%,var(--qb-card));border-color:color-mix(in srgb,var(--tint) 30%,var(--border))}
[data-t3-queue-bar] .qb-pill.direct{background-image:repeating-linear-gradient(-45deg,transparent 0 4px,color-mix(in srgb,var(--tint) 11%,transparent) 4px 8px)}
[data-t3-queue-bar] .qb-pill.wait-lease{border-style:dashed;border-color:color-mix(in srgb,var(--warning,#d69522) 68%,var(--border))}
[data-t3-queue-bar] .qb-pill.stalled{border-color:var(--warning,#d69522);box-shadow:0 0 0 1.5px color-mix(in srgb,var(--warning,#d69522) 30%,transparent)}
[data-t3-queue-bar] .qb-pill.stale{border-style:dashed;border-color:color-mix(in srgb,var(--warning,#d69522) 72%,var(--border))}
[data-t3-queue-bar] .qb-stale-tag{
  --qb-warning-bg:color-mix(in srgb,var(--destructive,#e75959) 12%,var(--qb-card));
  font-size:9.5px;font-weight:650;padding:1px 5px;border-radius:999px;white-space:nowrap;flex-shrink:0;
  color:inherit;color:contrast-color(var(--qb-warning-bg));background:var(--qb-warning-bg);
  border:1px solid color-mix(in srgb,var(--destructive,#e75959) 42%,var(--border));
}
[data-t3-queue-bar] .qb-pill.recent{border-style:dotted}
[data-t3-queue-bar] .qb-pill:hover,[data-t3-queue-bar] .qb-pill.hovered{
  transform:translateY(-1px);border-color:var(--tint);
  box-shadow:0 0 0 2px color-mix(in srgb,var(--tint) 32%,transparent);z-index:3;
}
[data-t3-queue-bar] .qb-pill.blocker{
  border-color:var(--destructive,#e75959);
  box-shadow:0 0 0 2px color-mix(in srgb,var(--destructive,#e75959) 44%,transparent);z-index:4;
}
[data-t3-queue-bar] .qb-pill.blocked{border-style:dashed;border-color:var(--warning,#d69522);z-index:3}
[data-t3-queue-bar] .qb-pill.match{
  border-color:var(--tint);box-shadow:0 0 0 2px color-mix(in srgb,var(--tint) 36%,transparent);
}
[data-t3-queue-bar] .qb-pill.dimmed{--qb-pill-bg:color-mix(in srgb,var(--tint) 3%,var(--qb-card));border-color:var(--border);box-shadow:none}
[data-t3-queue-bar] .qb-pill:focus-visible{outline:none;box-shadow:inset 0 0 0 2px currentColor}
[data-t3-queue-bar] .qb-pill.pinned::after{
  content:"";position:absolute;top:2px;right:3px;width:4px;height:4px;border-radius:50%;
  background:var(--primary,var(--accent));z-index:2;
}
[data-t3-queue-bar] .qb-tdot{width:5px;height:5px;border-radius:50%;flex:none}
[data-t3-queue-bar] .qb-hmini{
  font-family:var(--font-mono,monospace);font-size:9px;font-weight:700;padding:0 2.5px;border-radius:3px;
  background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;
}
[data-t3-queue-bar] .qb-slug{font-weight:560;max-width:74px;overflow:hidden;text-overflow:ellipsis}
[data-t3-queue-bar] .qb-pmeta{font-family:var(--font-mono,monospace);font-size:9.5px;color:inherit}
[data-t3-queue-bar] .qb-bflag{font-size:9px;font-weight:700;color:inherit}
[data-t3-queue-bar] .qb-cnt{
  font-family:var(--font-mono,monospace);font-size:9.5px;font-weight:700;padding:1px 4px;border-radius:999px;
  background:color-mix(in srgb,var(--tint) 24%,transparent);
}
[data-t3-queue-bar] .qb-peek{
  position:fixed;width:min(440px,calc(100vw - 24px));z-index:60;
  max-height:min(65vh,420px,var(--qb-peek-space,65vh));overflow-y:auto;overscroll-behavior:contain;
  background:var(--popover,var(--card,var(--background)));color:var(--popover-foreground,var(--foreground));
  border:1px solid var(--border);border-radius:var(--radius,8px);padding:10px 12px;
  box-shadow:0 12px 30px #0004;user-select:text;
}
[data-t3-queue-bar] .qb-peek:not([data-positioned]){visibility:hidden}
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
[data-t3-queue-bar] .qb-pprog > i{
  display:block;width:100%;height:100%;border-radius:999px;
  transform-origin:left;transform:scaleX(var(--pct-scale,0));transition:transform 300ms linear;
}
[data-t3-queue-bar] .qb-plog{
  font-family:var(--font-mono,monospace);font-size:10px;line-height:1.45;
  background:var(--code-background,var(--muted));color:var(--foreground);
  border:1px solid var(--border);border-radius:6px;padding:6px 8px;margin:0 0 7px;
  white-space:pre-wrap;word-break:break-all;max-height:78px;overflow:hidden;
}
[data-t3-queue-bar] .qb-pfoot{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:10.5px;color:var(--muted-foreground)}
[data-t3-queue-bar] .qb-actions{display:flex;align-items:center;gap:4px;flex:none}
[data-t3-queue-bar] .qb-swim{
  border-top:1px solid var(--border);background:color-mix(in srgb,var(--muted) 45%,var(--card,var(--background)));
  padding:8px 12px;
}
[data-t3-queue-bar] .qb-swim-grid{display:grid;grid-template-columns:108px minmax(0,1fr);gap:4px 8px;align-items:center}
[data-t3-queue-bar] .qb-swim-grid .qb-stream-wrap{--qb-track-bg:var(--qb-card)}
[data-t3-queue-bar] .qb-lane-track{
  min-height:26px;padding:2px 6px;border-radius:6px;
  background:var(--card,var(--background));border:1px solid var(--border);overflow-x:auto;scrollbar-width:none;
}
[data-t3-queue-bar] .qb-drawer{
  border-top:1px solid var(--border);background:var(--code-background,var(--muted));
  padding:8px 12px;user-select:text;
}
[data-t3-queue-bar] .qb-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
[data-t3-queue-bar] .qb-drawer-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650}
[data-t3-queue-bar] .qb-filter{
  width:110px;padding:2px 5px;border:1px solid var(--border);border-radius:5px;
  background:var(--qb-card);color:inherit;font:inherit;
}
[data-t3-queue-bar] .qb-drawer pre{
  margin:5px 0 0;font-family:var(--font-mono,monospace);font-size:10.5px;line-height:1.48;
  max-height:150px;overflow-y:auto;white-space:pre-wrap;word-break:break-all;
}
[data-t3-queue-bar] .qb-toasts{
  position:fixed;right:14px;top:calc(var(--t3-qb-bottom,78px) + 8px);z-index:70;
  display:flex;flex-direction:column;gap:6px;pointer-events:none;
  max-height:max(0px,calc(100dvh - var(--t3-qb-bottom,78px) - 92px));overflow-y:auto;scrollbar-width:thin;
}
[data-t3-queue-bar] .qb-toast{
  pointer-events:auto;display:flex;align-items:center;flex:none;gap:8px;padding:7px 10px;border-radius:8px;
  background:var(--popover,var(--card,var(--background)));border:1px solid var(--border);
  box-shadow:0 8px 24px #0004;font-size:11px;max-width:min(320px,calc(100vw - 28px));
}
@media (prefers-reduced-motion:reduce){
  [data-t3-queue-bar] .qb-pill,[data-t3-queue-bar] .qb-pill::before,[data-t3-queue-bar] .qb-pprog > i{transition:none}
  [data-t3-queue-bar] .qb-pill.has-progress::before,[data-t3-queue-bar] .qb-pprog > i{will-change:auto}
  [data-t3-queue-bar] .qb-pill:is(:hover,.hovered){transform:none}
}
@media (forced-colors:active){
  [data-t3-queue-bar] .qb-pill:focus-visible{outline:2px solid Highlight;outline-offset:-2px}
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

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out']);
const NO_ITEMS = [];
const NO_RELATIONS = { blockers: new Set(), blocked: new Set() };
const isQueued = item => item.state === 'queued' || item.state === 'waiting_lease';
const hasGate = host => host.connected && (host.drainingForBench || host.leaseProtectedWaiting);
const isGateCause = item => item.is_drain_cause || item.protected || item.strict_timing;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pctScale = pct => Math.max(0, Math.min(1, (pct ?? 0) / 100));
const contains = (element, target) => !!target?.nodeType && element?.contains(target);
const anchorId = (track, kind, key) => JSON.stringify([track, kind, key]);

function getSidebar(bar) {
  const wrapper = bar.parentElement?.querySelector(':scope > [data-slot="sidebar-wrapper"]');
  return wrapper?.querySelector(':scope > [data-slot="sidebar-container"], :scope > [data-slot="sidebar"] > [data-slot="sidebar-container"]')
    ?? wrapper?.querySelector(':scope > [data-slot="sidebar"]');
}

function createTrack(id, items, hosts, host, groupByThread) {
  const queued = items.filter(isQueued);
  const groups = new Map();
  for (const item of queued) {
    const group = groupByThread && item.attr.rootThreadId && !item.is_drain_cause && item.state !== 'waiting_lease'
      ? `${item.environmentId}:${item.attr.rootThreadId}:${item.source}`
      : 'solo:' + item.key;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }

  const truncated = hosts.reduce((sum, machine) => sum + (machine.connected ? machine.truncatedQueued ?? 0 : 0), 0);
  return {
    id, host, truncated,
    running: items.filter(item => item.state === 'running'),
    recent: items.filter(item => TERMINAL.has(item.state)),
    queuedCount: queued.length + truncated,
    groups,
    gate: queued.length || truncated ? hosts.find(hasGate) : null
  };
}

function relationsFor(items, current, gate) {
  if (!gate && !current.length) return NO_RELATIONS;
  const blockers = new Set(), blocked = new Set();
  if (gate) {
    for (const item of items.values()) {
      if (item.environmentId === gate.environmentId && (isGateCause(item) || item.state === 'running')) blockers.add(item.key);
    }
  } else {
    const selected = new Set(current.map(item => item.key));
    for (const item of current) {
      for (const key of item.blockerKeys ?? []) {
        if (!selected.has(key) && items.has(key)) blockers.add(key);
      }
    }
    for (const item of items.values()) {
      if (!selected.has(item.key) && item.blockerKeys?.some(key => selected.has(key))) blocked.add(item.key);
    }
  }
  return { blockers, blocked };
}

function pillMeta(item, stale) {
  if (item.state === 'running') {
    if (stale) return '停更';
    if (item.stalled) return '静' + Math.max(1, Math.floor((item.silent_s || 180) / 60)) + 'm';
    return item.progress?.pct != null ? Math.round(item.progress.pct) + '%' : fmtSec(item.run_s);
  }
  if (item.state === 'waiting_lease') return item.lease_ticket ? '#' + item.lease_ticket : '等租约';
  if (item.state === 'queued') return fmtSec(item.wait_s);
  if (item.state === 'succeeded') return fmtSec(item.run_s);
  return item.state === 'cancelled' ? '取消' : '失败';
}

function logText(item) {
  return [
    item.command_preview && '$ ' + item.command_preview,
    item.blocker_reason && '[阻塞] ' + item.blocker_reason,
    ...(item.tail_lines ?? []),
    item.log_path && '[log] ' + item.log_path
  ].filter(Boolean).join('\n');
}

export function createQueueBar({ React, queueStore, locate }) {
  const {
    createElement: h, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore
  } = React;

  function glyph(name, color) {
    const paths = ICONS[name] || ICONS.compile;
    return h('svg', {
      width: 11, height: 11, viewBox: '0 0 16 16', fill: 'none',
      stroke: color || 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true, style: { flexShrink: 0 }
    }, paths.map((d, i) => h('path', { key: i, d })));
  }

  const QueueStyles = memo(() => h('style', null, QUEUE_CSS));

  function triggerProps(kind, itemKey, instance, peekId, expanded) {
    return {
      'data-qb-trigger': kind, 'data-qb-key': itemKey, 'data-qb-anchor': instance,
      'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'ArrowDown',
      'aria-expanded': expanded, 'aria-controls': expanded ? peekId : undefined
    };
  }

  const Capsule = memo(function Capsule({
    kind, id, itemKey, instance, peekId, expanded, label, title, tint, ownerColor, host, icon, meta, count,
    pct, state, direct, stalled, stale, blocker, blocked, match, dimmed, pinned
  }) {
    const cls = ['qb-pill'];
    if (kind === 'cluster' || state === 'queued' || state === 'waiting_lease') cls.push('queued');
    if (state === 'waiting_lease') cls.push('wait-lease');
    if (direct) cls.push('direct');
    if (stalled) cls.push('stalled');
    if (stale) cls.push('stale');
    if (pct != null) cls.push('has-progress');
    if (TERMINAL.has(state)) cls.push('recent');
    if (expanded) cls.push('hovered');
    if (blocker) cls.push('blocker');
    if (blocked) cls.push('blocked');
    if (match) cls.push('match');
    if (dimmed) cls.push('dimmed');
    if (pinned) cls.push('pinned');

    return h('button', {
      type: 'button', className: cls.join(' '),
      [kind === 'cluster' ? 'data-t3-queue-cluster' : 'data-t3-queue-pill']: id,
      style: { '--tint': tint, '--pct-scale': pct ?? 0 },
      'aria-label': label,
      'aria-description': blocker && blocked ? '阻塞源，被阻塞' : blocker ? '阻塞源' : blocked ? '被阻塞' : undefined,
      ...triggerProps(kind, itemKey, instance, peekId, expanded)
    },
    h('span', { className: 'qb-tdot', style: { background: ownerColor } }),
    host && h('span', { className: 'qb-hmini' }, host),
    glyph(icon, tint),
    h('span', { className: 'qb-slug' }, title),
    kind === 'cluster' ? h('span', { className: 'qb-cnt' }, '×' + count) : h('span', { className: 'qb-pmeta' }, meta),
    blocker && h('span', { className: 'qb-bflag', title: '阻塞源' }, '阻'),
    blocked && h('span', { className: 'qb-bflag', title: '被阻塞' }, '等'));
  });

  function renderCapsule(track, items, clusterKey, showHost, view) {
    const first = items[0];
    const kind = clusterKey ? 'cluster' : 'job';
    const key = clusterKey || first.key;
    const instance = anchorId(track, kind, key);
    const expanded = instance === view.activeAnchor;
    const blocker = items.some(item => view.blockers.has(item.key));
    const blocked = items.some(item => view.blocked.has(item.key));
    const match = !!view.reverse && items.some(item => item.attr.itemKey === view.reverse || item.attr.targetItemKey === view.reverse);
    const dimmed = !expanded && !blocker && !blocked && !match && (view.reverse || view.xray);
    const pinned = (expanded && view.peekPinned) || items.some(item => view.watched.has(item.key));
    const lane = LANES[first.lane] || LANES['direct-lease'];

    if (clusterKey) {
      return h(Capsule, {
        key, kind, id: key, itemKey: key, instance, peekId: view.peekId, expanded,
        title: first.slug.split('·')[0], label: first.attr.rootTitle + '，' + items.length + ' 项排队',
        count: items.length, host: showHost ? first.hostShort : null,
        tint: lane.color, ownerColor: first.attr.color, icon: first.stage, direct: first.source === 'lease',
        blocker, blocked, match, dimmed: !!dimmed, pinned
      });
    }

    const stale = !!first.hostSnapshotStale && !TERMINAL.has(first.state);
    const failed = first.state === 'failed' || first.state === 'timed_out';
    return h(Capsule, {
      key, kind, id: first.id, itemKey: key, instance, peekId: view.peekId, expanded,
      label: first.label, title: first.slug, host: showHost ? first.hostShort : null, ownerColor: first.attr.color,
      tint: failed ? 'var(--destructive,#e75959)' : (first.stalled || stale) ? 'var(--warning,#d69522)' : lane.color,
      icon: failed ? 'fail' : first.state === 'succeeded' ? 'check' : first.stage,
      pct: first.state === 'running' && first.progress?.pct != null ? pctScale(first.progress.pct) : null,
      meta: pillMeta(first, stale), state: first.state, direct: first.source === 'lease', stalled: !!first.stalled,
      stale, blocker, blocked, match, dimmed: !!dimmed, pinned
    });
  }

  const ScrollTrack = memo(function ScrollTrack({ lane, label, children }) {
    const wrapperRef = useRef(null), scrollerRef = useRef(null);
    useLayoutEffect(() => {
      const wrapper = wrapperRef.current, scroller = scrollerRef.current;
      let frame = null, max = 0;
      const measure = () => {
        if (frame !== null) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          const left = scroller.scrollLeft;
          max = scroller.scrollWidth - scroller.clientWidth;
          const tabIndex = max > 1 ? 0 : -1;
          if (scroller.tabIndex !== tabIndex) scroller.tabIndex = tabIndex;
          wrapper.toggleAttribute('data-scroll-left', left > 1);
          wrapper.toggleAttribute('data-scroll-right', left < max - 1);
        });
      };
      const wheel = event => {
        if (!max || event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        const left = scroller.scrollLeft;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientWidth : 1;
        const next = Math.max(0, Math.min(max, left + event.deltaY * unit));
        if (left === next) return;
        event.preventDefault();
        scroller.scrollLeft = next;
      };
      const observer = new ResizeObserver(measure);
      observer.observe(scroller);
      observer.observe(scroller.firstElementChild);
      scroller.addEventListener('scroll', measure, { passive: true });
      scroller.addEventListener('wheel', wheel, { passive: false });
      measure();
      return () => {
        if (frame !== null) cancelAnimationFrame(frame);
        observer.disconnect();
        scroller.removeEventListener('scroll', measure);
        scroller.removeEventListener('wheel', wheel);
      };
    }, []);

    const scroll = direction => {
      const scroller = scrollerRef.current;
      scroller.scrollBy({ left: direction * Math.max(90, scroller.clientWidth * .7), behavior: reducedMotion() ? 'instant' : 'smooth' });
    };
    return h('div', { className: 'qb-stream-wrap', ref: wrapperRef },
      h('div', { className: lane ? 'qb-lane-track' : 'qb-stream', ref: scrollerRef, role: 'group', 'aria-label': label, tabIndex: -1 },
        h('div', { className: 'qb-stream-inner' }, children)),
      h('button', {
        className: 'qb-scroll qb-scroll-left', type: 'button', 'aria-label': '向左滚动队列', onClick: () => scroll(-1)
      }, glyph('left')),
      h('button', {
        className: 'qb-scroll qb-scroll-right', type: 'button', 'aria-label': '向右滚动队列', onClick: () => scroll(1)
      }, glyph('right')));
  });

  const Gate = memo(function Gate({ hostId, trackId, draining, activeAnchor, peekId }) {
    const instance = anchorId(trackId, 'gate', hostId);
    return h('button', {
      type: 'button', className: 'qb-gate', 'data-t3-queue-gate': hostId,
      ...triggerProps('gate', hostId, instance, peekId, instance === activeAnchor)
    }, glyph('gate'), draining ? '排空' : '独占等待');
  });

  const Tracks = memo(function Tracks({ tracks, showHost, separate, view }) {
    return h('div', { className: 'qb-tracks', 'data-many': tracks.length > 2 ? '' : undefined },
      tracks.map(({ id, host, running, queuedCount, groups, recent, gate, truncated }) => {
        const idle = host && !host.connected;
        const status = idle && (separate
          ? `${host.label} (${host.transport}) 离线休眠${host.staleMs != null ? ' · 上次同步 ' + fmtAgo(host.staleMs) : ''}`
          : `${host.label} (${host.transport}) 当前离线休眠 · 重连后自动恢复只读同步`);
        return h('div', { key: id, className: 'qb-track-row' },
          separate && h('span', { className: 'qb-host-badge' + (idle ? ' off' : ''), title: `${host.label} (${host.transport})` },
            h('i', { className: 'qb-dot' + (idle ? ' off' : ''), 'aria-hidden': true }), host.shortLabel),
          idle ? h('span', { className: 'qb-zone qb-track-status', title: status }, status)
            : h(ScrollTrack, { label: host ? host.shortLabel + '队列' : '任务队列' },
                h('span', { className: 'qb-zone' }, '进行 ' + running.length),
                running.length ? running.map(item => renderCapsule(id, [item], null, showHost, view)) : h('span', { className: 'qb-zone' }, '空闲'),
                gate ? h(Gate, { hostId: gate.environmentId, trackId: id, draining: gate.drainingForBench, activeAnchor: view.activeAnchor, peekId: view.peekId })
                  : h('span', { className: 'qb-sep' }),
                h('span', { className: 'qb-zone' }, '排队 ' + queuedCount),
                [...groups].map(([key, items]) => renderCapsule(id, items, items.length > 1 ? key : null, showHost, view)),
                recent.length > 0 && h('span', { className: 'qb-sep' }),
                recent.map(item => renderCapsule(id, [item], null, showHost, view)),
                truncated > 0 && h('span', { className: 'qb-zone qb-truncated', title: '快照中省略的排队任务' }, '+' + truncated + ' 排队')));
      }));
  });

  const Swimlanes = memo(function Swimlanes({ hosts, items, showHost, view }) {
    return h('div', { className: 'qb-swim', 'data-t3-queue-swim': 'open' },
      h('div', { className: 'qb-swim-grid' },
        Object.entries(LANES).flatMap(([laneKey, spec]) => {
          const jobs = items.filter(item => item.lane === laneKey && (item.state === 'running' || isQueued(item)));
          const running = jobs.filter(item => item.state === 'running').length;
          const cap = hosts.reduce((sum, host) => sum + (host.lanes?.[laneKey]?.cap ?? spec.cap), 0);
          const capText = laneKey === 'direct-lease' ? jobs.length + ' 项' : running + '/' + cap;
          return [
            h('div', { key: 'label-' + laneKey, style: { display: 'flex', justifyContent: 'space-between', fontWeight: 600 } },
              h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
                h('span', { style: { width: 8, height: 8, borderRadius: 2, background: spec.color } }), spec.label),
              h('span', { className: 'qb-pmeta' }, capText)),
            h(ScrollTrack, { key: laneKey, lane: true, label: spec.label + '泳道' },
              jobs.length ? jobs.map(item => renderCapsule('lane:' + laneKey, [item], null, showHost, view))
                : h('span', { className: 'qb-zone' }, '空闲'))
          ];
        })));
  });

  const Toolbar = memo(function Toolbar({
    hosts, scopedHosts, activeScope, running, queued, draining, collapsed, dualTracks, groupByThread, swimOpen, actions
  }) {
    const multiHost = hosts.length > 1;
    const options = multiHost ? [{ environmentId: 'all', shortLabel: '全部 ' + hosts.length + ' 机' }, ...hosts] : hosts;
    const selected = multiHost ? activeScope : hosts[0]?.environmentId;
    const online = scopedHosts.filter(host => host.connected);
    const stale = online.filter(host => host.snapshotStale);
    const daemonOff = online.filter(host => !host.snapshotStale && host.daemonRunning === false);
    const compactStatus = scopedHosts.length === 1
      ? (online.length ? (online[0].cpuPool ? `CPU ${online[0].cpuUsed}/${online[0].cpuPool}` : '在线') : '离线')
      : `在线 ${online.length}/${scopedHosts.length}`;
    const fullStatus = scopedHosts.map(host => {
      const name = scopedHosts.length > 1 ? host.shortLabel + ' ' : 'CPU ';
      if (!host.connected) return host.shortLabel + ' 离线';
      return name + (host.cpuPool ? host.cpuUsed + '/' + host.cpuPool : host.cpuPct != null ? host.cpuPct + '%' : '—') +
        (host.gpuState && host.gpuState !== 'idle' ? (host.gpuState === 'exclusive' ? ' GPU独占' : ' GPU试玩') : '') +
        (scopedHosts.length === 1 && host.ramAvailGb ? ' · RAM ' + host.ramAvailGb : '');
    }).join(' · ');
    const vitals = h('span', { className: 'qb-vitals', title: fullStatus },
      h('b', { className: 'qb-vital-full' }, fullStatus),
      h('b', { className: 'qb-vital-compact' }, compactStatus));
    const warnings = (stale.length || daemonOff.length) > 0 && h('div', { className: 'qb-warnings' },
      stale.length > 0 && h('span', {
        className: 'qb-stale-tag', 'data-t3-queue-stale': stale[0].environmentId,
        title: stale.map(host => host.shortLabel + ' 快照停更 ' + fmtAgo(host.snapshotAgeMs)).join('\n')
      }, '快照停更', stale.length > 1 ? ' ×' + stale.length : h('span', { className: 'qb-stale-age' }, ' ' + fmtAgo(stale[0].snapshotAgeMs))),
      daemonOff.length > 0 && h('span', {
        className: 'qb-stale-tag', 'data-t3-queue-daemon-off': daemonOff[0].environmentId,
        title: daemonOff.map(host => host.shortLabel).join('、')
      }, '守护未跑' + (daemonOff.length > 1 ? ' ×' + daemonOff.length : '')));
    const button = (icon, text, checked, onClick) => h('button', {
      type: 'button', className: 'qb-btn qb-secondary', 'aria-pressed': checked, 'aria-label': text, title: text, onClick
    }, glyph(icon), h('span', null, text));
    const tabKeys = (event, index) => {
      const offsets = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: options.length - 1 - index };
      const offset = offsets[event.key];
      if (offset == null) return;
      event.preventDefault();
      const next = (index + offset + options.length) % options.length;
      event.currentTarget.parentElement.children[next].focus();
      actions.scope(options[next].environmentId);
    };

    return h('div', { className: 'qb-toolbar', 'data-many': hosts.length > 3 ? '' : undefined },
      collapsed ? h('div', { className: 'qb-collapsed' },
        h('div', { className: 'qb-center' },
          h('div', { className: 'qb-left' },
            h('button', { type: 'button', className: 'qb-btn', 'aria-pressed': true, onClick: actions.expand },
              `队列 · 进行 ${running} · 排队 ${queued}${draining ? ' · 排空闸门' : ''}`), vitals),
          warnings,
          h('span', { className: 'qb-msep' }),
          h('button', { type: 'button', className: 'qb-btn', 'data-qb-collapse': '', onClick: actions.expand }, '展开细条 ▾')))
        : h('div', { className: 'qb-meta' },
          h('div', { className: 'qb-center' },
            h('div', { className: 'qb-left' },
              h('div', { className: 'qb-tabs', role: 'tablist', 'aria-label': '机器视角' },
                options.map((option, index) => h('button', {
                  key: option.environmentId, type: 'button', role: 'tab', className: 'qb-tab',
                  'aria-selected': selected === option.environmentId, tabIndex: selected === option.environmentId ? 0 : -1,
                  title: option.label ? option.label + ' · ' + option.transport : undefined,
                  onClick: () => actions.scope(option.environmentId), onKeyDown: event => tabKeys(event, index)
                }, option.environmentId !== 'all' && h('i', {
                  className: 'qb-dot' + (option.connected ? '' : ' off'), 'aria-hidden': true
                }), option.shortLabel))),
              h('select', {
                className: 'qb-host-select', 'aria-label': '机器视角', value: selected ?? '',
                onChange: event => actions.scope(event.target.value)
              }, options.map(option => h('option', { key: option.environmentId, value: option.environmentId },
                option.shortLabel + (option.connected === false ? '（离线）' : '')))),
              vitals),
            warnings,
            h('span', { className: 'qb-msep' }),
            h('div', { className: 'qb-right' },
              multiHost && button('tracks', hosts.length === 2 ? '双机双轨' : '分机轨', dualTracks && activeScope === 'all', actions.tracks),
              button('group', '按对话聚合', groupByThread, actions.group),
              button('lanes', '泳道 ' + (swimOpen ? '▴' : '▾'), swimOpen, actions.swim),
              h('button', { type: 'button', className: 'qb-btn', 'data-qb-collapse': '', onClick: actions.collapse }, '收起')))));
  });

  const PeekContent = memo(function PeekContent({ kind, host, items, watched, blockers, blocked, pinned, onPin, onJump }) {
    const first = items[0];
    const pin = h('button', {
      type: 'button', className: 'qb-btn', 'data-qb-peek-pin': '', 'aria-pressed': pinned, onClick: onPin
    }, pinned ? '取消固定' : '固定详情');
    if (kind === 'gate') {
      return h(React.Fragment, null,
        h('div', { className: 'qb-phead' },
          h('span', { className: 'qb-ptitle' }, host.drainingForBench ? 'Bench 独占排空闸门 (draining_for_bench)' : '底层严格计时/受保护租约排空'),
          h('span', { className: 'qb-badge' }, host.shortLabel)),
        h('div', { className: 'qb-pblock danger' },
          items.length
            ? '触发任务：' + items.map(item => '「' + item.slug + '」').join('、') + ' 正在等待当前运行项收尾后独占主机，期间暂停放行新排队。'
            : '当前主机正在排空运行中任务以放行高优先级独占任务。'),
        h('div', { className: 'qb-pfoot' }, h('span', null, '已高亮触发项与待收尾任务'), pin));
    }

    const heading = (title, badge, detail) => h('div', { className: 'qb-phead' },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
        h('span', { className: 'qb-tdot', style: { background: first.attr.color, width: 7, height: 7 } }),
        h('span', { className: 'qb-ptitle', title }, title)),
      detail,
      h('span', { className: 'qb-badge' }, badge));
    const locateButton = item => item.attr.threadId && h('button', {
      type: 'button', className: 'qb-btn', onClick: () => onJump(item)
    }, '定位对话 →');

    if (kind === 'cluster') {
      const links = [blockers && '阻塞源 ' + blockers, blocked && '被阻塞 ' + blocked].filter(Boolean).join(' · ');
      return h(React.Fragment, null,
        heading(first.attr.rootTitle + '（' + items.length + ' 项排队）', first.hostShortLabel),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8, maxHeight: 150, overflowY: 'auto' } },
          items.map(item => h('button', {
            key: item.key, type: 'button', className: 'qb-btn',
            style: { justifyContent: 'space-between', gap: 8, background: 'var(--muted)', color: 'inherit', textAlign: 'left' },
            title: item.label, onClick: event => onJump(item, event.altKey)
          },
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, h('b', null, item.slug), ' · ', item.label),
          h('span', { className: 'qb-pmeta', style: { flex: 'none' } },
            '等 ' + fmtSec(item.wait_s) + (item.lease_ticket ? ' · #' + item.lease_ticket : ''))))),
        h('div', { className: 'qb-pfoot' },
          links && h('span', null, links),
          h('div', { className: 'qb-actions' }, pin, locateButton(first))));
    }

    const item = first;
    const lane = LANES[item.lane] || LANES['direct-lease'];
    const state = item.hostSnapshotStale && !TERMINAL.has(item.state)
      ? (STATE_TEXT[item.state] || item.state) + '（快照已过期）'
      : item.stalled ? '运行中（疑似静默）' : (STATE_TEXT[item.state] || item.state);
    const progress = item.progress?.pct;
    const progressLabel = item.progress?.current != null && item.progress?.total != null
      ? `${item.progress.current}/${item.progress.total}${item.progress.unit || ''} (${Math.round(progress)}%)`
      : progress != null ? Math.round(progress) + '%' : '—';
    return h(React.Fragment, null,
      heading(item.label, lane.label, item.attr.confidence === 'ambiguous' && h('span', { className: 'qb-badge' }, '待确认')),
      h('div', { className: 'qb-pgrid' },
        h('div', null, '节点：', h('b', null, item.hostShortLabel), ' (' + item.transport + ')'),
        h('div', null, '来源：', h('b', null, item.source === 'jobq' ? 'jobq 队列' : 'runtime-leases 直连')),
        h('div', null, '归属：', h('b', { title: item.attr.rootTitle }, item.attr.rootTitle.slice(0, 16))),
        h('div', null, '发起：', h('b', null, item.attr.subagentLabel || (item.pid ? 'PID ' + item.pid : '顶层会话'))),
        h('div', null, '状态：', h('b', null, state)),
        h('div', null, '配额：', h('b', null, item.granted_jobs ? item.granted_jobs + ' 核' : '待分配'), item.gpu_mode !== 'none' ? ' · GPU ' + item.gpu_mode : ''),
        h('div', null, '耗时：', h('b', null, '排 ' + fmtSec(item.wait_s) + ' · 跑 ' + fmtSec(item.run_s))),
        h('div', null, '进度/ETA：', h('b', null, progressLabel + ' · 剩 ' + fmtSec(item.eta_s)))),
      item.state === 'running' && progress != null && h('div', { className: 'qb-pprog', 'aria-hidden': true },
        h('i', { style: { '--pct-scale': pctScale(progress), background: item.stalled || item.hostSnapshotStale ? 'var(--warning,#d69522)' : lane.color } })),
      item.hostSnapshotStale && h('div', { className: 'qb-pblock danger', 'data-t3-queue-peek-stale': item.id },
        h('b', null, '快照停更预警：'),
        '已 ' + fmtAgo(item.snapshotAgeMs) + ' 未刷新，以下状态可能已过期，请勿据此判断进程存活' +
        (item.hostDaemonRunning === false ? '（jobq 守护进程未运行）。' : '。')),
      !item.hostSnapshotStale && item.hostDaemonRunning === false && h('div', { className: 'qb-pblock' },
        h('b', null, '守护未运行：'), 'jobq 守护进程当前未运行，以下仅反映快照写入时刻状态。'),
      !item.hostSnapshotStale && item.stalled && h('div', { className: 'qb-pblock' },
        h('b', null, '静默雷达预警：'), '已连续 ' + fmtSec(item.silent_s) + ' 无新日志输出，可能卡在等待输入或死锁。'),
      !item.stalled && !item.hostSnapshotStale && item.blocker_reason && h('div', { className: 'qb-pblock' + (item.is_drain_cause ? ' danger' : '') },
        h('b', null, '阻塞因果：'), item.blocker_reason),
      item.tail_lines?.length > 0 && h('pre', { className: 'qb-plog' }, item.tail_lines.join('\n')),
      h('div', { className: 'qb-pfoot' },
        h('span', null, item.attr.threadId ? '单击直达对话' : '查看只读日志'),
        h('div', { className: 'qb-actions' },
          pin,
          h('button', { type: 'button', className: 'qb-btn', 'aria-pressed': watched, onClick: () => queueStore.togglePin(item.key) }, watched ? '已盯紧' : '盯紧'),
          h('button', { type: 'button', className: 'qb-btn', onClick: () => onJump(item, true) }, '原位日志'),
          locateButton(item))));
  });

  const LogDrawer = memo(function LogDrawer({ id, label, text, environmentId, threadId, commandItemId, onNavigate, onClose }) {
    const [query, setQuery] = useState('');
    const [copied, setCopied] = useState(null);
    const pre = useRef(null), follow = useRef(true);
    const needle = query.trim().toLocaleLowerCase();
    const shown = needle ? text.split('\n').filter(line => line.toLocaleLowerCase().includes(needle)).join('\n') : text;
    useLayoutEffect(() => {
      const frame = requestAnimationFrame(() => {
        if (follow.current) pre.current.scrollTop = pre.current.scrollHeight;
      });
      return () => cancelAnimationFrame(frame);
    }, [shown]);
    const onScroll = event => {
      const el = event.currentTarget;
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 24;
    };
    const copy = async () => {
      await navigator.clipboard.writeText(shown);
      setCopied(shown);
    };

    return h('div', { className: 'qb-drawer', 'data-t3-queue-drawer': id, role: 'region', 'aria-label': '只读实时日志' },
      h('div', { className: 'qb-drawer-head' },
        h('span', { className: 'qb-drawer-title', title: label }, label),
        h('div', { className: 'qb-actions' },
          h('input', {
            className: 'qb-filter', type: 'search', 'aria-label': '过滤日志', placeholder: '过滤日志', value: query,
            onChange: event => setQuery(event.target.value)
          }),
          h('button', {
            type: 'button', className: 'qb-btn', disabled: !shown, onClick: copy, 'aria-live': 'polite', title: '复制当前显示的日志'
          }, copied === shown ? '已复制' : '复制日志'),
          threadId && h('button', { type: 'button', className: 'qb-btn',
            onClick: () => onNavigate({ environmentId, threadId }, commandItemId) }, '定位对话 →'),
          h('button', { type: 'button', className: 'qb-btn', onClick: onClose }, '关闭 ✕'))),
      h('pre', { ref: pre, onScroll, tabIndex: 0 }, shown || (needle ? '没有匹配的日志' : '暂无日志')));
  });

  const Toasts = memo(function Toasts({ notifications, onNavigate }) {
    if (!notifications.length) return null;
    return h('div', { className: 'qb-toasts', role: 'status' },
      notifications.map(note => h('div', { key: note.id, className: 'qb-toast' },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { fontWeight: 650 } }, note.title),
          h('div', { style: { fontSize: 10, color: 'var(--muted-foreground)' } }, note.body)),
        note.threadId && h('button', {
          type: 'button', className: 'qb-btn',
          onClick: () => { onNavigate(note); queueStore.dismissNotification(note.id); }
        }, '查看'),
        h('button', {
          type: 'button', className: 'qb-btn', 'aria-label': '关闭提醒', onClick: () => queueStore.dismissNotification(note.id)
        }, '✕'))));
  });

  function useRibbonGeometry({ barRef, cardRef, visible, anchor, spotKey, spotColor, closePeek, focusRequest }) {
    const schedule = useRef(null);
    const requested = useRef(null);
    useLayoutEffect(() => {
      if (!visible) return;
      const bar = barRef.current;
      let barWidth = 0, frame = null, deadline = null, spot = null, lastSpotKey = null, lastSpotColor = null;
      const clearSpot = () => {
        spot?.removeAttribute('data-t3-queue-spot');
        spot?.style.removeProperty('--t3-spot-color');
      };
      const cancelFrame = () => {
        if (frame !== null) cancelAnimationFrame(frame);
        clearTimeout(deadline);
        frame = null;
        deadline = null;
      };
      const update = () => {
        cancelFrame();
        const { anchor, spotKey, spotColor } = requested.current;
        const card = cardRef.current;
        if (anchor && !anchor.isConnected) {
          closePeek();
          return;
        }

        // Measure before scrolling the sidebar or mutating either surface.
        const barBottom = bar.getBoundingClientRect().bottom;
        const spotChanged = lastSpotKey !== spotKey || lastSpotColor !== spotColor || (!!spotKey && !spot?.isConnected);
        const row = spotChanged && spotKey
          ? getSidebar(bar)?.querySelector('[data-thread-item="' + CSS.escape(spotKey) + '"]')
          : null;
        const behavior = row && (reducedMotion() ? 'instant' : 'smooth');
        let position;
        if (anchor && card) {
          const rect = anchor.getBoundingClientRect();
          const margin = 12, gap = 4;
          const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
          const width = Math.min(440, (barWidth || viewportWidth) - 2 * margin, viewportWidth - 2 * margin);
          const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin));
          const below = Math.max(0, viewportHeight - rect.bottom - gap - margin);
          const above = Math.max(0, rect.top - gap - margin);
          const height = Math.min(card.scrollHeight + 2, .65 * viewportHeight, 420);
          const flip = below < height && above > below;
          position = {
            width, left, space: flip ? above : below,
            top: flip ? 'auto' : Math.max(margin, Math.min(rect.bottom + gap, viewportHeight - margin)) + 'px',
            bottom: flip ? Math.max(margin, Math.min(viewportHeight - rect.top + gap, viewportHeight - margin)) + 'px' : 'auto'
          };
        }

        if (row) row.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
        if (spotChanged) {
          clearSpot();
          spot = row;
          lastSpotKey = spotKey;
          lastSpotColor = spotColor;
          if (spot) {
            spot.setAttribute('data-t3-queue-spot', 'true');
            spot.style.setProperty('--t3-spot-color', spotColor || 'var(--info,#5098f6)');
          }
        }
        bar.style.setProperty('--t3-qb-bottom', barBottom + 'px');
        if (position) {
          card.style.width = position.width + 'px';
          card.style.left = position.left + 'px';
          card.style.top = position.top;
          card.style.bottom = position.bottom;
          card.style.setProperty('--qb-peek-space', position.space + 'px');
          card.toggleAttribute('data-positioned', true);
          if (focusRequest.current === anchor) {
            focusRequest.current = null;
            card.querySelector('button').focus({ preventScroll: true });
          }
        }
      };
      const request = () => {
        if (frame === null) frame = requestAnimationFrame(update);
        // A renderer without a paint frame can still deliver a focus or hover event.
        if (deadline === null && requested.current?.anchor) deadline = setTimeout(update, 32);
      };
      const resize = new ResizeObserver(([entry]) => {
        barWidth = entry.contentRect.width;
        request();
      });
      const onScroll = event => {
        if (requested.current.anchor && !contains(cardRef.current, event.target)) request();
      };
      resize.observe(bar);
      schedule.current = request;
      bar.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', request);
      return () => {
        cancelFrame();
        resize.disconnect();
        bar.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', request);
        schedule.current = null;
        clearSpot();
      };
    }, [visible, barRef, cardRef, closePeek, focusRequest]);

    useLayoutEffect(() => {
      requested.current = { anchor, spotKey, spotColor };
      schedule.current?.();
    }, [visible, anchor, spotKey, spotColor]);

    useLayoutEffect(() => {
      const body = anchor && cardRef.current?.firstElementChild;
      if (!body) return;
      const observer = new ResizeObserver(() => schedule.current?.());
      observer.observe(body);
      return () => observer.disconnect();
    }, [anchor, cardRef]);

    return schedule;
  }

  return memo(function QueueBar({ navigate, threadItemKey }) {
    const { visible, hosts, items, notifications, pinnedKeys } = useSyncExternalStore(queueStore.subscribe, queueStore.get);
    const [hostScope, setHostScope] = useState('all');
    const [dualTracks, setDualTracks] = useState(false);
    const [groupByThread, setGroupByThread] = useState(true);
    const [collapsed, setCollapsed] = useState(false);
    const [swimOpen, setSwimOpen] = useState(false);
    const [open, setOpen] = useState(null);
    const [reverseKey, setReverseKey] = useState(null);
    const [drawerKey, setDrawerKey] = useState(null);

    const barRef = useRef(null), cardRef = useRef(null), activePeek = useRef(null), focusRequest = useRef(null);
    const hideTimer = useRef(null), locateTimer = useRef(null), restoreToolbar = useRef(false);
    const pointerRegion = useRef(null), reverseRow = useRef(null), currentOwners = useRef(null);
    const peekId = useId();

    const changePeek = useCallback(next => {
      activePeek.current = next;
      setOpen(next);
    }, []);
    const closePeek = useCallback((restoreFocus = false) => {
      clearTimeout(hideTimer.current);
      focusRequest.current = null;
      if (restoreFocus && contains(cardRef.current, document.activeElement)) {
        activePeek.current?.anchor.focus({ preventScroll: true });
      }
      if (activePeek.current) changePeek(null);
    }, [changePeek]);

    const activeScope = hostScope !== 'all' && !hosts.some(host => host.environmentId === hostScope) ? 'all' : hostScope;
    const scopedHosts = useMemo(() => activeScope === 'all' ? hosts : hosts.filter(host => host.environmentId === activeScope), [hosts, activeScope]);
    const connectedHosts = useMemo(() => scopedHosts.filter(host => host.connected), [scopedHosts]);
    const onlineKey = JSON.stringify(hosts.filter(host => host.connected).map(host => host.environmentId));
    const onlineIds = useMemo(() => new Set(JSON.parse(onlineKey)), [onlineKey]);
    const scopedItems = useMemo(() => items.filter(item =>
      onlineIds.has(item.environmentId) && (activeScope === 'all' || item.environmentId === activeScope)), [items, onlineIds, activeScope]);
    const separate = dualTracks && hosts.length > 1 && activeScope === 'all';
    const showHost = !separate && activeScope === 'all' && hosts.length > 1;
    const tracks = useMemo(() => separate
      ? scopedHosts.map(host => createTrack('host:' + host.environmentId,
        scopedItems.filter(item => item.environmentId === host.environmentId), [host], host, groupByThread))
      : [createTrack('main', scopedItems, scopedHosts, activeScope === 'all' ? null : scopedHosts[0], groupByThread)],
    [separate, scopedHosts, scopedItems, activeScope, groupByThread]);

    const itemsByKey = useMemo(() => new Map(scopedItems.map(item => [item.key, item])), [scopedItems]);
    const clusters = useMemo(() => {
      const groups = new Map();
      for (const track of tracks) {
        for (const [key, members] of track.groups) if (members.length > 1) groups.set(key, members);
      }
      return groups;
    }, [tracks]);
    const ownedKeys = useMemo(() => {
      const keys = new Set();
      for (const { attr } of scopedItems) {
        if (attr.itemKey) keys.add(attr.itemKey);
        if (attr.targetItemKey) keys.add(attr.targetItemKey);
      }
      return keys;
    }, [scopedItems]);
    const watchedKey = JSON.stringify([...pinnedKeys]);
    const watched = useMemo(() => new Set(JSON.parse(watchedKey)), [watchedKey]);

    const selectedJob = open?.kind === 'job' ? itemsByKey.get(open.key) : null;
    const selectedCluster = open?.kind === 'cluster' ? clusters.get(open.key) : null;
    const selectedGate = open?.kind === 'gate' ? tracks.find(track => track.gate?.environmentId === open.key)?.gate : null;
    const selectedItems = useMemo(() => selectedJob ? [selectedJob] : selectedCluster ??
      (selectedGate ? scopedItems.filter(item => item.environmentId === selectedGate.environmentId && isGateCause(item)) : NO_ITEMS),
    [selectedJob, selectedCluster, selectedGate, scopedItems]);
    const showPeek = visible && !collapsed && (selectedItems.length > 0 || !!selectedGate);
    const related = useMemo(() => relationsFor(itemsByKey, selectedItems, selectedGate), [itemsByKey, selectedItems, selectedGate]);
    const reverse = ownedKeys.has(reverseKey) ? reverseKey : null;
    const activeAnchor = showPeek ? open.instance : null;
    const peekPinned = showPeek && open.pinned;
    const view = useMemo(() => ({
      ...related, activeAnchor, peekId, peekPinned, reverse, watched,
      xray: !selectedGate && (related.blockers.size > 0 || related.blocked.size > 0)
    }), [related, activeAnchor, peekId, peekPinned, reverse, watched, selectedGate]);
    const spotlight = showPeek ? selectedItems[0] : null;
    const spotKey = spotlight?.attr.itemKey ?? (spotlight?.attr.rootThreadId
      ? threadItemKey?.(spotlight.attr.rootEnvironmentId ?? spotlight.environmentId, spotlight.attr.rootThreadId) : null);
    const geometry = useRibbonGeometry({
      barRef, cardRef, visible, anchor: showPeek ? open.anchor : null, spotKey,
      spotColor: spotlight?.attr.color, closePeek, focusRequest
    });

    useEffect(() => {
      try { localStorage.setItem('t3c-queue-reserved', visible ? '1' : '0'); } catch {}
    }, [visible]);
    useLayoutEffect(() => {
      if (open && (!showPeek || !open.anchor.isConnected)) closePeek();
      else if (showPeek) geometry.current?.();
    }, [open, showPeek, tracks, swimOpen, closePeek, geometry]);
    useLayoutEffect(() => {
      if (!restoreToolbar.current) return;
      restoreToolbar.current = false;
      barRef.current?.querySelector('[data-qb-collapse]').focus({ preventScroll: true });
    }, [collapsed]);

    useLayoutEffect(() => {
      currentOwners.current = ownedKeys;
      if (reverseRow.current && !ownedKeys.has(reverseRow.current)) {
        reverseRow.current = null;
        setReverseKey(null);
      }
    }, [ownedKeys]);
    useEffect(() => {
      if (!visible || collapsed) {
        if (reverseRow.current) {
          reverseRow.current = null;
          setReverseKey(null);
        }
        return;
      }
      const sidebar = getSidebar(barRef.current);
      if (!sidebar) return;
      const keyOf = target => {
        const row = target?.closest?.('[data-thread-item]');
        return contains(sidebar, row) ? row.dataset.threadItem : null;
      };
      const onOver = event => {
        const key = keyOf(event.target);
        if (!key || key === reverseRow.current || !currentOwners.current.has(key)) return;
        reverseRow.current = key;
        setReverseKey(key);
      };
      const onOut = event => {
        if (!reverseRow.current || keyOf(event.target) !== reverseRow.current || currentOwners.current.has(keyOf(event.relatedTarget))) return;
        reverseRow.current = null;
        setReverseKey(null);
      };
      sidebar.addEventListener('mouseover', onOver);
      sidebar.addEventListener('mouseout', onOut);
      return () => {
        sidebar.removeEventListener('mouseover', onOver);
        sidebar.removeEventListener('mouseout', onOut);
      };
    }, [visible, collapsed]);
    useEffect(() => {
      if (!showPeek) return;
      const onEscape = event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        closePeek(true);
      };
      document.addEventListener('keydown', onEscape, true);
      return () => document.removeEventListener('keydown', onEscape, true);
    }, [showPeek, closePeek]);
    useEffect(() => () => {
      clearTimeout(hideTimer.current);
      clearTimeout(locateTimer.current);
    }, []);

    const navigateTo = useCallback(({ environmentId, threadId }, commandItemId) => {
      closePeek();
      clearTimeout(locateTimer.current);
      navigate?.(environmentId, threadId);
      if (!commandItemId || !locate) return;
      const targetKey = { environmentId, threadId };
      if (locate.whenMounted) locate.whenMounted(targetKey, commandItemId, 1500);
      else locateTimer.current = setTimeout(() => locate(targetKey, commandItemId), 120);
    }, [navigate, closePeek]);
    const jumpTo = useCallback((item, drawerOnly = false) => {
      if (drawerOnly || !item.attr.threadId) {
        closePeek();
        setDrawerKey(item.key);
      } else {
        navigateTo({ environmentId: item.attr.targetEnvironmentId ?? item.environmentId, threadId: item.attr.threadId }, item.attr.commandItemId);
      }
    }, [navigateTo, closePeek]);
    const closeDrawer = useCallback(() => setDrawerKey(null), []);
    const pinPeek = useCallback(() => {
      const current = activePeek.current;
      if (current) changePeek({ ...current, pinned: !current.pinned });
    }, [changePeek]);
    const toolbarActions = useMemo(() => {
      const collapse = (value, event) => {
        restoreToolbar.current = event.currentTarget === document.activeElement;
        closePeek();
        setCollapsed(value);
      };
      return {
        collapse: event => collapse(true, event),
        expand: event => collapse(false, event),
        tracks: () => { closePeek(); setDualTracks(value => !value); setHostScope('all'); },
        scope: value => { closePeek(); setHostScope(value); if (value !== 'all') setDualTracks(false); },
        group: () => setGroupByThread(value => !value),
        swim: () => setSwimOpen(value => !value)
      };
    }, [closePeek]);

    if (!visible) return null;

    const cancelHide = () => clearTimeout(hideTimer.current);
    const hideLater = () => {
      cancelHide();
      hideTimer.current = setTimeout(() => {
        const current = activePeek.current;
        if (!current || current.pinned) return;
        const pointer = pointerRegion.current;
        if (pointer && (pointer === current.anchor || pointer === cardRef.current)) return;
        const focused = document.activeElement;
        if (focused !== current.anchor && !contains(cardRef.current, focused)) closePeek();
      }, 380);
    };
    const reveal = (anchor, pin = false, focus = false) => {
      const current = activePeek.current;
      if (current?.pinned && current.anchor !== anchor && !pin && !focus) return;
      cancelHide();
      if (focus) focusRequest.current = anchor;
      if (current?.anchor !== anchor || (pin && !current.pinned)) {
        const { qbTrigger: kind, qbKey: key, qbAnchor: instance } = anchor.dataset;
        changePeek({ kind, key, instance, anchor, pinned: pin });
      }
      if (focus) geometry.current?.();
    };
    const trigger = target => target?.closest?.('[data-qb-trigger]');
    const onOver = event => {
      if (contains(cardRef.current, event.target)) {
        pointerRegion.current = cardRef.current;
        cancelHide();
        return;
      }
      const anchor = trigger(event.target);
      if (anchor) {
        pointerRegion.current = anchor;
        if (!contains(anchor, event.relatedTarget)) reveal(anchor);
      }
    };
    const leftPeek = event => {
      const current = activePeek.current;
      if (!current) return;
      const card = cardRef.current;
      if ((contains(current.anchor, event.target) || contains(card, event.target)) &&
          !contains(current.anchor, event.relatedTarget) && !contains(card, event.relatedTarget)) hideLater();
    };
    const onOut = event => {
      if (!contains(pointerRegion.current, event.relatedTarget)) pointerRegion.current = null;
      leftPeek(event);
    };
    const onFocus = event => {
      if (contains(cardRef.current, event.target)) cancelHide();
      else {
        const anchor = trigger(event.target);
        if (anchor) reveal(anchor);
      }
    };
    const onKeyDown = event => {
      const anchor = trigger(event.target);
      if (event.key === 'ArrowDown' && anchor) {
        event.preventDefault();
        reveal(anchor, false, true);
      }
    };
    const onClick = event => {
      const anchor = trigger(event.target);
      if (!anchor) return;
      const { qbTrigger: kind, qbKey: key } = anchor.dataset;
      if (kind === 'gate') {
        if (activePeek.current?.anchor === anchor && activePeek.current.pinned) closePeek();
        else reveal(anchor, true);
      } else {
        const item = kind === 'cluster' ? clusters.get(key)?.[0] : itemsByKey.get(key);
        if (item) jumpTo(item, event.altKey);
      }
    };

    const drawerItem = drawerKey ? items.find(item => item.key === drawerKey) : null;
    const running = collapsed ? items.filter(item => onlineIds.has(item.environmentId) && item.state === 'running').length : 0;
    const queued = collapsed ? items.filter(item => onlineIds.has(item.environmentId) && isQueued(item)).length +
      hosts.reduce((sum, host) => sum + (host.connected ? host.truncatedQueued ?? 0 : 0), 0) : 0;

    return h('section', {
      ref: barRef, 'data-t3-queue-bar': collapsed ? 'collapsed' : 'expanded', 'aria-label': '全局任务队列',
      onMouseOver: onOver, onMouseOut: onOut, onFocus, onBlur: leftPeek, onKeyDown, onClick
    },
    h(QueueStyles),
    h(Toolbar, {
      hosts, scopedHosts: collapsed ? hosts : scopedHosts, activeScope, running, queued,
      draining: collapsed && hosts.some(hasGate), collapsed, dualTracks, groupByThread, swimOpen, actions: toolbarActions
    }),
    !collapsed && h('div', { className: 'qb-content' },
      h(Tracks, { tracks, view, showHost, separate }),
      swimOpen && h(Swimlanes, { hosts: connectedHosts, items: scopedItems, showHost: activeScope === 'all' && hosts.length > 1, view }),
      drawerItem && h(LogDrawer, {
        key: drawerItem.key, id: drawerItem.id, text: logText(drawerItem),
        label: `只读实时日志 · ${drawerItem.label} (${drawerItem.hostShortLabel} · ${drawerItem.transport})`,
        environmentId: drawerItem.attr.targetEnvironmentId ?? drawerItem.environmentId, threadId: drawerItem.attr.threadId,
        commandItemId: drawerItem.attr.commandItemId, onNavigate: navigateTo, onClose: closeDrawer
      })),
    showPeek && h('div', {
      key: activeAnchor, id: peekId, ref: cardRef, className: 'qb-peek', role: 'dialog', 'aria-label': '队列任务详情',
      'data-t3-queue-peek': selectedJob?.id ?? open.kind
    }, h('div', null, h(PeekContent, {
      kind: open.kind, host: selectedGate, items: selectedItems, watched: watched.has(selectedJob?.key),
      blockers: related.blockers.size, blocked: related.blocked.size, pinned: peekPinned, onPin: pinPeek, onJump: jumpTo
    }))),
    h(Toasts, { notifications, onNavigate: navigateTo }));
  });
}
