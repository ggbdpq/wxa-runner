import http from 'http';
import path from 'path';
import { DevServer, DevServerOptions, listen } from './DevServer';
import { AUTO_PORT } from './developerTicket';

/** 每个 AppID 是一个浏览器源。连接按 Host 分发，刷新和并行标签页不依赖全局选择状态。 */
export async function startProjects(options: DevServerOptions[]) {
  if (options.length < 2) throw new Error('多项目预览至少需要两个项目目录');
  const projects = new Map<string, DevServer>();
  const handlers = new Map<string, http.Server>();
  const entry = http.createServer();
  const close = async () => {
    if (entry.listening) {
      const stopped = new Promise<void>(resolve => entry.close(() => resolve()));
      entry.closeAllConnections();
      await stopped;
    }
    await Promise.all([...projects.values()].map(server => server.close()));
  };

  try {
    for (const option of options) {
      if (option.host && !['localhost', '127.0.0.1'].includes(option.host)) {
        throw new Error('多项目预览只允许本机回环地址 localhost 或 127.0.0.1');
      }
      const server = new DevServer({ ...option, devtoolsPort: AUTO_PORT + projects.size });
      const id = server.project.runtimeAppid.toLowerCase();
      if (id === 'touristappid' || !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(id)) {
        throw new Error(`多项目预览需要有效的 AppID，请检查 ${server.project.projectPath} 的 project.config.json`);
      }
      if (projects.has(id)) throw new Error(`多项目 AppID 重复：${id}，不能共用会话`);
      projects.set(id, server);
    }

    for (const [id, server] of projects) handlers.set(id, await server.prepare());
    const port = await listen(entry, options[0].port, '127.0.0.1', console);
    const url = `http://localhost:${port}`;
    for (const [id, server] of projects) server.onListening(`http://${id}.localhost:${port}`);

    const pickerHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
    const target = ({ headers: { host, origin } }: http.IncomingMessage) => {
      if (!host || (origin && origin !== `http://${host}`)) return;
      const suffix = `.localhost:${port}`;
      if (!host.endsWith(suffix)) return;
      return handlers.get(host.slice(0, -suffix.length));
    };
    entry.on('request', (req, res) => {
      const server = target(req);
      if (server) return server.emit('request', req, res);
      if (pickerHosts.has(req.headers.host || '') && req.method === 'GET' && req.url?.split('?')[0] === '/') {
        const query = new URL(req.url, url).searchParams.toString().replace(/&/g, '&amp;');
        const links = [...projects].map(([id, project]) => {
          const root = project.project.root;
          const name = path.basename(root) === 'dist' ? path.basename(path.dirname(root)) : path.basename(root);
          const label = name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
          return `<li><a href="${project.url}/${query ? '?' + query : ''}">${label}（${id}）</a></li>`;
        }).join('');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(`<!doctype html><html lang="zh-CN"><title>wxa-runner</title>
          <style>body{font:16px/2 system-ui;max-width:50em;margin:10vh auto;padding:0 1em}a{color:#087553}</style>
          <h1>选择小程序</h1><ul>${links}</ul></html>`);
      }
      res.writeHead(403).end();
    });
    entry.on('upgrade', (req, socket, head) => {
      const server = target(req);
      if (server) server.emit('upgrade', req, socket, head);
      else socket.destroy();
    });
    return { url, projects: [...projects.values()], close };
  } catch (error) {
    await close();
    throw error;
  }
}
