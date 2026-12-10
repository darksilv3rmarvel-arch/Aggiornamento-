import type {
  AppBuildResult,
  AppBuilderToolName,
  AppProjectConfig,
  ProjectFileEntry,
  SandboxConsoleEntry,
  ToolExecutionTrace,
} from '../types/appBuilder';
import { compileProjectToSandboxHtml } from './novaAppCompiler';
import { buildIsolatedSandboxDocument } from './novaAppSandbox';

const FORBIDDEN_SYSTEM_SEGMENTS = [
  'server.ts',
  'builder-service.ts',
  'firestore.rules',
  'firebase-blueprint.json',
  'firebase-applet-config.json',
  'androidmanifest.xml',
  'nova_core_v1',
  'nova_private_vault_db',
  '.env',
  '.git',
  'node_modules',
];

export function inferLanguageFromPath(filePath: string): ProjectFileEntry['language'] {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (
    ext === 'tsx' ||
    ext === 'ts' ||
    ext === 'jsx' ||
    ext === 'js' ||
    ext === 'css' ||
    ext === 'html' ||
    ext === 'json' ||
    ext === 'md'
  ) {
    return ext;
  }
  return 'ts';
}

/**
 * Confines all App Builder file operations strictly within the active project's relative root
 * (`NOVA/app_projects/{projectId}/`). Blocks path traversal, absolute system paths, and NOVA core files.
 */
export function resolveSafeProjectFilePath(rawPath: string): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Percorso file vuoto.' };
  }
  if (trimmed.includes('\0') || /^[a-zA-Z]:/.test(trimmed) || trimmed.includes('://')) {
    return { ok: false, error: `Percorso non consentito fuori dal progetto: "${trimmed}".` };
  }
  if (trimmed.startsWith('/etc/') || trimmed.startsWith('/app/') || trimmed.startsWith('/usr/') || trimmed.startsWith('..')) {
    return { ok: false, error: `Accesso negato fuori dalla directory del progetto: "${trimmed}".` };
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) {
    return { ok: false, error: `Path traversal o segmento non valido nel percorso: "${trimmed}".` };
  }

  const joined = parts.join('/');
  const lower = joined.toLowerCase();
  if (FORBIDDEN_SYSTEM_SEGMENTS.some((seg) => lower === seg || lower.endsWith(`/${seg}`) || lower.startsWith(`${seg}/`))) {
    return { ok: false, error: `Accesso bloccato a file protetti di NOVA: "${joined}".` };
  }

  return { ok: true, path: joined };
}

export interface ProjectSearchMatch {
  path: string;
  line: number;
  preview: string;
}

export interface ToolExecutionContext {
  projectId: string;
  files: ProjectFileEntry[];
  config: AppProjectConfig;
  runtimeErrors?: string[];
  consoleLogs?: SandboxConsoleEntry[];
}

export interface ToolExecutionOutcome {
  ok: boolean;
  message: string;
  data?: unknown;
  files?: ProjectFileEntry[];
  changedFiles?: string[];
  buildResult?: AppBuildResult;
  sandboxHtml?: string;
  runChannelId?: string;
  previewActive?: boolean;
  trace: ToolExecutionTrace;
}

