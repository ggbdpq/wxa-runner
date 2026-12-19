#!/usr/bin/env node

// 先于加载依赖检查：npm / npx 对 engines 只警告，低版本照样能启动，到用 fetch 等时才报看不懂的错
const requiredNode = Number(/\d+/.exec(require('../package.json').engines.node)[0]);
if (Number(process.versions.node.split('.')[0]) < requiredNode) {
  console.error(`wxa-runner 需要 Node.js ${requiredNode} 及以上，当前是 ${process.versions.node}。请先切换 Node.js 版本，如 nvm use 22`);
  process.exit(1);
}

const { Command, Option } = require('commander');
const chalk = require('chalk');
const path = require('path');
const { spawn } = require('child_process');

const program = new Command();

program
  .name('wxa-runner')
  .description('在浏览器中用官方基础库运行微信小程序')
  .version(require('../package.json').version);

program
  .command('dev [project-path...]')
  .description('启动开发服务器，多个项目目录在本机同一端口按 AppID 预览')
  .option('-c, --config <file>', '配置文件（默认使用当前目录下的 wxa.config.ts / .mts / .js / .mjs / .cjs），命令行参数优先')
  .option('-p, --port <port>', '端口号（省略时从 3000 顺延，指定端口被占用时启动失败）')
  .option('--host [host]', '监听地址，不带值时监听所有地址，局域网也能访问', 'localhost')
  .option('-b, --baselib <version>', '基础库版本（默认使用本机已安装的最新兼容版本）')
  .option('--setup <file>', '小程序启动前执行的 setup 文件（默认使用项目目录下的 wxa.setup.ts / .js / .mjs）')
  .option('--no-setup', '不执行 setup 文件')
  .option('--session [profile]', '使用用户级会话 Storage（位于 ~/.wxa-runner/storage/<appid>/<profile>.json，默认 default）')
  .option('--no-session', '禁用用户级会话 Storage（以干净访客态启动）')
  .option('--pull-devtools-storage', '启动前先从正在运行的微信开发者工具拉取 Storage 并保存到当前会话')
  .option('--no-watch', '不监听文件变化')
  .option('-o, --open', '启动后打开浏览器')
  .option('--forward-console', '浏览器里的 console.warn / console.error 也转发到终端（检测到编程助手时默认开启）')
  .option('--no-forward-console', '浏览器里的报错不转发到终端')
  .option('--devtools-login', '借本机微信开发者工具的登录态访问微信后台：真实的 code 和手机号、服务市场、插件')
  .option('--extension <module>', '加载开发服务器扩展（npm 包名或文件路径），可以写多次', (value, previous) => [...previous, value], [])
  // 改在配置文件里写 webViewWindow，下个版本移除
  .addOption(new Option('--webview-window').hideHelp())
  .action(async (projectPaths, options, command) => {
    const {
      DEFAULT_SESSION_PROFILE,
      DevServer,
      startProjects,
      MiniProgram,
      findConfigFile,
      loadConfigFile,
      pullDevtoolsStorage,
      writeSessionStorage
    } = require('@open-wxa/wxa-runner-core');

    try {
      const configFile = options.config ? path.resolve(options.config) : findConfigFile(process.cwd());
      if (options.config && !require('fs').existsSync(configFile)) throw new Error(`找不到配置文件：${configFile}`);
      const config = configFile ? await loadConfigFile(configFile, message => console.warn(chalk.yellow(message))) : {};
      // 命令行写了的参数优先，其次是配置文件，最后是命令行的默认值
      const option = (key, item) => command.getOptionValueSource(key) === 'cli' ? options[key] : item?.[key] ?? config[key] ?? options[key];

      const projects = projectPaths.length
        ? projectPaths.map(project => ({ project: path.resolve(project) }))
        : config.projects ?? (config.project ? [{ project: config.project }] : []);
      const multi = projects.length > 1;
      if (multi && typeof option('setup') === 'string') throw new Error('多项目请分别在 projects 中指定 setup，或使用各项目目录下的 wxa.setup 文件');
      if (multi && options.pullDevtoolsStorage) throw new Error('多项目请按项目执行 session pull，避免批量覆盖已有会话');
      if (!projects.length) throw new Error('缺少项目目录：写在命令行，如 wxa-runner dev .，或在配置文件 wxa.config.ts 里写 project');
      if (options.webviewWindow) console.warn(chalk.yellow('--webview-window 下个版本移除，请改在配置文件 wxa.config.ts 里写 webViewWindow: true'));

      const rawSession = option('session');
      const session = rawSession === false ? false : typeof rawSession === 'string' && rawSession ? rawSession : DEFAULT_SESSION_PROFILE;
      if (options.pullDevtoolsStorage) {
        if (session === false) throw new Error('--pull-devtools-storage 不能和 --no-session 同时使用');
        const project = new MiniProgram(projects[0].project);
        const pulled = await pullDevtoolsStorage(project.devtoolsProjectPath, console, { appid: project.runtimeAppid });
        const saved = writeSessionStorage(project.runtimeAppid, pulled, { profile: session, source: 'devtools' });
        console.log(chalk.green(`  已从开发者工具同步 ${saved.keys.length} 项 Storage → 会话 ${saved.profile}（${saved.file}）`));
      }

      const forward = await resolveForwardConsole(option('forwardConsole'));
      const port = option('port');
      const host = option('host');
      const serverOptions = [];
      for (const item of projects) {
        const resolvedProjectPath = item.project;
        const extensions = [];
        for (const [i, extension] of (config.extensions ?? []).entries()) {
          extensions.push(typeof extension === 'string'
            ? await loadExtension(extension, resolvedProjectPath, path.dirname(configFile))
            : checkExtension(typeof extension === 'function' ? extension() : extension, `配置文件 extensions 的第 ${i + 1} 项`));
        }
        for (const name of options.extension) extensions.push(await loadExtension(name, resolvedProjectPath));
        serverOptions.push({
          projectPath: resolvedProjectPath,
          extensions,
          port: port === undefined ? undefined : parseInt(port, 10),
          host: host === true ? '0.0.0.0' : host,
          baseLibVersion: option('baselib', item),
          setup: option('setup', item),
          session,
          watch: option('watch'),
          pageTransition: config.pageTransition,
          devtoolsLogin: option('devtoolsLogin'),
          forwardConsole: forward.mode,
          webViewWindow: options.webviewWindow || config.webViewWindow
        });
      }

      const preview = multi ? await startProjects(serverOptions) : new DevServer(serverOptions[0]);
      const url = multi ? preview.url : await preview.start();

      console.log('');
      console.log(chalk.green('  wxa-runner 已启动'));
      console.log(`  地址      ${chalk.cyan(url)}`);
      const networkUrls = preview.networkUrls ?? [];
      if (!multi && networkUrls.length === 0) {
        console.log(`  局域网    ${chalk.gray('加 --host 开放局域网访问')}`);
      }
      networkUrls.forEach((networkUrl, i) => console.log(`  ${i === 0 ? '局域网' : '      '}    ${chalk.cyan(networkUrl)}`));
      console.log(`  控制台    ${describeForwardConsole(forward)}`);
      if (configFile) console.log(`  配置      ${configFile}`);
      for (const server of multi ? preview.projects : [preview]) {
        if (multi) console.log(`  预览      ${chalk.cyan(server.url + '/')}`);
        server.extensionEntries.forEach(entry => console.log(`  ${bannerLabel(entry.label)}${chalk.cyan(server.url + entry.path)}`));
        console.log(`  项目      ${server.project.root}`);
        console.log(`  微信登录  ${server.project.runtimeAppid} · ${option('devtoolsLogin') ? '开发者工具（--devtools-login）' : '默认模拟 code，真实登录请加 --devtools-login'}`);
        if (server.project.activeExtJson()) {
          console.log(`  模式      ${chalk.cyan('三方平台代开发')}（ext.json，授权方 ${server.project.runtimeAppid}）`);
        }
        console.log(`  基础库    ${server.baseLib.version}${server.baseLib.source === 'bundled' ? '（内置）' : ''}`);
        if (server.setupFile) console.log(`  setup     ${server.setupFile}`);
        const sessionSummary = server.sessionSummary();
        if (sessionSummary) {
          console.log(`  会话      ${sessionSummary.profile}（${sessionSummary.keys} 项，${sessionSummary.file}）`);
        } else if (server.sessionProfile === null) {
          console.log(`  会话      ${chalk.gray('已禁用（--no-session）')}`);
        }
      }
      console.log('');

      // 有扩展页面时打开第一个：扩展页面通常把小程序嵌在里面
      if (option('open')) openBrowser(url + (preview.extensionEntries?.[0]?.path ?? ''));

      const shutdown = () => preview.close().then(() => process.exit(0));
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    } catch (error) {
      console.error(chalk.red('\n启动失败：'), error.message);
      process.exit(1);
    }
  });

