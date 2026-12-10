import JSZip from 'jszip';
import type {
  AppBuildResult,
  AppProjectConfig,
  AppProjectMeta,
  AppProjectRecord,
  AppProjectType,
  AppProjectVersion,
  BuilderChatMessage,
  ProjectFileEntry,
} from '../types/appBuilder';
import { saveBlobFile } from '../utils/platform';
import {
  deleteScopedFile,
  ensureScopedDir,
  readScopedJson,
  writeScopedJson,
} from './novaVaultIo';

const PROJECTS_ROOT = 'NOVA/app_projects';
const PROJECTS_INDEX_PATH = 'NOVA/app_projects/index.json';

interface ProjectsIndexPayload {
  schemaVersion: 1;
  activeProjectId: string | null;
  projects: AppProjectMeta[];
  updatedAt: string;
}

function projectFolder(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${PROJECTS_ROOT}/${safeId}`;
}

export function createStarterProjectRecord(params?: {
  name?: string;
  description?: string;
  appType?: AppProjectType;
  originFromBrainPrompt?: string;
}): AppProjectRecord {
  const now = new Date().toISOString();
  const id = `app_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const appName = (params?.name || 'Nuova App NOVA').trim();
  const description = (
    params?.description || 'Applicazione React + TypeScript modulare pronta per lo sviluppo guidato.'
  ).trim();
  const appType: AppProjectType = params?.appType || 'react_ts_app';

  const starterFiles: ProjectFileEntry[] = [
    {
      path: 'package.json',
      language: 'json',
      updatedAt: now,
      content: JSON.stringify(
        {
          name: appName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'nova-app',
          private: true,
          version: '0.1.0',
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'tsc && vite build',
          },
          dependencies: {
            react: '^19.0.1',
            'react-dom': '^19.0.1',
            'lucide-react': '^0.546.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'index.html',
      language: 'html',
      updatedAt: now,
      content: `<!doctype html>
<html lang="it">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${appName}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`,
    },
    {
      path: 'src/styles.css',
      language: 'css',
      updatedAt: now,
      content: `* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background: #0f172a;
  color: #f8fafc;
}
.app-shell {
  max-width: 960px;
  margin: 0 auto;
  padding: 24px 16px 48px;
}
.card {
  background: #1e293b;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 16px;
  padding: 20px;
}
.btn-primary {
  background: #4f6df5;
  color: #fff;
  border: none;
  border-radius: 10px;
  padding: 10px 16px;
  font-weight: 600;
  cursor: pointer;
}
.btn-primary:hover { background: #5d7af7; }`,
    },
    {
      path: 'src/types.ts',
      language: 'ts',
      updatedAt: now,
      content: `export interface AppNote {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}`,
    },
    {
      path: 'src/utils/storage.ts',
      language: 'ts',
      updatedAt: now,
      content: `export function loadLocalData<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveLocalData(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Isolato in sandbox
  }
}`,
    },
    {
      path: 'src/App.tsx',
      language: 'tsx',
      updatedAt: now,
      content: `import React, { useEffect, useState } from 'react';
import type { AppNote } from './types';
import { loadLocalData, saveLocalData } from './utils/storage';
import './styles.css';

const STORAGE_KEY = 'nova_app_items_v1';

export default function App() {
  const [items, setItems] = useState<AppNote[]>(() =>
    loadLocalData<AppNote[]>(STORAGE_KEY, [
      { id: '1', title: 'Descrivi a NOVA l’app che vuoi costruire', done: false, createdAt: new Date().toISOString() },
    ])
  );
  const [draft, setDraft] = useState('');

  useEffect(() => {
    saveLocalData(STORAGE_KEY, items);
  }, [items]);

  const addItem = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setItems((prev) => [{ id: String(Date.now()), title, done: false, createdAt: new Date().toISOString() }, ...prev]);
    setDraft('');
  };

  const toggleItem = (id: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, done: !it.done } : it)));
  };

  return (
    <div className="app-shell">
      <div className="card">
        <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>${appName}</h1>
        <p style={{ margin: '0 0 18px', color: '#94a3b8', fontSize: 14 }}>
          ${description}
        </p>

        <form onSubmit={addItem} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Aggiungi elemento..."
            style={{
              flex: 1,
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.16)',
              background: '#0f172a',
              color: '#f8fafc',
            }}
          />
          <button type="submit" className="btn-primary">Aggiungi</button>
        </form>

        <div style={{ display: 'grid', gap: 8 }}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => toggleItem(item.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.08)',
                background: '#0f172a',
                color: item.done ? '#64748b' : '#f8fafc',
                textDecoration: item.done ? 'line-through' : 'none',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span>{item.title}</span>
              <span style={{ fontSize: 12, color: item.done ? '#10b981' : '#8ca4ff' }}>
                {item.done ? 'Completato' : 'Attivo'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}`,
    },
    {
      path: 'src/main.tsx',
      language: 'tsx',
      updatedAt: now,
      content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);`,
    },
  ];

  const config: AppProjectConfig = {
    entryPoint: 'src/main.tsx',
    framework: 'react-ts',
    appType,
    previewViewport: 'mobile',
    sandboxSecurityMode: 'strict_opaque_iframe',
  };

  const dependencies: Record<string, string> = {
    react: '^19.0.1',
    'react-dom': '^19.0.1',
    'lucide-react': '^0.546.0',
  };

  const initialVersion: AppProjectVersion = {
    id: `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
    versionNumber: 1,
    label: 'Struttura iniziale progetto',
    createdAt: now,
    fileCount: starterFiles.length,
    changedFiles: starterFiles.map((f) => f.path),
    buildSuccess: true,
    filesSnapshot: starterFiles,
    dependenciesSnapshot: dependencies,
  };

  const meta: AppProjectMeta = {
    id,
    name: appName,
    description,
    appType,
    createdAt: now,
    updatedAt: now,
    currentVersion: 1,
    fileCount: starterFiles.length,
    lastBuildSuccess: null,
    ...(params?.originFromBrainPrompt
      ? { originFromBrainPrompt: params.originFromBrainPrompt }
      : {}),
  };

  return {
    meta,
    config,
    dependencies,
    files: starterFiles,
    history: [],
    versions: [initialVersion],
    builds: [],
  };
}

export async function saveAppProjectRecord(
  record: AppProjectRecord,
  setAsActive = true
): Promise<void> {
  await ensureScopedDir(PROJECTS_ROOT);
  const folder = projectFolder(record.meta.id);
  await ensureScopedDir(folder);

  // Store every concern in its dedicated file inside NOVA/app_projects/{id}/
  await Promise.all([
    writeScopedJson(`${folder}/meta.json`, record.meta),
    writeScopedJson(`${folder}/config.json`, record.config),
    writeScopedJson(`${folder}/dependencies.json`, record.dependencies),
    writeScopedJson(`${folder}/files.json`, { files: record.files }),
    writeScopedJson(`${folder}/history.json`, { history: record.history }),
    writeScopedJson(`${folder}/versions.json`, { versions: record.versions }),
    writeScopedJson(`${folder}/builds.json`, { builds: record.builds }),
  ]);

  const index = (await readScopedJson<ProjectsIndexPayload>(PROJECTS_INDEX_PATH)) || {
    schemaVersion: 1 as const,
    activeProjectId: null,
    projects: [],
    updatedAt: new Date().toISOString(),
  };

  const filtered = index.projects.filter((p) => p.id !== record.meta.id);
  const nextIndex: ProjectsIndexPayload = {
    schemaVersion: 1,
    activeProjectId: setAsActive ? record.meta.id : index.activeProjectId || record.meta.id,
    projects: [record.meta, ...filtered],
    updatedAt: new Date().toISOString(),
  };
  await writeScopedJson(PROJECTS_INDEX_PATH, nextIndex);
}

export async function loadAppProjectRecord(projectId: string): Promise<AppProjectRecord | null> {
  const folder = projectFolder(projectId);
  const [meta, config, dependencies, filesWrap, historyWrap, versionsWrap, buildsWrap] =
    await Promise.all([
      readScopedJson<AppProjectMeta>(`${folder}/meta.json`),
      readScopedJson<AppProjectConfig>(`${folder}/config.json`),
      readScopedJson<Record<string, string>>(`${folder}/dependencies.json`),
      readScopedJson<{ files: ProjectFileEntry[] }>(`${folder}/files.json`),
      readScopedJson<{ history: BuilderChatMessage[] }>(`${folder}/history.json`),
      readScopedJson<{ versions: AppProjectVersion[] }>(`${folder}/versions.json`),
      readScopedJson<{ builds: AppBuildResult[] }>(`${folder}/builds.json`),
    ]);

  if (!meta || !config || !Array.isArray(filesWrap?.files)) {
    return null;
  }

  return {
    meta,
    config,
    dependencies: dependencies || {},
    files: filesWrap.files,
    history: Array.isArray(historyWrap?.history) ? historyWrap.history : [],
    versions: Array.isArray(versionsWrap?.versions) ? versionsWrap.versions : [],
    builds: Array.isArray(buildsWrap?.builds) ? buildsWrap.builds : [],
  };
}

export async function initializeAppProjectsStore(): Promise<{
  projects: AppProjectMeta[];
  activeProject: AppProjectRecord;
}> {
  await ensureScopedDir(PROJECTS_ROOT);
  const index = await readScopedJson<ProjectsIndexPayload>(PROJECTS_INDEX_PATH);

  if (index && Array.isArray(index.projects) && index.projects.length > 0) {
    const targetId = index.activeProjectId || index.projects[0].id;
    const loaded = await loadAppProjectRecord(targetId);
    if (loaded) {
      return { projects: index.projects, activeProject: loaded };
    }
    for (const meta of index.projects) {
      const candidate = await loadAppProjectRecord(meta.id);
      if (candidate) {
        return { projects: index.projects, activeProject: candidate };
      }
    }
  }

  const starter = createStarterProjectRecord();
  await saveAppProjectRecord(starter, true);
  return {
    projects: [starter.meta],
    activeProject: starter,
  };
}

export async function setActiveAppProjectId(projectId: string): Promise<void> {
  const index = await readScopedJson<ProjectsIndexPayload>(PROJECTS_INDEX_PATH);
  if (!index) return;
  await writeScopedJson(PROJECTS_INDEX_PATH, {
    ...index,
    activeProjectId: projectId,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteAppProjectRecord(projectId: string): Promise<{
  projects: AppProjectMeta[];
  nextActive: AppProjectRecord;
}> {
  const folder = projectFolder(projectId);
  await Promise.all([
    deleteScopedFile(`${folder}/meta.json`),
    deleteScopedFile(`${folder}/config.json`),
    deleteScopedFile(`${folder}/dependencies.json`),
    deleteScopedFile(`${folder}/files.json`),
    deleteScopedFile(`${folder}/history.json`),
    deleteScopedFile(`${folder}/versions.json`),
    deleteScopedFile(`${folder}/builds.json`),
  ]);

  const index = await readScopedJson<ProjectsIndexPayload>(PROJECTS_INDEX_PATH);
  const remaining = (index?.projects || []).filter((p) => p.id !== projectId);
  if (remaining.length === 0) {
    const fresh = createStarterProjectRecord();
    await saveAppProjectRecord(fresh, true);
    return { projects: [fresh.meta], nextActive: fresh };
  }

  const nextRecord = (await loadAppProjectRecord(remaining[0].id)) || createStarterProjectRecord();
  await writeScopedJson(PROJECTS_INDEX_PATH, {
    schemaVersion: 1,
    activeProjectId: nextRecord.meta.id,
    projects: remaining,
    updatedAt: new Date().toISOString(),
  });
  return { projects: remaining, nextActive: nextRecord };
}

export async function exportAppProjectZip(project: AppProjectRecord): Promise<string> {
  const zip = new JSZip();
  for (const file of project.files) {
    const cleanPath = file.path.replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..')) continue;
    zip.file(cleanPath, file.content);
  }
  zip.file(
    '.nova-project-meta.json',
    JSON.stringify(
      {
        meta: project.meta,
        config: project.config,
        dependencies: project.dependencies,
        versionsCount: project.versions.length,
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  const blob = await zip.generateAsync({ type: 'blob' });
  const slug =
    project.meta.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'nova_app';
  const filename = `${slug}_v${project.meta.currentVersion}.zip`;
  await saveBlobFile(blob, filename);
  return filename;
}
