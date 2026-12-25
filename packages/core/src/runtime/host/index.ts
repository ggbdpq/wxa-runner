/**
 * 宿主页面入口（打包为 /__wxa__/runtime/host.js）
 */

import type { AppInfo } from '../types';
import type { ConsoleReport } from './ConsoleForwarder';
import { decodeStorageValue, encodeStorageValue } from './api/storage';
import { Host, LaunchTarget } from './Host';
import { applyHotUpdate, HotUpdate } from './hmr';
import { PageStackRestore } from './pageStackRestore';
import { applySetup, formatSetupSummary } from './setup';
import { installTestApi, WxaTestApi } from './testApi';
import { PhoneShell } from './ui/PhoneShell';

async function main() {
  const root = document.getElementById('wxa-root')!;
  const info: AppInfo = await (await fetch('/__wxa__/app-info.json')).json();
  const restore = new PageStackRestore(info.appid);

  const sendReport = info.liveReload === false ? () => undefined : connectDevServer(restore);

  if (info.buildError) {
    new PhoneShell(root, info.device).showError(`编译失败\n\n${info.buildError}`);
    return;
  }

  // 测试工具可以在页面脚本之前用 __wxa_webview_window__ 只为这次打开开启新窗口模式
  if (window.__wxa_webview_window__ === true) info.webViewWindow = true;
  const host = new Host(info, root, sendReport);
  (window as any).__wxaHost = host;

  let markReady!: () => void;
  const ready = new Promise<void>(resolve => {
    markReady = resolve;
  });
  const testApi = installTestApi(host, ready);

  const sessionAllowed = info.session ? await applySessionStorage(host, info.session) : false;
  if (info.session && sessionAllowed && info.liveReload !== false) {
    host.shell.enableSaveSession(() => saveSessionStorage(host, info.session!.profile));
  }
  if (info.setup && !(await runSetup(host, info.setup))) return;
  if (!(await runBeforeLaunch(host, testApi))) return;
  await host.start(restore.launchTarget(info.pages, launchTarget(info)));
  await restore.reopen(host);
  markReady();
}

/**
 * 在 setup 和逻辑层创建前注入用户级会话 Storage（~/.wxa-runner/storage/<appid>/<profile>.json）。
 * 默认仅限本机，未通过 WXA_SESSION_LAN_IP 授权的局域网请求收到 403 时跳过预置并隐藏「存会话」按钮。
 */
async function applySessionStorage(host: Host, session: NonNullable<AppInfo['session']>): Promise<boolean> {
  try {
    const res = await fetch('/__wxa__/session');
    if (!res.ok) return false;
    const payload = await res.json();
    const storage = payload?.storage;
    if (!storage || typeof storage !== 'object' || Array.isArray(storage)) return true;
    const keys: string[] = [];
    for (const [key, value] of Object.entries(storage)) {
      try {
        const encoded = encodeStorageValue(value);
        host.storage.set('s0', key, encoded.data, encoded.dataType);
        keys.push(key);
      } catch (error) {
        console.warn(`[wxa-runner] 跳过无法写入的会话键 ${key}：${(error as Error).message}`);
      }
    }
    if (keys.length) console.info(`[wxa-runner] 会话 ${session.profile} 已预置 ${keys.length} 项 Storage（${keys.join(', ')}）`);
    return true;
  } catch (error) {
    console.warn('[wxa-runner] 读取会话 Storage 失败，跳过预置', error);
    return false;
  }
}

async function saveSessionStorage(host: Host, profile: string): Promise<void> {
  const storage: Record<string, unknown> = {};
  for (const key of host.storage.keys('s0')) {
    const item = host.storage.get('s0', key);
    if (item) storage[key] = decodeStorageValue(item);
  }
  const res = await fetch('/__wxa__/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storage })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    host.shell.showNotice('保存会话失败', body.error || `HTTP ${res.status}`);
    return;
  }
  host.shell.showNotice('会话已保存', `已保存 ${Array.isArray(body.keys) ? body.keys.length : Object.keys(storage).length} 项 Storage 到会话 ${profile}`);
}

