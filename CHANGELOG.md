# CHANGELOG — NOVA AI

Tutte le modifiche rilevanti del progetto NOVA vengono registrate in questo file insieme a `version.json`.

## [1.1.0] (build 2) — 2026-12-09
Sistema permanente di aggiornamento, versionamento, pre-check build, sincronizzazione GitHub Aggiornamento- e distribuzione iPhone/Android.

- Introdotti `version.json`, `CHANGELOG.md` e `NOVA_UPDATE_POLICY.md` come fonte unica di versionamento
- Flusso Manager **CARICA AGGIORNAMENTO** con analisi diff file, verifica completezza progetto e build reale prima del push
- Sincronizzazione versione Web/PWA (`/api/updates/web-version`, `/nova-version.json`) con header `Cache-Control: no-store` per iPhone e Android
- Allineamento build Android Gradle (`android/app/build.gradle`) e workflow GitHub Actions `android-apk.yml`

## [1.0.0] (build 1) — 2026-12-01
Release iniziale NOVA AI (Chat AI, Memoria Semantica, Voce Live, Laboratorio Codice, Capacitor Android e PWA).

- Accesso separato Manager / Utente / Utente Prova anonimo Firebase
- Chat AI multimodale, memoria semantica e dettatura vocale live
- Pipeline Capacitor Android APK e PWA installabile su iPhone e Android