// 查看器：把小程序打成 .wxapack，不带源码在浏览器里运行。实现在 @open-wxa/wxa-viewer 里，执行时才加载：
// wxa-runner 不依赖它，只用 dev 的人不会因此多装 esbuild-wasm 等依赖
const viewer = program
  .command('viewer')
  .description('查看器：把小程序打成 .wxapack，不带源码在浏览器里运行（需要 @open-wxa/wxa-viewer）');

viewer
  .command('pack <project-path>')
  .description('把小程序编译成 .wxapack 包')
  .option('-o, --out <file>', '输出文件（默认在当前目录按 appid 或项目目录名命名）')
  .option('-b, --baselib <version>', '基础库版本（默认使用本机已安装的最新兼容版本）')
  .option('--setup <file>', '打进包里的 setup 文件（默认使用项目目录下的 wxa.setup.ts / .js / .mjs）')
  .option('--no-setup', '不打包 setup 文件')
  .action(async (projectPath, options) => {
    try {
      const fs = require('fs');
      const { createPack } = loadViewer();
      const resolvedProjectPath = path.resolve(projectPath);
      const { bytes, manifest, warnings } = await createPack({
        projectPath: resolvedProjectPath,
        baseLibVersion: options.baselib,
        setup: options.setup,
        logger: { warn() {} }
      });
      const configFile = path.join(resolvedProjectPath, 'project.config.json');
      const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
      const output = path.resolve(options.out || `${config.appid || path.basename(resolvedProjectPath)}.wxapack`);
      fs.writeFileSync(output, bytes);

      console.log('');
      console.log(chalk.green('  wxapack 已生成'));
      console.log(`  包路径    ${chalk.cyan(output)}`);
      console.log(`  大小      ${(bytes.byteLength / 1024).toFixed(1)} KB（${bytes.byteLength} 字节）`);
      console.log(`  页面      ${manifest.build.pages.length}`);
      console.log(`  基础库    ${manifest.baseLib.version}`);
      warnings.forEach(warning => console.warn(chalk.yellow(`  警告      ${warning}`)));
      console.log('');
    } catch (error) {
      console.error(chalk.red('\n打包失败：'), error.message);
      process.exit(1);
    }
  });

