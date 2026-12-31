# 适配新版 T3 Code 指南

T3 Code 每次构建都会对前端产物重新打包并变更文件名哈希和混淆符号。为了保证稳定性，**T3C-Metrics 将所有与具体版本相关的绑定隔离在 `adapters/<build>.mjs` 中**，其余核心监控与界面代码完全与 T3 版本解耦。

当目标机器升级或安装了本仓库尚未支持的 T3 Code 版本时，按以下步骤即可完成新版本适配。

---

## 1. 确认目标机器的 T3 Code 版本号

先运行探测命令查看资源路径与确切版本号：

```bash
npm run detect
```

记下输出的 `Resources:`、`T3 Code version:` 和 `Frontend archive:`。Nightly 的输出目录通常取末尾构建号，例如 `0.1.18-nightly.20261220.6533` 对应 `6533/`。macOS arm64 正式版 `0.1.18` 对应独立目录 `0118/`。

版本号一律从 `app.asar` 的 `package.json` 读取。Windows Nightly `6746` 的前端来自独立的 `server.asar`。macOS `T3 Code (Beta).app` 的 `0.1.18` 使用单归档，前端直接位于 `app.asar` 的 `apps/server/dist/client/`。构建器会探测 `/Applications` 和 `~/Applications` 下的 Beta 应用。自定义安装路径可通过 `T3C_RESOURCES` 指向应用的 `Contents/Resources`。

---

## 2. 找出新版本的 5 个核心资产文件与 SHA-256 指纹

在 `Frontend archive:` 所示归档的 `apps/server/dist/client/` 下找出 5 个核心 chunk：

| 键名 | 作用 | 常见文件名前缀 |
| --- | --- | --- |
| `chat` | 聊天主视图（挂载 TPS 栏、子 Agent 卡片、上下文趋势、Work 面板） | `assets/ChatView-*.js` |
| `sidebar` | 侧边栏会话列表、细分状态标签与队列根挂载 | `assets/main-*.js` |
| `timeline` | 只读执行时间轴（挂载左侧导航与嵌套分组滚动定位） | `assets/ReadOnlyThreadTimeline-*.js` |
| `store` | 桌面端保活任务、会话列表与项目 Atom 导出所在 chunk | 含 `environmentThreadsAtom` / `projectAtom` / `threadAtom` 的 `assets/*.js` |
| `react` | React 与 Atom Registry 导出所在 chunk | 含 `subscribe` / `get` 的 Registry 与 React 导出的 `assets/*.js` |

设置 `T3C_RESOURCES` 后，从仓库根目录运行以下命令，列出候选 chunk 及启动入口的 SHA-256：

```bash
node --input-type=module <<'NODE'
import fs from "node:fs";
import path from "node:path";
import {archive} from "./build.mjs";
import {digest} from "./frontend.mjs";

const resources = process.env.T3C_RESOURCES;
const name = fs.existsSync(path.join(resources, "server.asar")) ? "server" : "app";
const frontend = archive(resources, name);
const prefix = "apps/server/dist/client/";
try {
  for (const key of frontend.index.keys()) {
    if (!key.startsWith(prefix)) continue;
    const file = key.slice(prefix.length);
    if (file !== "index.html" && !/^assets\/.*\.js$/.test(file)) continue;
    const bytes = frontend.get(key);
    if (/^(index\.html|assets\/(index|ChatView|main|ReadOnlyThreadTimeline)-)/.test(file) ||
        /environmentThreadsAtom|projectAtom|catalogValueAtom/.test(bytes.toString("utf8"))) {
      console.log(file, digest(bytes));
    }
  }
} finally {
  frontend.close();
}
NODE
```

---

## 3. 复制并更新适配器文件

按目标版本的宿主结构参考 `adapters/6746.mjs` 或 `adapters/0118.mjs`，对照归档代码核实以下绑定：

1. **元数据与指纹**：
   - `version`：新版本完整版本号（必须与 `app.asar` 的 `package.json` 完全一致）
   - `directory`：独立的输出目录名（如 `'6533'`，**切勿复用旧目录**）
   - `chat` / `sidebar` / `timeline` / `store` / `react` 与 `hashes` 字典
2. **`localBindings(base)`**：
   - 确认 `react` chunk 中导出 Atom Registry（带 `.subscribe` / `.get`）的短名；
   - 分别确认投影、会话列表、项目和文件读取的导出。正式版 `0.1.18` 使用 `Nx.threadAtom`、`Px.environmentThreadsAtom`、`fx` 项目 Atom、`mx` 文件读取及 `Rx` 运行中任务保活。
   - 队列宿主使用目录、连接、项目和资源 Atom 观察 T3 Connect 环境。`readProjectFile` 通过宿主 RPC 组合超时与调用方取消信号。
