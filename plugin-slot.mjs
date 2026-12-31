// Embedded in the host adapter. Keep this function self-contained.
export function createPluginSlot(React, observe, load, workspace) {
  const h = React.createElement;
  const embedded = load === undefined;
  // Each compiled chunk can wrap the same React export in a different namespace.
  if (embedded && React.default?.createElement === h) React = React.default;
  function loadBundled() {
    const key = Symbol.for('t3c-metrics.plugin-load.v1');
    const loads = globalThis[key] ??= new Map();
    const url = new URL('./t3-plugins-v1.js?v=' + performance.timeOrigin, import.meta.url).href;
    if (!loads.has(url)) loads.set(url, import(url));
    return loads.get(url);
  }
  const importPlugin = embedded ? loadBundled : load;
  let pending;
  const Plugin = React.lazy(() => pending ??= Promise.resolve().then(() => importPlugin()).then(({activate}) => ({
    default: activate({apiVersion: 1, React, observe, workspace, embedded})
  })));

  // Only cover the optional subtree. Never catch host rendering errors here.
  class PluginBoundary extends React.Component {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    componentDidCatch(error) { console.error('[T3C-Metrics] Plugin disabled', error); }
    render() { return this.state.failed ? this.props.fallback : this.props.children; }
  }

  return function PluginSlot(props) {
    const fallback = props.fallback ?? null;
    return h(PluginBoundary, {fallback}, h(React.Suspense, {fallback}, h(Plugin, props)));
  };
}