viewer
  .command('preview [packs...]')
  .description('在本机打开查看器，打开时自动导入传入的包')
  .option('-p, --port <port>', '端口号（默认 3000，被占用时换用后面空闲的端口）')
  .option('--host [host]', '监听地址，不带值时监听所有地址，局域网也能访问', 'localhost')
  .option('-b, --baselib <version>', '基础库版本（默认使用本机已安装的最新兼容版本）')
  .option('-o, --open', '启动后打开浏览器')
  .action(async (packs, options) => {
    try {
      const { ViewerServer } = loadViewer();
      const server = new ViewerServer({
        packs: packs.map(file => path.resolve(file)),
        port: options.port === undefined ? undefined : parseInt(options.port, 10),
        host: options.host === true ? '0.0.0.0' : options.host,
        baseLibVersion: options.baselib
      });
      const url = await server.start();
      console.log('');
      console.log(chalk.green('  查看器已启动'));
      console.log(`  地址      ${chalk.cyan(url)}`);
      const networkUrls = server.networkUrls;
      if (!networkUrls.length) console.log(`  局域网    ${chalk.gray('加 --host 开放局域网访问')}`);
      networkUrls.forEach((networkUrl, i) => console.log(`  ${i === 0 ? '局域网' : '      '}    ${chalk.cyan(networkUrl)}`));
      console.log(`  基础库    ${server.baseLib.version}${server.baseLib.source === 'bundled' ? '（内置）' : ''}`);
      console.log('');
      if (options.open) openBrowser(url);
      const shutdown = () => server.close().then(() => process.exit(0));
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    } catch (error) {
      console.error(chalk.red('\n启动失败：'), error.message);
      process.exit(1);
    }
  });