3. **`adaptChat(src, slot)`**：
   - 核实 `threadAtom`、运行中任务集合、项目 Atom 和 Registry 的实际导出。
   - 核实 `work` 面板、`context` 趋势、主会话 TPS 栏与各分支的子 Agent 卡片。`0.1.18` 的只读时间轴与聊天视图共用 `ah` 卡片，聊天视图还包含后台任务回退、远端 Agent 行和工作流成员行。
   - `once()` 断言每个目标片段在原文件中**精确出现一次**，防止误替换。
4. **`adaptSidebar(src, slot)`**：
   - 核实会话行组件定义处的 `T3Status` 注入，以及 4 处状态/时间回退槽位。
   - 将 `surface:"queue"` 挂在根侧栏布局的同级，使队列横跨窗口。复用宿主路由参数转换和 `data-thread-item` 键，保留 macOS 窗口按钮的标题栏留白。
   - 仅在 `localStorage` 的 `t3c-queue-reserved` 为 `1` 时渲染启动占位，默认高度与两行队列一致。队列曾显示时记录该标记，刷新后在首份快照到达前保留占位。初始读取超时后释放占位。
5. **`adaptTimeline(src, slot)`**：
   - 核实时间轴组件定义处的 `T3Nav` / `T3Groups` 注入、嵌套工作组虚拟列表注册、`t3Entries` 透传、左侧留白 `gutter` 测量以及 `surface: "timeline"` 挂载点。`0.1.18` 的主列表与嵌套组均使用 `Vu`，跳转复用原生 minimap 回调。

---

## 4. 注册新适配器并更新测试引用

1. 在 `frontend.mjs` 中导入并注册新适配器。按完整版本号选择，保留 `6746` 作为现有测试的默认适配器。
2. 在 `test-compat.mjs` 添加该版本的模块图校验。构建时通过 `vm.SourceTextModule.link()` 校验所有静态内部导入的模块路径和命名导出。宿主 chunk 的声明用于链接测试，真实别名仍需对照归档核实。
3. 如果重新指定离线 UI 测试的目标版本，同步核对 `verify-ui.mjs` 中的适配器和宿主导出别名。
4. 核实宿主事件是否仍保持不可变更新特征。如果新版开始原地修改事件对象，同步复核 `monitor.mjs` 的增量比较逻辑。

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

首次生成在同一父目录暂存，校验通过后再移入正式目录。已有目录先发布新的哈希依赖，再原子替换 `assets/t3-plugins-v1.js`。新入口记录上一代依赖，保留两代可达的哈希文件后再删除孤儿模块。插件热更新通过插件入口切换版本，已打开的窗口在下次刷新时加载新入口。

### macOS `0.1.18` 正式版实机验收

1. 用 `npm run detect` 确认版本为 `0.1.18`、资源来自 `app.asar`、适配器为 `0118`。生成并校验 `0118/` 后，在 Beta 桌面端启用该目录。
2. 打开主会话和子 Agent，检查 TPS 栏、上下文趋势、会话状态、工作流成员行和执行时间轴。在已有折叠分组的会话中验证点击节点可展开并定位。
3. 在可读取 Moze 快照的环境中确认全宽队列与标题栏布局，刷新后检查占位高度及入场衔接。验证队列导航可以定位侧栏，随后在普通工作区确认队列区域静默隐藏。
4. 将生成目录复制到独立临时目录，在副本里破坏官方入口所引用的 `main-*.js`，再切换到该副本。确认出现 `#boot-error` 后自动恢复 Bundled Frontend。

---

## 附：交给 AI 辅助快速适配的提示词模板

如果在新机器上遇到较新的 T3 Code 版本，可以直接在 T3 Code 中打开本仓库并发送以下提示词让 Agent 完成适配与验证：

```text
请帮我把当前仓库 T3C-Metrics 适配到本机已安装的 T3 Code 版本。
请参考 docs/ADAPTING.md 与目标版本最接近的适配器：
1. 先运行 `npm run detect` 获取本机 T3 Code 的 resources 路径和完整版本号；
2. 从探测到的官方前端归档核实 5 个核心 chunk 的 SHA-256、原生导出和唯一锚点，新增独立适配器 adapters/<构建号>.mjs；
3. 在 frontend.mjs 注册新适配器，并补模块图兼容校验；
4. 依次运行 `npm run install-plugin`、`npm run verify`、`npm test`、`npm run test:ui:source` 和 `npm run test:ui`，确保全部通过后再告诉我新生成的目录路径。
```
