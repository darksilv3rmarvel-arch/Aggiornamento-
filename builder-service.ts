import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { createAuthGuards } from './firebase-auth-middleware.ts';

/**
 * Servizio Backend Separato per CREA LA MIA APP & Sandbox Verification (NOVA Builder Service)
 *
 * Responsabilità isolate (totalmente separato da server.ts e dal cervello personale):
 * 1. Generazione e aggiornamento incrementale di progetti software multi-file via Gemini (@google/genai).
 * 2. Verifica/compilazione isolata server-side tramite esbuild in directory temporanea confinata (try/finally cleanup).
 * 3. Nessun accesso ai file privati del utente, cronologie chat personali o credenziali Firebase.
 */

const BUILDER_PORT = Number(process.env.BUILDER_PORT) || 3005;
const PRIMARY_BUILDER_MODEL = 'gemini-4-hydrogen';
const FALLBACK_BUILDER_MODEL = 'gemini-3.1-flash-lite';

function getBuilderAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY non configurata sul servizio Builder.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeRelativeProjectPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleaned || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return null;
  return parts.join('/');
}

async function startBuilderService() {
  const app = express();
  app.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    const allowed = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
    if (process.env.APP_URL) {
      try {
        allowed.add(new URL(process.env.APP_URL).origin);
      } catch {
        // ignore invalid APP_URL
      }
    }
    if (
      origin &&
      (allowed.has(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('https://localhost:'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-GitHub-Session');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  const authGuards = createAuthGuards();

  app.get('/api/builder/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'nova-app-builder-service',
      isolatedFromPersonalBrain: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/builder/generate', authGuards.requireAuth, authGuards.requireManager, async (req: Request, res: Response) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const existingFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 25) : [];
      const technicalKnowledge = Array.isArray(req.body?.technicalKnowledge)
        ? req.body.technicalKnowledge.slice(0, 6)
        : [];
      const brainContext = typeof req.body?.brainContext === 'string' ? req.body.brainContext : '';

      if (!prompt || prompt.length > 8000) {
        res.status(400).json({ error: 'Richiesta app non valida o troppo lunga.' });
        return;
      }

      const ai = getBuilderAiClient();
      const systemInstruction = [
        'Sei il motore autonomo di sviluppo software CREA LA MIA APP di NOVA.',
        'Interpreta sempre correttamente richieste in italiano anche se contengono errori grammaticali, abbreviazioni o imprecisioni da dettatura vocale.',
        'Progetta e aggiorna applicazioni multi-file pulite in React + TypeScript + CSS (con src/App.tsx, src/main.tsx, src/types.ts, src/utils/storage.ts, src/styles.css e componenti dedicati).',
        'Mantieni i file esistenti che non richiedono modifiche e restituisci in files[] i file nuovi o aggiornati.',
        'Scrivi architectureSummary, explanation e changesSummary sempre in italiano chiaro, organizzato e privo di ripetizioni o ragionamenti intermedi esposti, distinguendo ciò che è verificato nel codice dai suggerimenti tecnici e mantenendo termini tecnici accurati.',
        'Non inserire mai chiavi API o segreti nel codice generato.',
        'Rispondi sempre in JSON conforme allo schema.',
      ].join('\n');

      const knowledgeText = technicalKnowledge
        .map((k: { title?: string; integrationPattern?: string; localAutonomousAlternative?: string }) =>
          `- ${k.title || 'Scheda'}: ${k.integrationPattern || ''} ${k.localAutonomousAlternative || ''}`
        )
        .join('\n');

      const filesDigest = existingFiles
        .map((f: { path?: string; content?: string }) => `--- ${f.path} ---\n${String(f.content || '').slice(0, 4000)}`)
        .join('\n\n')
        .slice(0, 24000);

      const userPrompt = [
        `Richiesta: ${prompt}`,
        brainContext ? `Contesto dal cervello centrale NOVA:\n${brainContext.slice(0, 1500)}` : '',
        knowledgeText ? `Conoscenze tecniche verificate da riutilizzare:\n${knowledgeText}` : '',
        filesDigest ? `File attuali del progetto:\n${filesDigest}` : 'Nuovo progetto da creare.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const models = [PRIMARY_BUILDER_MODEL, FALLBACK_BUILDER_MODEL];
      let resultText = '';
      let modelUsed = models[0];
      let lastErr: unknown;

      for (const model of models) {
        try {
          const resp = await ai.models.generateContent({
            model,
            contents: userPrompt,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  appName: { type: Type.STRING },
                  appType: { type: Type.STRING },
                  architectureSummary: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  changesSummary: { type: Type.STRING },
                  files: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        path: { type: Type.STRING },
                        content: { type: Type.STRING },
                      },
                      required: ['path', 'content'],
                    },
                  },
                },
                required: ['appName', 'architectureSummary', 'explanation', 'changesSummary', 'files'],
              },
            },
          });
          resultText = (resp.text ?? '{}').trim();
          modelUsed = model;
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!resultText) {
        throw lastErr || new Error('Generazione fallita.');
      }

      res.json({ ...JSON.parse(resultText), modelUsed });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Errore servizio Builder separato.',
      });
    }
  });

  // Server-side isolated esbuild compile check inside temporary confined workspace
  app.post('/api/builder/compile', authGuards.requireAuth, async (req: Request, res: Response) => {
    const rawFiles: Array<{ path?: string; content?: string }> = Array.isArray(req.body?.files)
      ? req.body.files
      : [];
    const entryPoint = sanitizeRelativeProjectPath(String(req.body?.entryPoint || 'src/main.tsx'));

    if (!rawFiles.length || !entryPoint) {
      res.status(400).json({ ok: false, error: 'File o entry point mancanti.' });
      return;
    }

    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-sb-'));
    try {
      for (const f of rawFiles) {
        const rel = sanitizeRelativeProjectPath(String(f.path || ''));
        if (!rel) continue;
        const abs = path.resolve(sandboxDir, rel);
        if (!abs.startsWith(sandboxDir + path.sep)) continue;
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, String(f.content || ''), 'utf8');
      }

      const esbuild = await import('esbuild');
      const entryAbs = path.resolve(sandboxDir, entryPoint);
      if (!entryAbs.startsWith(sandboxDir + path.sep) || !fs.existsSync(entryAbs)) {
        res.status(400).json({ ok: false, error: `Entry point non trovato: ${entryPoint}` });
        return;
      }

      const out = await esbuild.build({
        entryPoints: [entryAbs],
        bundle: true,
        write: false,
        format: 'iife',
        jsx: 'automatic',
        external: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
        logLevel: 'silent',
      });

      res.json({
        ok: out.errors.length === 0,
        diagnostics: out.errors.map((e) => ({
          severity: 'error',
          file: e.location?.file || entryPoint,
          line: e.location?.line,
          message: e.text,
        })),
        outputBytes: out.outputFiles?.[0]?.contents?.length || 0,
      });
    } catch (err) {
      res.json({
        ok: false,
        diagnostics: [
          {
            severity: 'error',
            file: entryPoint,
            message: err instanceof Error ? err.message : 'Errore compilazione esbuild.',
          },
        ],
      });
    } finally {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  });

  app.listen(BUILDER_PORT, '127.0.0.1', () => {
    console.log(`NOVA Builder Service isolato attivo su http://127.0.0.1:${BUILDER_PORT}`);
  });
}

startBuilderService().catch((err) => {
  console.error('Errore avvio Builder Service:', err);
  process.exit(1);
});