viewer
  .command('export <out-dir>')
  .description('导出查看器：纯静态站点 site/，和转发 wx.request 的处理函数 proxy.mjs')
  .option('-b, --baselib <version>', '基础库版本（默认使用本机已安装的最新兼容版本）')
  .option('--force', '输出目录不为空时也写入，覆盖之前导出的文件')
  .option('--pack <file>', '默认包，可以写多次：浏览器里还没有项目时自动导入', (file, packs) => packs.concat(file), [])
  .action(async (outDir, options) => {
    try {
      const { exportViewer } = loadViewer();
      const output = exportViewer(outDir, { baseLibVersion: options.baselib, force: options.force, packs: options.pack });
      console.log('');
      console.log(chalk.green('  查看器已导出'));
      console.log(`  静态站点  ${chalk.cyan(path.join(output, 'site'))}`);
      options.pack.forEach((file, i) => console.log(`  ${i === 0 ? '默认包' : '      '}    ${path.basename(file)}`));
      console.log(`  请求转发  ${chalk.cyan(path.join(output, 'proxy.mjs'))}`);
      console.log('  下一步    把 site/ 交给任意静态托管；要转发 wx.request 时，把 /__wxa__/proxy/ 开头的请求交给 proxy.mjs');
      console.log('');
    } catch (error) {
      console.error(chalk.red('\n导出失败：'), error.message);
      process.exit(1);
    }
  });

/** @throws 没装 @open-wxa/wxa-viewer 时，消息里说明怎么装 */
function loadViewer() {
  try {
    return require('@open-wxa/wxa-viewer');
  } catch (error) {
    // 只处理查看器本身找不到；它内部依赖缺失等别的错误照常抛出
    if (error.code === 'MODULE_NOT_FOUND' && error.message.includes("'@open-wxa/wxa-viewer'")) {
      throw new Error('查看器命令需要 @open-wxa/wxa-viewer，请先安装：npm i -D @open-wxa/wxa-viewer');
    }
    throw error;
  }
}

const sessionCmd = program.command('session').description('管理用户级小程序 Storage 会话（~/.wxa-runner/storage/<appid>/）');

sessionCmd
  .command('pull [project-path]')
  .description('通过自动化接口从微信开发者工具拉取当前项目 Storage 并保存为会话')
  .option('--profile <name>', '会话名（默认 default）', 'default')
  .action(async (projectPath = '.', options) => {
    const { MiniProgram, pullDevtoolsStorage, writeSessionStorage } = require('@open-wxa/wxa-runner-core');
    try {
      const project = new MiniProgram(path.resolve(projectPath));
      const storage = await pullDevtoolsStorage(project.devtoolsProjectPath, console, { appid: project.runtimeAppid });
      const saved = writeSessionStorage(project.runtimeAppid, storage, { profile: options.profile, source: 'devtools' });
      console.log(`${chalk.green('✓')} 已保存 ${saved.keys.length} 项 Storage（appid: ${project.runtimeAppid}，会话: ${saved.profile}）`);
      console.log(`  路径  ${chalk.cyan(saved.file)}`);
      if (saved.keys.length) console.log(`  键名  ${saved.keys.join(', ')}`);
    } catch (error) {
      console.error(chalk.red('\n拉取失败：'), error.message);
      process.exit(1);
    }
  });

