import type { SandboxConsoleEntry } from '../types/appBuilder';

/**
 * Wraps compiled sandbox HTML with:
 * 1. Content Security Policy restricting external exfiltration & base/object injection
 * 2. Isolated in-memory localStorage fallback (for opaque sandbox="allow-scripts" origin without allow-same-origin)
 * 3. Nonced postMessage runtime error & console bridge back to AppBuilderView
 */
export function buildIsolatedSandboxDocument(compiledHtml: string, runChannelId: string): string {
  const safeChannel = JSON.stringify(runChannelId);

  const isolationPrelude = `<meta http-equiv="Content-Security-Policy" content="default-src 'unsafe-inline' 'unsafe-eval' data: blob:; img-src * data: blob:; style-src 'unsafe-inline' data:; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; base-uri 'none'; object-src 'none'; form-action 'self';">
<script>
(function(){
  var CHANNEL = ${safeChannel};
  function sendToHost(kind, payload){
    try {
      window.parent.postMessage({ source: 'NOVA_APP_SANDBOX', channel: CHANNEL, kind: kind, payload: payload }, '*');
    } catch(_e){}
  }

  // Opaque-origin iframes (without allow-same-origin) restrict localStorage; provide safe per-run isolated fallback
  try {
    var _testKey = '__nova_sb_probe__';
    window.localStorage.setItem(_testKey, '1');
    window.localStorage.removeItem(_testKey);
  } catch(_secErr) {
    var _memStore = Object.create(null);
    try {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: function(k){ return Object.prototype.hasOwnProperty.call(_memStore, k) ? _memStore[k] : null; },
          setItem: function(k, v){ _memStore[String(k)] = String(v); },
          removeItem: function(k){ delete _memStore[String(k)]; },
          clear: function(){ _memStore = Object.create(null); },
          key: function(i){ return Object.keys(_memStore)[i] || null; },
          get length(){ return Object.keys(_memStore).length; }
        }
      });
    } catch(_defErr){}
  }

  ['log', 'info', 'warn', 'error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){
      var args = Array.prototype.slice.call(arguments).map(function(a){
        if(a instanceof Error) return a.message;
        if(typeof a === 'object'){ try { return JSON.stringify(a); } catch(_e){ return String(a); } }
        return String(a);
      });
      sendToHost('console', { level: lvl, text: args.join(' ') });
      if(typeof orig === 'function') orig.apply(console, arguments);
    };
  });

  window.addEventListener('error', function(ev){
    var msg = (ev && ev.message) || 'Errore runtime nella sandbox';
    sendToHost('runtime_error', { message: msg, line: ev && ev.lineno ? ev.lineno : undefined });
  });

  window.addEventListener('unhandledrejection', function(ev){
    var reason = ev && ev.reason;
    var msg = reason && reason.message ? reason.message : String(reason || 'Promise rifiutata');
    sendToHost('runtime_error', { message: msg });
  });

  window.addEventListener('DOMContentLoaded', function(){
    setTimeout(function(){
      var root = document.getElementById('root') || document.body;
      var textLen = root ? (root.innerHTML || '').trim().length : 0;
      sendToHost('ready', { domBytes: textLen });
    }, 60);
  });
})();
</script>`;

  if (compiledHtml.includes('<head>')) {
    return compiledHtml.replace('<head>', `<head>\n${isolationPrelude}`);
  }
  return `<!doctype html><html><head>${isolationPrelude}</head><body>${compiledHtml}</body></html>`;
}

export interface ParsedSandboxBridgeEvent {
  kind: 'console' | 'runtime_error' | 'ready';
  consoleEntry?: SandboxConsoleEntry;
  errorMessage?: string;
  domBytes?: number;
}

export function parseSandboxMessageEvent(
  eventData: unknown,
  expectedChannelId: string
): ParsedSandboxBridgeEvent | null {
  if (!eventData || typeof eventData !== 'object') return null;
  const msg = eventData as {
    source?: unknown;
    channel?: unknown;
    kind?: unknown;
    payload?: Record<string, unknown>;
  };
  if (msg.source !== 'NOVA_APP_SANDBOX' || msg.channel !== expectedChannelId) return null;

  const now = new Date().toISOString();
  if (msg.kind === 'console' && msg.payload) {
    const levelRaw = String(msg.payload.level || 'log');
    const level: SandboxConsoleEntry['level'] =
      levelRaw === 'error' || levelRaw === 'warn' || levelRaw === 'info' ? levelRaw : 'log';
    return {
      kind: 'console',
      consoleEntry: {
        id: `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        level,
        text: String(msg.payload.text || ''),
        timestamp: now,
      },
    };
  }

  if (msg.kind === 'runtime_error' && msg.payload) {
    return {
      kind: 'runtime_error',
      errorMessage: String(msg.payload.message || 'Errore runtime nella sandbox.'),
    };
  }

  if (msg.kind === 'ready' && msg.payload) {
    return {
      kind: 'ready',
      domBytes: typeof msg.payload.domBytes === 'number' ? msg.payload.domBytes : 0,
    };
  }

  return null;
}
