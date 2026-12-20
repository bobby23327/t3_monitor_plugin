// Embedded before the client entry so it works even when plugin assets are missing.
export async function bootDesktop(bridge, expected, start, timeoutMs = 8000) {
  let timer;
  const timed = (operation, label) => Promise.race([
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(label + ' timed out')), timeoutMs);
    }),
    Promise.resolve().then(operation)
  ]).finally(() => clearTimeout(timer));

  try {
    const { currentVersion } = await timed(() => bridge.getUpdateState(), 'getUpdateState');
    if (currentVersion !== expected) {
      throw Error('T3 Code ' + String(currentVersion) + ' does not match frontend ' + expected);
    }
    await start();
    return;
  } catch (error) {
    // This is the host boundary. Never run a mismatched renderer or edit desktop settings.
    console.error('[T3C-Metrics] Cannot start custom frontend', error);
    const status = document.createElement('p');
    status.setAttribute('role', 'alert');
    status.style.cssText = 'padding:2rem;white-space:pre-wrap;font:14px/1.7 system-ui';
    const detail = String(error) + '\n';
    const manual = '\n若未自动恢复，请按 Alt，打开 View → Restore Bundled Frontend。';
    status.textContent = detail + '插件前端已停用，正在恢复 T3 Code 内置前端。' + manual;
    document.getElementById('root').replaceChildren(status);
    try {
      await timed(() => bridge.restoreBundledFrontend(), 'restoreBundledFrontend');
    } catch (restoreError) {
      status.textContent = detail + String(restoreError) + manual;
      throw restoreError;
    }
  }
}
