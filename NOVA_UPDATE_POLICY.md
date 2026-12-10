# NOVA — Regola Permanente del Sistema di Aggiornamento e Sincronizzazione GitHub

Questo documento definisce la regola operativa permanente del progetto **NOVA AI**.

## 1. Principi Fondamentali

1. **Modifica sempre i file originali completi del progetto**: ogni nuova funzione, correzione o miglioramento applicato in Google AI Studio deve aggiornare direttamente i file originali del repository (`src/`, `server.ts`, `android/`, `.github/`, configurazioni e dipendenze).
2. **Nessun pacchetto parziale**: il pacchetto inviato a GitHub (`darksilv3rmarvel-arch/Aggiornamento-`) deve contenere sempre **l'intero progetto necessario alla sua ricostruzione** (`src/`, `public/`, `scripts/`, `.github/`, `android/`, `package.json`, lockfile, `tsconfig.json`, `vite.config.ts`, `capacitor.config.ts`, `server.ts`, `version.json`, `CHANGELOG.md`, `NOVA_UPDATE_POLICY.md`, `.env.example`, configurazioni Firebase pubbliche e regole).
3. **Esclusione rigorosa di segreti e file generati**: non includere mai file `.env` con credenziali reali, chiavi private, keystore Android (`.jks`, `.keystore`), service account Firebase, `.apk`/`.aab`, `node_modules/`, `dist/`, `.nova-server-data/` o asset temporanei.
4. **Raccolta modifiche e preparazione controllata**:
   - Ogni modifica effettuata al progetto entra automaticamente nella raccolta locale del pacchetto (`collectRepositoryFilesForNovaAndroid`) e può essere annotata in `version.json` (`pendingChanges`).
   - Nessuna modifica viene pubblicata ufficialmente sui dispositivi utente né committata in una release ufficiale finché l'account **MANAGER** non avvia e conferma esplicitamente il flusso **CARICA AGGIORNAMENTO** (o la conferma finale **INVIA AGGIORNAMENTO AGLI UTENTI** per l'APK Android).

## 2. Flusso Obbligatorio del Pulsante `CARICA AGGIORNAMENTO` (Solo Manager)

1. **Analisi e diff**: confronto tra i file locali del progetto e l'albero remoto su GitHub (`darksilv3rmarvel-arch/Aggiornamento-`), incluso controllo di eventuali commit remoti più recenti per evitare sovrascritture cieche.
2. **Verifica di completezza**: controllo automatico presenza file essenziali (frontend, backend, Capacitor/Android, PWA, workflow CI, lockfile) e assenza di segreti esposti.
3. **Verifica tecnica reale prima del push**: esecuzione reale lato server di `npx tsc --noEmit`, `npx vite build` e `npx eslint firestore.rules`. Se una verifica fallisce, la pubblicazione si blocca immediatamente.
4. **Versionamento e Changelog**: aggiornamento coerente di `version.json`, `package.json` (`version`), `CHANGELOG.md` e `/nova-version.json` con mantenimento integrale della cronologia delle versioni precedenti.
5. **Commit e Push su GitHub**: creazione commit atomico `release(vX.Y.Z): <descrizione>` e tag opzionale `vX.Y.Z` sul branch principale senza forzare (`force: false`).
6. **Compilazione Android e Distribuzione**:
   - **Android APK (e AAB opzionale)**: avvio workflow GitHub Actions `.github/workflows/android-apk.yml` con `NOVA_VERSION_NAME` e `NOVA_VERSION_CODE` esatti, seguito da verifica binaria SHA-256 (`FASE A`) e pubblicazione agli utenti (`FASE B`).
   - **Web / PWA (iPhone Safari e Android Chrome)**: aggiornamento immediato della versione live su `/api/updates/web-version` e `/nova-version.json` con header `Cache-Control: no-store` e Service Worker `skipWaiting + clientsClaim` per rilevare e applicare la nuova versione senza restare bloccati su cache vecchie.
