// Embedded before the client entry so it works even when plugin assets are missing.
export async function bootDesktop(bridge, expected, start, timeoutMs = 8000) {
  async function timed(operation, label) {
    let timer;
    try {
      return await Promise.race([
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error(label + ' timed out')), timeoutMs);
        }),
        Promise.resolve().then(operation)
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    performance.mark('t3c-guard-ipc-start');
    const { currentVersion } = await timed(() => bridge.getUpdateState(), 'getUpdateState')
      .finally(() => performance.mark('t3c-guard-ipc-end'));
    if (currentVersion !== expected) {
      throw Error('T3 Code ' + String(currentVersion) + ' does not match frontend ' + expected);
    }

    const initial = new Set(document.getElementById('root')?.children);
    performance.mark('t3c-guard-host-start');
    await start();

    // The official entry catches its dynamic main import failures itself.
    const root = document.getElementById('root');
    if (root) await new Promise((resolve, reject) => {
      const observer = new MutationObserver(check);
      const deadline = setTimeout(() => finish(), timeoutMs);
      observer.observe(root, {childList: true, subtree: true});
      check();

      function finish(error) {
        observer.disconnect();
        clearTimeout(deadline);
        if (error) reject(error);
        else resolve();
      }

      function check() {
        if (root.querySelector('#boot-error')) {
          finish(Error('The T3 Code renderer reported a startup failure'));
        } else if (Array.from(root.children).some(child => !initial.has(child))) {
          finish();
        }
      }
    });
  } catch (error) {
    // This is the host boundary. Never run a mismatched renderer or edit desktop settings.
    console.error('[T3C-Metrics] Cannot start custom frontend', error);
    const status = document.createElement('p');
    status.setAttribute('role', 'alert');
    status.style.cssText = 'padding:2rem;white-space:pre-wrap;font:14px/1.7 system-ui';
    const detail = String(error) + '\n';
    const manual = '\n若未自动恢复，请按 Alt，打开 View → Restore Bundled Frontend。';
    status.textContent = detail + '插件前端已停用，正在恢复 T3 Code 内置前端。' + manual;
    document.getElementById('root')?.replaceChildren(status);
    try {
      await timed(() => bridge.restoreBundledFrontend(), 'restoreBundledFrontend');
    } catch (restoreError) {
      status.textContent = detail + String(restoreError) + manual;
      throw restoreError;
    }
  }
}
