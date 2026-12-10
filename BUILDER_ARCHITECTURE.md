# Architettura Servizio Separato `CREA LA MIA APP` (`builder-service.ts`)

## Principio Architetturale
Per preservare intatto `server.ts` (il cervello centrale NOVA, la chat vocale/testuale, la memoria semantica e l'analisi fotografica), il motore backend opzionale dedicato a **CREA LA MIA APP** è isolato in un microservizio autonomo: `builder-service.ts`.

## Responsabilità
1. **`GET /api/builder/health`**: verifica lo stato del servizio, la disponibilità di `esbuild` e la presenza lato server della chiave Gemini (mai esposta al client).
2. **`POST /api/builder/generate`**: orchestra la generazione/modifica incrementale multi-file (`files`, `summary`, `appliedKnowledgeIds`, `dependencies`) usando `@google/genai` con vincoli di sicurezza e formato JSON strutturato, tenendo iniettata esclusivamente la `NOVA TECHNICAL KNOWLEDGE` pertinente.
3. **`POST /api/builder/compile`**: esegue una verifica reale con `esbuild` su `tsconfig.json` / `src/App.tsx` / moduli correlati in una directory temporanea confinata (`os.tmpdir()/nova-sb-*`, poi rimossa automaticamente nel blocco `finally`), validando sintassi TypeScript/JSX e bundle ESM senza toccare il filesystem permanente di NOVA.

## Separazione dal Cervello Centrale
- Nessun accesso diretto a Firebase/Firestore, alle conversazioni personali, né ai segreti in `.env` dal bundle generato.
- In esecuzione **Web/PWA o Capacitor Android** senza microservizio avviato (`VITE_BUILDER_API_BASE_URL` non impostato), `CREA LA MIA APP` utilizza il compilatore/bundler locale in-app (`src/services/novaAppCompiler.ts`), la sandbox isolata (`src/services/novaAppSandbox.ts`), i template verificati offline e l'endpoint esistente `/api/code/assist` in modalità `JSON` senza richiedere modifiche a `server.ts`.
- Avvio opzionale locale del servizio separato:
  ```bash
  npm run builder:dev
  ```