sessionCmd
  .command('list [project-path]')
  .description('列出当前项目已保存的会话（不输出键值）')
  .action((projectPath = '.') => {
    const { MiniProgram, listSessionProfiles } = require('@open-wxa/wxa-runner-core');
    try {
      const project = new MiniProgram(path.resolve(projectPath));
      const profiles = listSessionProfiles(project.runtimeAppid);
      if (profiles.length === 0) {
        console.log(chalk.gray(`appid ${project.runtimeAppid} 尚未保存会话`));
        return;
      }
      for (const item of profiles) {
        const meta = [item.source, item.updatedAt].filter(Boolean).join(' · ');
        console.log(`  ${chalk.cyan(item.profile)}  ${item.keys} 项${meta ? chalk.gray(` (${meta})`) : ''}`);
      }
    } catch (error) {
      console.error(chalk.red('\n读取失败：'), error.message);
      process.exit(1);
    }
  });

sessionCmd
  .command('import <json-file> [project-path]')
  .description('从本地 JSON 文件导入 Storage 会话（适合 CI 或无开发者工具环境）')
  .option('--profile <name>', '会话名（默认 default）', 'default')
  .action((jsonFile, projectPath = '.', options) => {
    const fs = require('fs');
    const { MiniProgram, writeSessionStorage } = require('@open-wxa/wxa-runner-core');
    try {
      const project = new MiniProgram(path.resolve(projectPath));
      const parsed = JSON.parse(fs.readFileSync(path.resolve(jsonFile), 'utf8'));
      const storage = parsed && typeof parsed === 'object' && parsed.storage && typeof parsed.storage === 'object' && !Array.isArray(parsed.storage)
        ? parsed.storage
        : parsed;
      const saved = writeSessionStorage(project.runtimeAppid, storage, { profile: options.profile, source: 'import' });
      console.log(`${chalk.green('✓')} 已导入 ${saved.keys.length} 项 Storage → ${chalk.cyan(saved.file)}`);
    } catch (error) {
      console.error(chalk.red('\n导入失败：'), error.message);
      process.exit(1);
    }
  });

sessionCmd
  .command('clear [project-path]')
  .description('删除当前项目指定的会话')
  .option('--profile <name>', '会话名（默认 default）', 'default')
  .action((projectPath = '.', options) => {
    const { MiniProgram, clearSessionStorage } = require('@open-wxa/wxa-runner-core');
    try {
      const project = new MiniProgram(path.resolve(projectPath));
      const removed = clearSessionStorage(project.runtimeAppid, options.profile);
      console.log(removed ? `${chalk.green('✓')} 已清除会话 ${options.profile}（appid: ${project.runtimeAppid}）` : chalk.gray(`会话 ${options.profile} 不存在`));
    } catch (error) {
      console.error(chalk.red('\n清除失败：'), error.message);
      process.exit(1);
    }
  });

const baselib = program.command('baselib').description('管理官方基础库');

baselib
  .command('list')
  .description('列出可用的基础库：本机微信开发者工具已下载的和内置的')
  .action(() => {
    const { listBaseLibs, MAX_COMPATIBLE_VERSION } = require('@open-wxa/wxa-runner-extractor');
    const libs = listBaseLibs();
    if (libs.length === 0) {
      console.log(chalk.yellow('没有找到基础库，请先安装并打开一次微信开发者工具，或重新安装依赖以安装内置基础库'));
      return;
    }
    const defaultLib = libs.find(lib => lib.compatible);
    for (const lib of libs) {
      const source = lib.source === 'bundled' ? chalk.cyan(' (内置)') : '';
      const mark = lib === defaultLib ? chalk.green(' (默认)') : lib.compatible ? '' : chalk.gray(` (> ${MAX_COMPATIBLE_VERSION}，暂不支持)`);
      console.log(`  ${lib.version}${source}${mark}`);
    }
  });