/**
 * 在逻辑层创建前执行 setup；失败时显示错误并返回 false——带着一半的预置状态启动，
 * 小程序的表现会让人误以为是业务代码的问题
 */
async function runSetup(host: Host, setup: NonNullable<AppInfo['setup']>): Promise<boolean> {
  try {
    if (setup.error) throw new Error(setup.error);
    // 地址是变量：esbuild 不会尝试在打包时解析它
    const url = '/__wxa__/setup.js';
    const module = await import(url);
    console.info(formatSetupSummary(await applySetup(module.default, host, setup.env)));
    return true;
  } catch (error) {
    console.error('[wxa-runner] setup 执行失败', error);
    host.shell.showError(`setup 执行失败\n\n${(error as Error).message}`);
    return false;
  }
}

/**
 * 执行测试工具在页面脚本之前定义的 window.__wxa_before_launch__。排在 setup 之后，
 * 这里声明的 mock 覆盖 setup 的同名 mock；失败时同 setup，显示错误、不启动小程序
 */
async function runBeforeLaunch(host: Host, testApi: WxaTestApi): Promise<boolean> {
  const hook = window.__wxa_before_launch__;
  if (typeof hook !== 'function') return true;
  try {
    await hook(testApi);
    return true;
  } catch (error) {
    console.error('[wxa-runner] __wxa_before_launch__ 执行失败', error);
    host.shell.showError(`启动前的测试准备（__wxa_before_launch__）执行失败\n\n${(error as Error).message}`);
    return false;
  }
}

/** ?path=pages/detail/detail&id=1 可以直接打开指定页面 */
function launchTarget(info: AppInfo): LaunchTarget {
  const params = new URLSearchParams(location.search);
  const path = (params.get('path') || '').replace(/^\//, '').replace(/\.html$/, '');
  params.delete('path');
  if (path && info.pages.includes(path)) {
    return { path, query: Object.fromEntries(params) };
  }
  const entry = String(info.wxConfig.entryPagePath || info.pages[0]).replace(/\.html$/, '');
  return { path: entry, query: {} };
}

/** 文件变化后热更新或整页刷新；编译出错时显示错误。返回把报错发给开发服务器的函数 */
function connectDevServer(restore: PageStackRestore): (report: ConsoleReport) => void {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${protocol}//${location.host}/__wxa__/ws`);
  // 连续保存时按顺序应用
  let hotChain = Promise.resolve();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === 'reload') restore.reload(currentHost());
    if (message.type === 'hot') hotChain = hotChain.then(() => hotUpdate(message, restore));
    if (message.type === 'error') {
      const host = currentHost();
      if (host) host.shell.showError(`编译失败\n\n${message.message}`);
      else restore.reload(host);
    }
  };
  // 连上之前的报错（如启动时 app.js 出错）先存着
  const pending: string[] = [];
  socket.onopen = () => pending.splice(0).forEach(data => socket.send(data));
  return report => {
    const data = JSON.stringify(report);
    if (socket.readyState === WebSocket.OPEN) socket.send(data);
    else if (socket.readyState === WebSocket.CONNECTING) pending.push(data);
  };
}

function currentHost(): Host | undefined {
  return (window as any).__wxaHost;
}

async function hotUpdate(update: HotUpdate, restore: PageStackRestore) {
  const host = currentHost();
  const files = [
    ...update.styles.map(id => id + '.wxss'),
    ...update.templates.map(id => id + '.wxml'),
    ...update.scripts.map(id => id + '.js')
  ].join(', ');
  try {
    if (!host) throw new Error('宿主尚未启动');
    await applyHotUpdate(host, update);
    console.info(`[wxa-runner] 热更新完成：${files}`);
  } catch (error) {
    console.warn(`[wxa-runner] ${files} 无法热更新，整页刷新：`, error);
    restore.reload(host);
  }
}

main().catch(error => {
  console.error('[wxa-runner] 启动失败', error);
  document.body.textContent = `wxa-runner 启动失败：${error.message}`;
});
