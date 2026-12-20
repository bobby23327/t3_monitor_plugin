// Embedded in the host adapter. Keep this function self-contained.
export function createPluginSlot(React, observe, load = () => import('./t3-plugins-v1.js?v=' + performance.timeOrigin), workspace) {
  const h = React.createElement;
  const Plugin = React.lazy(async () => {
    const { activate } = await load();
    return { default: activate({ apiVersion: 1, React, observe, workspace }) };
  });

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