baselib
  .command('extract [version]')
  .description('解包基础库到缓存目录（dev 命令会自动执行；内置基础库无需解包，直接输出所在目录）')
  .action(version => {
    const { resolveBaseLib } = require('@open-wxa/wxa-runner-extractor');
    try {
      const lib = resolveBaseLib({ version });
      console.log(`${chalk.green('✓')} 基础库 ${lib.version} → ${lib.dir}`);
    } catch (error) {
      console.error(chalk.red(error.message));
      process.exit(1);
    }
  });

/**
 * 加载 --extension 或配置文件 extensions 里写的扩展。扩展装在用户项目里，从 wxa-runner 自己的安装位置不一定找得到（如 pnpm 不提升依赖时），
 * 所以依次从配置文件所在目录、项目目录、当前目录、wxa-runner 自身查找。CommonJS 和 ES 模块都可以，
 * 默认导出可以是扩展对象，也可以是不带参数调用后返回扩展的函数
 * @param configDir 扩展写在配置文件里时，配置文件所在目录
 */
async function loadExtension(name, projectPath, configDir) {
  const { createRequire } = require('module');
  const { pathToFileURL } = require('url');
  const request = name.startsWith('.') ? path.resolve(name) : name;
  let resolved = null;
  const dirs = [configDir, projectPath, process.cwd()].filter(Boolean);
  for (const base of [...dirs.map(dir => path.join(dir, 'package.json')), __filename]) {
    try {
      resolved = createRequire(base).resolve(request);
      break;
    } catch (error) {
      if (error.code === 'MODULE_NOT_FOUND') continue;
      // 装了但解析不出入口，如 exports 只给了 import 条件：按 require 的规则解析，找不到可用的入口
      throw new Error(`扩展 ${name} 加载失败：${error.message.split('\n')[0]}。package.json 的 exports 要提供 require 或 default 条件`);
    }
  }
  if (!resolved) {
    console.error(chalk.red(`\n找不到扩展 ${name}：`), chalk.cyan(`npm i -D ${name}`));
    process.exit(1);
  }
  // 用 import() 而不是 require()：Node.js 22.12 之前 require() 不能加载 ES 模块，之后也不能加载带顶层 await 的。
  // import() 拿到的 default 对 CommonJS 是 module.exports，所以 exports.default 还要再取一层
  const exported = (await import(pathToFileURL(resolved).href)).default;
  const candidate = exported?.default ?? exported;
  return checkExtension(typeof candidate === 'function' ? candidate() : candidate, name, '默认导出要有 name 和 setup()，或是返回这样的对象的函数');
}

/** @throws 不是 { name, setup() } 形状时，消息里带上 requirement */
function checkExtension(extension, name, requirement = '要有 name 和 setup()，或是返回这样的对象的函数') {
  if (!extension || typeof extension.name !== 'string' || typeof extension.setup !== 'function') {
    throw new Error(`${name} 不是 wxa-runner 的扩展：${requirement}`);
  }
  return extension;
}

/** 启动信息左列的标签补到 10 列宽，与「地址      」对齐；中文字符占两列 */
function bannerLabel(label) {
  const width = [...label].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
  return label + ' '.repeat(Math.max(10 - width, 2));
}

/**
 * 没指定 --forward-console / --no-forward-console 时：编程助手自己启动开发服务器时只看得到终端，
 * console.warn / console.error 也转发；人在自己的终端里启动时用浏览器的开发者工具看，只转发报错
 */
async function resolveForwardConsole(option) {
  if (option === false) return { mode: false };
  if (option === true) return { mode: 'all' };
  const { determineAgent } = require('@vercel/detect-agent');
  const { isAgent, agent } = await determineAgent();
  return isAgent ? { mode: 'all', agent: agent.name } : { mode: 'errors' };
}

function describeForwardConsole({ mode, agent }) {
  if (!mode) return chalk.gray('不转发浏览器里的报错');
  if (mode === 'errors') return `转发报错到终端${chalk.gray('，加 --forward-console 再转发 console.warn / console.error')}`;
  return `转发报错和 console.warn / console.error 到终端${agent ? chalk.gray(`（检测到编程助手 ${agent}）`) : ''}`;
}

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(command, args, { stdio: 'ignore', detached: true }).unref();
}

program.parse();
