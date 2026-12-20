# 适配新版 T3 Code 指南

T3 Code 每次构建都会对前端产物重新打包并变更文件名哈希和混淆符号。为了保证稳定性，**T3C-Metrics 将所有与具体版本相关的绑定隔离在 `adapters/<build>.mjs` 中**，其余核心监控与界面代码完全与 T3 版本解耦。

当目标机器升级或安装了本仓库尚未支持的 T3 Code 版本时，按以下步骤即可完成新版本适配。

---

## 1. 确认目标机器的 T3 Code 版本号

先运行探测命令查看资源路径与确切版本号：

```bash
npm run detect
```

记下输出的 `Resources:` 路径和 `T3 Code version:`（例如 `0.1.18-nightly.20261220.6533`，短目录名通常取末尾构建号 `6533`）。

---

## 2. 找出新版本的 5 个核心资产文件与 SHA-256 指纹

`adapters/<build>.mjs` 只依赖 `server.asar` 中 `apps/server/dist/client/` 下的 5 个文件：

| 键名 | 作用 | 常见文件名前缀 |
| --- | --- | --- |
| `chat` | 聊天主视图（挂载 TPS 栏、子 Agent 卡片、上下文趋势、Work 面板） | `assets/ChatView-*.js` |
| `sidebar` | 侧边栏会话列表（挂载细分状态标签） | `assets/main-*.js` |
| `timeline` | 只读执行时间轴（挂载左侧导航与嵌套分组滚动定位） | `assets/ReadOnlyThreadTimeline-*.js` |
| `store` | 桌面端保活任务、会话列表与项目 Atom 导出所在 chunk | 含 `environmentThreadsAtom` / `projectAtom` / `threadAtom` 的 `assets/*.js` |
| `react` | React 与 Atom Registry 导出所在 chunk | 含 `subscribe` / `get` 的 Registry 与 React 导出的 `assets/*.js` |

可以用下面的 Node 单行脚本直接从本机 `server.asar` 列出这 5 个候选文件及其 SHA-256（请把 `T3C_RESOURCES` 替换为实际路径，若为默认安装路径可直接读取）：

```bash
node -e '
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const res = process.env.T3C_RESOURCES || path.join(process.env.LOCALAPPDATA, "Programs/t3code/resources");
const fd = fs.openSync(path.join(res, "server.asar"), "r");
const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
const start = 8 + head.readUInt32LE(4);
const hdr = Buffer.alloc(head.readUInt32LE(12)); fs.readSync(fd, hdr, 0, hdr.length, 16);
const index = new Map();
(function walk(o, p){ for (const [k,v] of Object.entries(o)) v.files ? walk(v.files, p+k+"/") : index.set(p+k, v); })(JSON.parse(hdr).files, "");
const prefix = "apps/server/dist/client/";
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
for (const [k, v] of index) {
  if (!k.startsWith(prefix + "assets/") || !k.endsWith(".js") || v.unpacked) continue;
  const name = k.slice(prefix.length);
  const b = Buffer.alloc(v.size); fs.readSync(fd, b, 0, v.size, start + Number(v.offset));
  const s = b.toString("utf8");
  if (/^assets\/(ChatView|main|ReadOnlyThreadTimeline)-/.test(name) || s.includes("environmentThreadsAtom") || s.includes("projectAtom")) {
    console.log(name, sha(b));
  }
}
'
```

---

## 3. 复制并更新适配器文件

复制最新的适配器（例如 `adapters/6517.mjs`）为 `adapters/<新构建号>.mjs`，对照新版本代码更新以下内容：

1. **元数据与指纹**：
   - `version`：新版本完整版本号（必须与 `app.asar` 的 `package.json` 完全一致）
   - `directory`：独立的输出目录名（如 `'6533'`，**切勿复用旧目录**）
   - `chat` / `sidebar` / `timeline` / `store` / `react` 与 `hashes` 字典
2. **`localBindings(base)`**：
   - 确认 `react` chunk 中导出 Atom Registry（带 `.subscribe` / `.get`）的短名；
   - 确认 `store` chunk 中导出 `environmentThreadsAtom`（`shells`）和 `projectAtom`（`projects`）的短名。
3. **`adaptChat(src, slot)`**：
   - 核实导入语句中的 `threadAtom`（原 `Y_`）、运行中任务集合（`T3Running`）、项目 Atom（`T3Projects`）以及 Registry（原 `Po`）；
   - 核实 6 个注入点：`work` 面板、`context` 趋势、主会话 TPS 栏、子 Agent 卡片（3 处）以及 `T3PluginSlot` 定义处；
   - `once()` 断言每个目标片段在原文件中**精确出现一次**，防止误替换。
4. **`adaptSidebar(src, slot)`**：
   - 核实会话行组件定义处的 `T3Status` 注入，以及 4 处状态/时间回退槽位。
5. **`adaptTimeline(src, slot)`**：
   - 核实时间轴组件定义处的 `T3Nav` / `T3Groups` 注入、嵌套工作组虚拟列表注册、`t3Entries` 透传、左侧留白 `gutter` 测量以及 `surface: "timeline"` 挂载点。

---

## 4. 注册新适配器并更新测试引用

1. 在 `frontend.mjs` 中导入新适配器并放到 `adapters` 数组首位：
   ```js
   import * as nightly6533 from './adapters/6533.mjs';
   export const adapters = [nightly6533, nightly6517, nightly6120];
   ```
2. 更新 `verify-ui.mjs` 第 5 行导入的新适配器，以及第 23-24 行对应的 `react` / `store` 导出短名（用于离线浏览器验证）。
3. 核实宿主事件是否仍保持不可变更新特征（如果新版改为原地修改事件对象，需要同步复核 `monitor.mjs` 的增量比较逻辑）。

---

## 5. 全量校验与发布

按顺序执行以下命令，全部通过后再在 T3 Code 桌面端切换到新目录：

```bash
# 1. 检测并安装生成新版本前端目录
npm run detect
npm run install-plugin

# 2. 校验生成产物与官方 ASAR 一致性
npm run verify

# 3. 运行全部单元测试与版本门禁/热更新兼容测试
npm test

# 4. 使用无头浏览器验证真实组件渲染、测速、切换与异常隔离
npm run test:ui:source
npm run test:ui
```

全部通过后，在 T3 Code 桌面端点击 **`View → Use Custom Frontend`**，选择新生成的目录（如 `<仓库>/6533`）即可。

---

## 附：交给 AI 辅助快速适配的提示词模板

如果在新机器上遇到较新的 T3 Code 版本，可以直接在 T3 Code 中打开本仓库并发送以下提示词让 Agent 完成适配与验证：

```text
请帮我把当前仓库 T3C-Metrics 适配到本机已安装的 T3 Code 版本。
请参考 docs/ADAPTING.md 与 adapters/6517.mjs：
1. 先运行 `npm run detect` 获取本机 T3 Code 的 resources 路径和完整版本号；
2. 从本机 server.asar 找到对应的 chat/sidebar/timeline/store/react 5 个文件与 SHA-256 指纹，对照 6517.mjs 新增独立适配器 adapters/<构建号>.mjs；
3. 在 frontend.mjs 注册新适配器，并同步更新 verify-ui.mjs；
4. 依次运行 `npm run install-plugin`、`npm run verify`、`npm test`、`npm run test:ui:source` 和 `npm run test:ui`，确保全部通过后再告诉我新生成的目录路径。
```
