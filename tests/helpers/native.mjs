// ストア版(iPhone)の中で動いているのと同じ状態を、ブラウザの中に作る。
// アプリの中の画面とiPhoneをつなぐ部品(native-bridge.js)は本物を使い、
// iPhone側の返事だけを代わりに返す。呼ばれた内容は window.__native.calls に残る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bridge = fs.readFileSync(path.join(root, 'node_modules/@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js'), 'utf8');

const METHODS = {
  App: ['exitApp', 'getInfo', 'getState', 'getLaunchUrl', 'minimizeApp', 'addListener', 'removeListener', 'removeAllListeners'],
  Filesystem: ['readFile', 'writeFile', 'appendFile', 'deleteFile', 'mkdir', 'rmdir', 'readdir', 'getUri', 'stat', 'rename', 'copy', 'checkPermissions', 'requestPermissions', 'addListener', 'removeAllListeners'],
  Share: ['canShare', 'share'],
  SplashScreen: ['show', 'hide'],
  StatusBar: ['setStyle', 'setBackgroundColor', 'show', 'hide', 'getInfo', 'setOverlaysWebView'],
};

function iphone(headers) {
  // iPhone側のファイル。ページを開き直しても残る(アプリの置き場は、画面の記憶とは別)
  const load = () => { try { return JSON.parse(sessionStorage.getItem('__nativeFiles') || '{}'); } catch { return {}; } };
  const save = (f) => sessionStorage.setItem('__nativeFiles', JSON.stringify(f));
  const n = { calls: [], shareCancelled: false, load, save };
  window.__native = n;
  const at = (o) => `${o.directory || ''}/${o.path}`;
  const answer = {
    'Filesystem.writeFile': (o) => { const f = load(); f[at(o)] = { data: o.data, encoding: o.encoding || null, mtime: Date.now() }; save(f); return { uri: `file:///var/mobile/${at(o)}` }; },
    'Filesystem.readFile': (o) => { const f = load()[at(o)]; if (!f) throw new Error('File does not exist'); return { data: f.data }; },
    'Filesystem.readdir': (o) => {
      const dir = `${at(o)}/`;
      const files = Object.entries(load()).filter(([k]) => k.startsWith(dir)).map(([k, v]) => ({ name: k.slice(dir.length), type: 'file', size: v.data.length, mtime: v.mtime, uri: k }));
      if (!files.length) throw new Error('Folder does not exist');
      return { files };
    },
    'Filesystem.deleteFile': (o) => { const f = load(); delete f[at(o)]; save(f); return {}; },
    'Share.share': () => { if (n.shareCancelled) throw new Error('Share canceled'); return { activityType: 'com.apple.DocumentManagerUICore.SaveToFiles' }; },
    'App.getInfo': () => ({ name: 'AI-BASE DIAMOND', id: 'app.aibase.diamond', version: '1.0', build: '1' }),
  };
  window.webkit = { messageHandlers: { bridge: { postMessage: (m) => {
    if (m.type !== 'message') return;
    const key = `${m.pluginId}.${m.methodName}`;
    n.calls.push({ key, options: m.options });
    setTimeout(() => {
      const base = { callbackId: m.callbackId, pluginId: m.pluginId, methodName: m.methodName };
      try { window.Capacitor.fromNative({ ...base, success: true, data: answer[key] ? answer[key](m.options || {}) : {} }); }
      catch (e) { window.Capacitor.fromNative({ ...base, success: false, error: { message: e.message } }); }
    }, 5);
  } } } };
  window.Capacitor = { DEBUG: false, isLoggingEnabled: false, Plugins: {}, PluginHeaders: headers };
}

const headers = Object.entries(METHODS).map(([name, list]) => ({
  name, methods: list.map((m) => ({ name: m, rtype: m === 'addListener' ? 'callback' : 'promise' })),
}));

// page / context の addInitScript にそのまま渡す
export const nativeInit = { content: `(${iphone.toString()})(${JSON.stringify(headers)});\n${bridge}` };