function makeTrace(
  tool: AppBuilderToolName,
  ok: boolean,
  summary: string,
  affectedFiles?: string[],
  detail?: string
): ToolExecutionTrace {
  return {
    id: `tool_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
    tool,
    ok,
    summary,
    ...(affectedFiles && affectedFiles.length > 0 ? { affectedFiles } : {}),
    ...(detail ? { detail } : {}),
    timestamp: new Date().toISOString(),
  };
}

export function executeAppBuilderTool(
  tool: AppBuilderToolName,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): ToolExecutionOutcome {
  const now = new Date().toISOString();

  switch (tool) {
    case 'list_files': {
      const prefix = typeof args.prefix === 'string' ? args.prefix.trim().replace(/^\/+/, '') : '';
      const filtered = ctx.files
        .filter((f) => !prefix || f.path.startsWith(prefix))
        .map((f) => ({
          path: f.path,
          language: f.language,
          bytes: f.content.length,
          lines: f.content.split('\n').length,
          updatedAt: f.updatedAt,
        }));
      return {
        ok: true,
        message: `Trovati ${filtered.length} file nel progetto ${ctx.projectId}.`,
        data: filtered,
        trace: makeTrace('list_files', true, `Elencati ${filtered.length} file del progetto`),
      };
    }

    case 'read_file': {
      const safe = resolveSafeProjectFilePath(String(args.path || ''));
      if (!safe.ok) {
        return {
          ok: false,
          message: safe.error,
          trace: makeTrace('read_file', false, safe.error),
        };
      }
      const target = ctx.files.find((f) => f.path === safe.path);
      if (!target) {
        const msg = `File non trovato nel progetto: ${safe.path}`;
        return {
          ok: false,
          message: msg,
          trace: makeTrace('read_file', false, msg, [safe.path]),
        };
      }
      const lines = target.content.split('\n');
      const start = typeof args.startLine === 'number' ? Math.max(1, args.startLine) : 1;
      const end = typeof args.endLine === 'number' ? Math.min(lines.length, args.endLine) : lines.length;
      const excerpt = lines.slice(start - 1, end).join('\n');
      return {
        ok: true,
        message: `Letto ${safe.path} (${lines.length} righe).`,
        data: { path: safe.path, totalLines: lines.length, startLine: start, endLine: end, content: excerpt },
        trace: makeTrace('read_file', true, `Letto ${safe.path} (righe ${start}-${end})`, [safe.path]),
      };
    }

    case 'create_file': {
      const safe = resolveSafeProjectFilePath(String(args.path || ''));
      if (!safe.ok) {
        return { ok: false, message: safe.error, trace: makeTrace('create_file', false, safe.error) };
      }
      if (ctx.files.some((f) => f.path === safe.path)) {
        const msg = `Il file ${safe.path} esiste già: usa write_file o edit_file.`;
        return { ok: false, message: msg, trace: makeTrace('create_file', false, msg, [safe.path]) };
      }
      const content = typeof args.content === 'string' ? args.content : '';
      const entry: ProjectFileEntry = {
        path: safe.path,
        content,
        language: inferLanguageFromPath(safe.path),
        updatedAt: now,
      };
      const nextFiles = [...ctx.files, entry];
      return {
        ok: true,
        message: `Creato nuovo file ${safe.path}.`,
        files: nextFiles,
        changedFiles: [safe.path],
        data: { path: safe.path, bytes: content.length },
        trace: makeTrace('create_file', true, `Creato ${safe.path} (${content.length} B)`, [safe.path]),
      };
    }

    case 'write_file': {
      const safe = resolveSafeProjectFilePath(String(args.path || ''));
      if (!safe.ok) {
        return { ok: false, message: safe.error, trace: makeTrace('write_file', false, safe.error) };
      }
      const content = typeof args.content === 'string' ? args.content : '';
      const exists = ctx.files.some((f) => f.path === safe.path);
      const entry: ProjectFileEntry = {
        path: safe.path,
        content,
        language: inferLanguageFromPath(safe.path),
        updatedAt: now,
      };
      const nextFiles = exists
        ? ctx.files.map((f) => (f.path === safe.path ? entry : f))
        : [...ctx.files, entry];
      return {
        ok: true,
        message: `${exists ? 'Aggiornato' : 'Scritto'} ${safe.path} (${content.length} B).`,
        files: nextFiles,
        changedFiles: [safe.path],
        trace: makeTrace('write_file', true, `${exists ? 'Scritto' : 'Creato'} ${safe.path}`, [safe.path]),
      };
    }

    case 'edit_file': {
      const safe = resolveSafeProjectFilePath(String(args.path || ''));
      if (!safe.ok) {
        return { ok: false, message: safe.error, trace: makeTrace('edit_file', false, safe.error) };
      }
      const target = ctx.files.find((f) => f.path === safe.path);
      if (!target) {
        const msg = `Impossibile modificare: file inesistente (${safe.path}).`;
        return { ok: false, message: msg, trace: makeTrace('edit_file', false, msg, [safe.path]) };
      }
      const searchText = typeof args.searchText === 'string' ? args.searchText : '';
      const replaceText = typeof args.replaceText === 'string' ? args.replaceText : '';
      const replaceAll = Boolean(args.replaceAll);

      if (!searchText) {
        const msg = `searchText mancante per edit_file su ${safe.path}.`;
        return { ok: false, message: msg, trace: makeTrace('edit_file', false, msg, [safe.path]) };
      }

      const firstIdx = target.content.indexOf(searchText);
      if (firstIdx === -1) {
        const msg = `Frammento da sostituire non trovato in ${safe.path}.`;
        return { ok: false, message: msg, trace: makeTrace('edit_file', false, msg, [safe.path]) };
      }

      const secondIdx = target.content.indexOf(searchText, firstIdx + searchText.length);
      if (secondIdx !== -1 && !replaceAll) {
        const msg = `Frammento ambiguo (trovate più occorrenze) in ${safe.path}: specifica più contesto o replaceAll.`;
        return { ok: false, message: msg, trace: makeTrace('edit_file', false, msg, [safe.path]) };
      }

      const updatedContent = replaceAll
        ? target.content.split(searchText).join(replaceText)
        : target.content.slice(0, firstIdx) + replaceText + target.content.slice(firstIdx + searchText.length);

      const nextFiles = ctx.files.map((f) =>
        f.path === safe.path ? { ...f, content: updatedContent, updatedAt: now } : f
      );
      return {
        ok: true,
        message: `Patch mirata applicata su ${safe.path} preservando il resto del file.`,
        files: nextFiles,
        changedFiles: [safe.path],
        trace: makeTrace(
          'edit_file',
          true,
          `Modifica mirata in ${safe.path}`,
          [safe.path],
          `${searchText.length} -> ${replaceText.length} caratteri`
        ),
      };
    }

    case 'delete_file': {
      const safe = resolveSafeProjectFilePath(String(args.path || ''));
      if (!safe.ok) {
        return { ok: false, message: safe.error, trace: makeTrace('delete_file', false, safe.error) };
      }
      if (ctx.files.length <= 1) {
        const msg = 'Impossibile eliminare l’unico file rimasto nel progetto.';
        return { ok: false, message: msg, trace: makeTrace('delete_file', false, msg, [safe.path]) };
      }
      if (!ctx.files.some((f) => f.path === safe.path)) {
        const msg = `File non trovato per eliminazione: ${safe.path}`;
        return { ok: false, message: msg, trace: makeTrace('delete_file', false, msg, [safe.path]) };
      }
      const nextFiles = ctx.files.filter((f) => f.path !== safe.path);
      return {
        ok: true,
        message: `Eliminato file ${safe.path}.`,
        files: nextFiles,
        changedFiles: [safe.path],
        trace: makeTrace('delete_file', true, `Eliminato ${safe.path}`, [safe.path]),
      };
    }

    case 'rename_file': {
      const oldSafe = resolveSafeProjectFilePath(String(args.oldPath || ''));
      const newSafe = resolveSafeProjectFilePath(String(args.newPath || ''));
      if (!oldSafe.ok) {
        return { ok: false, message: oldSafe.error, trace: makeTrace('rename_file', false, oldSafe.error) };
      }
      if (!newSafe.ok) {
        return { ok: false, message: newSafe.error, trace: makeTrace('rename_file', false, newSafe.error) };
      }
      const source = ctx.files.find((f) => f.path === oldSafe.path);
      if (!source) {
        const msg = `File originale non trovato: ${oldSafe.path}`;
        return { ok: false, message: msg, trace: makeTrace('rename_file', false, msg, [oldSafe.path]) };
      }
      if (ctx.files.some((f) => f.path === newSafe.path)) {
        const msg = `Destinazione già esistente: ${newSafe.path}`;
        return { ok: false, message: msg, trace: makeTrace('rename_file', false, msg, [newSafe.path]) };
      }
      const nextFiles = ctx.files.map((f) =>
        f.path === oldSafe.path
          ? {
              ...f,
              path: newSafe.path,
              language: inferLanguageFromPath(newSafe.path),
              updatedAt: now,
            }
          : f
      );
      return {
        ok: true,
        message: `Rinominato ${oldSafe.path} -> ${newSafe.path}.`,
        files: nextFiles,
        changedFiles: [oldSafe.path, newSafe.path],
        trace: makeTrace('rename_file', true, `${oldSafe.path} -> ${newSafe.path}`, [oldSafe.path, newSafe.path]),
      };
    }

    case 'search_in_project': {
      const query = String(args.query || '').trim();
      const caseSensitive = Boolean(args.caseSensitive);
      if (!query) {
        return {
          ok: false,
          message: 'Query di ricerca vuota.',
          trace: makeTrace('search_in_project', false, 'Query vuota'),
        };
      }
      const needle = caseSensitive ? query : query.toLowerCase();
      const matches: ProjectSearchMatch[] = [];
      for (const file of ctx.files) {
        const lines = file.content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const lineText = lines[i];
          const hay = caseSensitive ? lineText : lineText.toLowerCase();
          if (hay.includes(needle)) {
            matches.push({
              path: file.path,
              line: i + 1,
              preview: lineText.trim().slice(0, 140),
            });
            if (matches.length >= 60) break;
          }
        }
        if (matches.length >= 60) break;
      }
      return {
        ok: true,
        message: `Trovate ${matches.length} occorrenze per "${query}".`,
        data: matches,
        trace: makeTrace(
          'search_in_project',
          true,
          `Ricerca "${query}": ${matches.length} risultati`,
          Array.from(new Set(matches.map((m) => m.path)))
        ),
      };
    }

    case 'run_build': {
      const compiled = compileProjectToSandboxHtml(ctx.files, ctx.config);
      return {
        ok: compiled.buildResult.success,
        message: compiled.buildResult.summary,
        buildResult: compiled.buildResult,
        data: {
          diagnostics: compiled.buildResult.diagnostics,
          bundleSizeBytes: compiled.buildResult.bundleSizeBytes,
          durationMs: compiled.buildResult.durationMs,
        },
        trace: makeTrace(
          'run_build',
          compiled.buildResult.success,
          compiled.buildResult.summary,
          ctx.files.map((f) => f.path).slice(0, 8),
          `${compiled.buildResult.diagnostics.length} diagnostiche`
        ),
      };
    }

    case 'run_tests': {
      const compiled = compileProjectToSandboxHtml(ctx.files, ctx.config);
      const passedCount = compiled.buildResult.testChecks.filter((c) => c.passed).length;
      const totalChecks = compiled.buildResult.testChecks.length;
      const allPassed = compiled.buildResult.success && passedCount === totalChecks;
      return {
        ok: allPassed,
        message: `Verifiche automatiche: ${passedCount}/${totalChecks} superate (${compiled.buildResult.summary})`,
        buildResult: compiled.buildResult,
        data: compiled.buildResult.testChecks,
        trace: makeTrace(
          'run_tests',
          allPassed,
          `Test statici & build: ${passedCount}/${totalChecks} superati`,
          undefined,
          compiled.buildResult.diagnostics.map((d) => d.message).slice(0, 2).join('; ')
        ),
      };
    }

    case 'start_preview': {
      const compiled = compileProjectToSandboxHtml(ctx.files, ctx.config);
      if (!compiled.buildResult.success) {
        return {
          ok: false,
          message: `Anteprima non avviabile: ${compiled.buildResult.summary}`,
          buildResult: compiled.buildResult,
          previewActive: false,
          trace: makeTrace('start_preview', false, 'Preview bloccata per errori build'),
        };
      }
      const nextChannel = crypto.randomUUID().replace(/-/g, '');
      const sandboxHtml = buildIsolatedSandboxDocument(compiled.compiledHtml, nextChannel);
      return {
        ok: true,
        message: `Anteprima isolata avviata (${compiled.buildResult.bundleSizeBytes} B bundle).`,
        buildResult: compiled.buildResult,
        sandboxHtml,
        runChannelId: nextChannel,
        previewActive: true,
        trace: makeTrace('start_preview', true, 'Sandbox preview avviata (CSP attiva)'),
      };
    }

    case 'stop_preview': {
      return {
        ok: true,
        message: 'Anteprima sandbox fermata.',
        sandboxHtml: '',
        previewActive: false,
        trace: makeTrace('stop_preview', true, 'Sandbox preview fermata manualmente'),
      };
    }

    case 'get_console_errors': {
      const rtErrors = ctx.runtimeErrors || [];
      const logErrors = (ctx.consoleLogs || [])
        .filter((l) => l.level === 'error' || l.level === 'warn')
        .map((l) => `[${l.level}] ${l.text}`);
      const all = Array.from(new Set([...rtErrors, ...logErrors]));
      return {
        ok: true,
        message:
          all.length === 0
            ? 'Nessun errore rilevato nella console sandbox.'
            : `Rilevati ${all.length} messaggi/errori in console sandbox.`,
        data: all,
        trace: makeTrace('get_console_errors', true, `Console check: ${all.length} avvisi/errori`),
      };
    }
  }
}
