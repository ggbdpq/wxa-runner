---
description: wxa-runner 命令行：dev 启动开发服务器的选项（端口、局域网访问、基础库版本、setup、报错转发到终端、借用开发者工具登录态）和配置文件 wxa.config.ts，baselib 管理基础库，viewer 打包和部署查看器，以及 WXA_BASELIB 等环境变量。
---

# 命令与环境变量

| 命令 | 作用 |
| --- | --- |
| [`wxa-runner dev <项目目录>`](#wxa-runner-dev) | 启动开发服务器，在浏览器里运行小程序，改动后热更新 |
| [`wxa-runner baselib list`](#wxa-runner-baselib) | 列出可用的基础库及兼容性 |
| [`wxa-runner baselib extract [版本]`](#wxa-runner-baselib) | 解包基础库（`dev` 会自动执行） |
| [`wxa-runner viewer pack` / `preview` / `export`](./viewer.md#命令) | 打包成 `.wxapack`、在本机打开查看器、导出查看器站点，见[查看器](./viewer.md)（目前只能在仓库里用） |

没装成开发依赖时在前面加 `npx`，如 `npx wxa-runner dev .`。

## wxa-runner dev

```bash
wxa-runner dev [项目目录...] [选项]
```

`[项目目录]` 是小程序目录：原生项目的 `project.config.json` 所在目录，或 uni-app、Taro 等框架编译出的 `mp-weixin` 目录。[配置文件](#配置文件)里写了 `project` 时可以不写。

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| `-c, --config <文件>` | 自动查找 | [配置文件](#配置文件)，路径相对当前目录。不指定时使用当前目录下的 `wxa.config.ts` / `.mts` / `.js` / `.mjs` / `.cjs` |
| `-p, --port <端口>` | `3000` | 省略时从 3000 顺延。显式指定的端口被占用时启动失败 |
| `--host [地址]` | `localhost` | 只写 `--host` 时开放局域网预览。[会话文件访问需单独授权](#局域网预览与会话授权) |
| `-b, --baselib <版本>` | 最新的兼容版本 | 基础库版本，见 [wxa-runner baselib](#wxa-runner-baselib) |
| `--setup <文件>` | 自动查找 | 小程序启动前执行的 [setup 文件](./setup.md)，路径相对当前目录。不指定时使用项目目录下的 `wxa.setup.ts` / `.js` / `.mjs` |
| `--no-setup` | | 不执行 setup 文件 |
| `--session [profile]` | `default` | 按运行时 AppID 读取[会话文件](#会话文件) |
| `--no-session` | | 关闭会话文件注入和保存，保留浏览器已有的 Storage |
| `--pull-devtools-storage` | | 单项目启动前从开发者工具覆盖当前会话的 Storage |
| `--no-watch` | | 不监听文件变化、不热更新，运行环境与真机一致。跑测试时用 |
| `-o, --open` | | 启动后打开浏览器 |
| `--forward-console` | 检测到编程助手时开启 | `console.warn` / `console.error` 也转发到终端，见[报错转发到终端](#报错转发到终端) |
| `--no-forward-console` | | 报错不转发到终端 |
| `--devtools-login` | | 借本机开发者工具的登录态访问微信后台：真实的 `wx.login` code 和手机号、服务市场 `wx.serviceMarket`、插件，见[借用开发者工具登录态](./devtools-login.md) |
| `--extension <模块>` | | 加载开发服务器扩展，npm 包名或文件路径，可以写多次。从项目目录、当前目录依次查找，扩展提供的页面打印在启动信息里，`--open` 时打开第一个。如元素检查器：`--extension @open-wxa/wxa-inspector`（先 `npm i -D @open-wxa/wxa-inspector`） |

常见用法：

```bash
# 原生小程序，启动后打开浏览器
wxa-runner dev . --open

# uni-app：先运行 uni-app 的监听构建，再启动编译产物；setup 文件放在源码目录（用 Vite 插件时不用手动启动）
wxa-runner dev ./dist/dev/mp-weixin --setup ./wxa.setup.ts

# 用指定的基础库版本
wxa-runner dev . --baselib 3.5.8

# 给测试用：不热更新，端口固定
wxa-runner dev . --no-watch --port 3000

# 单项目局域网预览，不加载会话文件和 setup
wxa-runner dev . --host 0.0.0.0 --port 3000 --no-session --no-setup --no-forward-console
```

### 本机同时预览多个项目

以下是本机 fork 的用法。没有把 fork 安装到 PATH 时，在 fork 根目录运行本地入口。框架项目先构建，核对每个 `dist/app.json` 里的页面路径和 `dist/project.config.json` 里的 AppID。

```bash
# 单项目仍可在业务仓目录执行 wxa-runner dev dist/ --port 3000
node packages/cli/bin/wxa-runner.js dev ../first/dist ../second/dist --port 3000 --host localhost --devtools-login
```

打开项目选择页 `http://localhost:3000/`，按目录名和 AppID 选择项目。也能直接打开 `http://<appid>.localhost:3000/?path=pages/detail/index&id=1`，把 `<appid>` 换成终端打印的 AppID。选择页上的 `?path=` 和页面参数也会传给选中的项目。刷新保留域名和参数，路径不存在时沿用单项目的默认入口。切换项目时回到选择页，也可以同时打开两个标签页。

- 多项目仅监听 `127.0.0.1`。用能将 `*.localhost` 解析到回环地址的浏览器，本机用 Chrome 验证。缺少 AppID、使用游客 AppID 或重复登记同一 AppID 时启动失败。改了 AppID 后重新启动。
- 一个端口按请求的 Host 把 HTTP 和 WebSocket 交给各自的 `DevServer`。每个项目保留自己的构建器、基础库、setup、文件监听、浏览器存储和开发者工具连接。共享一个可切换的 `MiniProgram` 会让已有标签页的后续请求和热更新跟着切换。
- `--devtools-login` 对所有项目生效，具体要求见[开发者工具登录](./devtools-login.md)。省略时默认模拟登录。`--no-session` 只关闭会话文件注入和保存，浏览器已存的数据仍在。
- 各项目自动查找自己目录里的 `wxa.setup.*`。需要不同文件或基础库时，在业务仓外放一份配置，用 `wxa-runner dev -c ./wxa.config.mjs` 启动。多项目不能共用一个顶层 `--setup <文件>`。`--no-setup` 和命令行的 `--baselib` 对所有项目生效。

```js
// wxa.config.mjs，路径相对这个文件
export default {
  port: 3000,
  devtoolsLogin: true,
  projects: [
    { project: './first/dist', baselib: '3.7.0', setup: './first.setup.js' },
    { project: './second/dist', setup: false }
  ]
};
```

### 会话文件

默认使用 `~/.wxa-runner/storage/<appid>/default.json`。启用会话文件且浏览器有权读取时，启动时先恢复已有会话，再执行 setup 和 `App.onLaunch`。未授权的局域网客户端访问会话接口会收到 `403`，页面跳过会话恢复，仍可继续启动。

各项目单独运行下面的命令，`pull` 会覆盖指定项目、指定 profile 的会话文件。多项目启动不批量拉取。

```bash
wxa-runner session list ./dist
wxa-runner session pull ./dist --profile local
wxa-runner dev ./dist --session local --devtools-login
```

`session pull` 从对应项目的开发者工具窗口复制 Storage。它不会调用 `wx.login`，也不会刷新业务登录态。会话文件可能包含敏感数据，请留在本机，不要放进仓库。

### 局域网预览与会话授权

本机 fork 开放 `--host 0.0.0.0` 后，同一 Runner 单实例单端口即可同时服务本机开发（`http://127.0.0.1:3000/`）与多名局域网同事（`http://<开发机IPv4>:3000/`）。每位同事的浏览器拥有独立的 `localStorage`、页面栈和文件会话，并发操作互相隔离，并同步接收 WXSS/WXML/JS 热更新。

#### 1. 仅开放页面预览（访客态）

保持 `WXA_SESSION_LAN_IP` 未设置，在已编译的小程序目录运行：

```bash
wxa-runner dev . --host 0.0.0.0 --port 3000 --no-session --no-setup --no-forward-console
```

假设开发机的内网 IPv4 是 `192.168.1.10`，同事在同一内网浏览器打开 `http://192.168.1.10:3000/` 即可。Windows 上用 `ipconfig` 查看当前以太网或 Wi-Fi 地址。多项目模式仅监听本机。演示结束按 `Ctrl+C` 停止 Runner。

#### 2. 多人真实联调（从零到一，本机与局域网共用一端口）

`/__wxa__/api/*`（`--devtools-login`）始终仅限本机回环访问，不能放开给局域网；未授权 `/__wxa__/session` 的局域网客户端会自动跳过会话预置并隐藏工具栏「存会话」按钮。若同事需要在局域网走测试环境的真实登录业务，按以下 4 步配合 `local/` 私有 setup 文件完成：

1. **编写本机私有 setup 文件**（放在仓库 `local/` 目录下，已在 `.gitignore` 忽略，避免提交内部地址）：按 `location.hostname` 区分本机与局域网——本机回环直接返回（保留 `--devtools-login` 微信快捷登录），局域网自动预置测试环境并适配非微信登录方式（如手机号验证码登录，由后端为每位同事签发独立 Token）。

```ts
// local/lan.setup.ts（示例模板，按项目实际登录接口调整）
import { defineSetup } from '@open-wxa/wxa-runner-core/setup';

const isLoopback = (host: string) =>
  host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');

export default defineSetup(() => ({
  run(wxa) {
    if (isLoopback(location.hostname)) return;
    // 1. 按需预置测试环境标识（不要覆盖已有的登录凭证）
    // 2. 屏蔽仅本机可用的微信快捷登录，改走测试环境手机号/账号登录
    // 3. 如非微信登录接口携带了占位 wxCode，可用 wxa.route + wxa.fetch 去掉 wxCode 后透传真实测试环境
  }
}));
```

2. **保留业务编译监听**：先确认小程序自身的编译监听（如 Taro / uni-app watch）仍在运行并更新产物目录。
3. **启动单个 Runner**：在项目目录同时开启 `--host 0.0.0.0`、`--devtools-login` 和 `--setup`：

```powershell
node <wxa-runner路径>\packages\cli\bin\wxa-runner.js dev . --host 0.0.0.0 --port 3000 --devtools-login --no-forward-console --setup <wxa-runner路径>\local\lan.setup.ts
```

4. **分享与验收**：
   - 自己继续访问 `http://127.0.0.1:3000/`（本机微信快捷登录与「存会话」均不受影响）。
   - 同事浏览器直接打开 `http://<开发机IPv4>:3000/`（支持 `?path=...` 直达指定页面），用各自测试账号登录后 Token 保存在各自浏览器本地，刷新不丢态，也不共享开发者本人的登录态。
   - 联调结束按 `Ctrl+C` 停服，或去掉 `--host 0.0.0.0` 与 `--setup` 即可立即撤销局域网访问。

#### 3. 临时共享单台设备的测试 Storage（可选）

默认只有本机通过回环地址能访问 `/__wxa__/session`。仅当确实要把某份非敏感测试 Storage 临时共享给**一台**内网设备时，才在启动 Runner 的终端设置**同事设备的内网 IPv4**，并单独使用 `demo` 会话：

```powershell
$env:WXA_SESSION_LAN_IP = '192.168.1.20'
wxa-runner dev . --host 0.0.0.0 --port 3000 --session demo --no-setup --no-forward-console
```

同事仍打开 `http://192.168.1.10:3000/`。`--no-session` 会关闭会话接口，即使设置了变量也无法访问。

- 变量只接受一个 `10.0.0.0/8`、`172.16.0.0/12` 或 `192.168.0.0/16` 范围内的 IPv4 地址。填入网段、列表、`0.0.0.0` 或公网地址都不会授权。
- 用开发机的内网 IPv4 和实际端口直接访问。服务端按连接来源判断，不采信代理转发头。`Host` 必须匹配服务端地址和端口，若有 `Origin`，必须与该 HTTP 地址同源。
- 授权允许对当前会话的 `/__wxa__/session` **读取、覆盖和删除**。它不限制谁能看页面，也不开放仅限本机的[开发者工具登录接口](./devtools-login.md)。未授权的局域网设备会自动隐藏工具栏「存会话」按钮。
- HTTP 明文传输，IP 可能被重新分配。仅在可信内网临时使用，避免共享个人登录态或生产数据。要从空白浏览器状态开始，请用新的隐私窗口。

**取消授权**时，先按 Ctrl+C 停止 Runner，在同一 PowerShell 窗口清除变量，再按需重启。只改变量不会影响已运行的进程。

```powershell
Remove-Item -LiteralPath Env:WXA_SESSION_LAN_IP -ErrorAction SilentlyContinue
wxa-runner dev . --host 127.0.0.1 --port 3000
```

使用 Windows CMD 时，设置和清除变量分别用 `set "WXA_SESSION_LAN_IP=192.168.1.20"` 和 `set "WXA_SESSION_LAN_IP="`。若仍需共享页面，清除变量后重新运行带 `--no-session` 的预览命令。撤销不会删除客户端已保存的数据，也不会使业务登录态失效。

### 配置文件

项目里长期不变的参数写在当前目录的 `wxa.config.ts`（也可以是 `.mts` / `.js` / `.mjs` / `.cjs`）里，默认导出一个普通对象，不用引入 wxa-runner：

```ts
// wxa.config.ts
export default {
  project: './dist/dev/mp-weixin',
  setup: './wxa.setup.ts',
  port: 3000,
  devtoolsLogin: true,
  webViewWindow: true,
  extensions: ['@open-wxa/wxa-inspector']
};
```

写了之后只要 `wxa-runner dev`。命令行写了的同名参数优先，如 `wxa-runner dev --port 4000`。路径都相对配置文件所在目录，用 `-c` 指定其他位置的配置文件。

| 配置项 | 对应的命令行参数 | 作用 |
| --- | --- | --- |
| `project` | `[项目目录]` | 小程序目录 |
| `projects` | `[项目目录...]` | [多项目列表](#本机同时预览多个项目)，与 `project` 二选一。命令行给出目录时使用命令行的列表 |
| `session` | `--session` / `--no-session` | 会话名，`false` 时禁用 |
| `port` | `--port` | 端口号 |
| `host` | `--host` | 监听地址，`true` 时开放局域网访问 |
| `open` | `--open` | 启动后打开浏览器 |
| `baselib` | `--baselib` | 基础库版本 |
| `watch` | `--no-watch` | `false` 时不监听文件变化 |
| `setup` | `--setup` / `--no-setup` | setup 文件，`false` 时不执行 |
| `devtoolsLogin` | `--devtools-login` | [借用开发者工具登录态](./devtools-login.md) |
| `forwardConsole` | `--forward-console` / `--no-forward-console` | `true` 时 `console.warn` / `console.error` 也转发到终端，`false` 时报错也不转发 |
| `extensions` | `--extension` | 开发服务器扩展：npm 包名、文件路径，或 import 进来的扩展（扩展对象，或不带参数调用后返回扩展的函数）。排在命令行的 `--extension` 之前 |
| `webViewWindow` | 无 | web-view 的网页在新窗口打开，不再嵌在模拟器里。网页和模拟器（localhost）不是同一个站点时，网页的 Cookie 也能正常使用，见 [web-view 的 Cookie](./features.md#web-view-的-cookie)。命令行的 `--webview-window` 下个版本移除 |
| `pageTransition` | 无 | 实验性：`wx.navigateTo` 时新页从右侧滑入，`wx.navigateBack` 时退出页向右滑出。目前只有页面内容滑动，导航栏和 tabBar 不跟随，在路由切换时直接换成新页面的样子。实际播放动画时，`success` 会在约 300 ms 的转场结束、页面恢复交互后触发。尊重浏览器的「减少动态效果」设置 |

要类型提示时加上只有类型的引用，运行时不会加载 wxa-runner，用 npx 运行时也能用：

```ts
import type { WxaConfig } from 'wxa-runner';

export default {
  port: 3000
} satisfies WxaConfig;
```

Playwright 不读配置文件，开发服务器的参数写在 `playwright.config.ts` 的 `wxaServerOptions` 里，见[测试](./testing.md)。

地址带上 `?path=` 直接打开指定页面，其余参数作为页面参数：`http://localhost:3000/?path=pages/detail/detail&id=1`。

### 报错转发到终端

页面里的报错默认打印到终端，栈只留业务代码：

```
[wxa-runner] 逻辑层（pages/index/index）报错：Cannot read properties of undefined (reading 'name')
    at bo.loadList (pages/index/index.js:9:23)
```

逻辑层在首页创建前出错时（`onLaunch` 里，或启动阶段的接口回调里），报错后附一行提示：`出错时首页还没创建，getCurrentPages() 返回的是空数组`。setup 拦截的请求立即返回，回调比真机更容易早于首页执行；需要模拟网络耗时就给拦截规则加 `delay`。

在编程助手（Claude Code、Codex、Cursor 等）里启动时，`console.warn` / `console.error` 也会转发。

## wxa-runner baselib

| 命令 | 作用 |
| --- | --- |
| `wxa-runner baselib list` | 列出可用的基础库：本机开发者工具下载过的和内置的，标出默认使用的版本 |
| `wxa-runner baselib extract [版本]` | 解包基础库到 `~/.wxa-runner/baselib`，输出所在目录。内置基础库不用解包，直接输出所在目录 |

基础库的来源和版本：

- 本机微信开发者工具下载过的版本优先；没有时用随依赖安装的内置基础库 3.7.0（[wxa-baselib](https://github.com/open-wxa/wxa-baselib)）
- 不指定版本时选最新的兼容版本（≤ 3.7.0）
- 3.7.1 起的版本要用 `--baselib` 或 `WXA_BASELIB` 指定，启动时提示超出已验证的范围；内置基础库只有 3.7.0，新版本要先在开发者工具里下载

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `WXA_SESSION_LAN_IP` | 默认仅本机可访问会话文件。填写一台客户端的内网 IPv4，见[局域网预览与会话授权](#局域网预览与会话授权) |
| `WXA_BASELIB` | 没有用 `--baselib` 指定时使用的基础库版本 |
| `WXA_DEVTOOLS_PATH` | 开发者工具不在默认位置时，指定安装目录（如 macOS 上的 `.app` 目录），新旧版本都可以 |
| `WXA_VENDOR_DIR` | 指定基础库目录（开发者工具的 `WeappVendor`） |
| `WXA_WCC` / `WXA_WCSC` | 直接指定 WXML / WXSS 编译器，优先于开发者工具和 miniprogram-compiler |
| `WECHAT_DEV_TICKET` | `--devtools-login` 使用的开发者 ticket，优先于开发者工具的登录态 |
| `WECHAT_DEVTOOLS_CLI_TOKEN` | 开发者工具设置了「CLI 访问令牌」时设成它：`--devtools-login` 调用的开发者工具命令行从这里读取令牌 |
| `WXA_*` | 所有 `WXA_` 开头的变量都传给 setup 文件，见 [setup 的环境变量](./setup.md#不把-token-写死在文件里) |
