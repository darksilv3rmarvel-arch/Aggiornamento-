import type { AppProjectType, BrainToBuilderHandoff } from '../types/appBuilder';
import type { NovaBrain } from '../types/nova';
import type { UniversalChatHit } from '../types/universalMemory';

const APP_BUILD_TRIGGERS = [
  /crea(?:mi|re|mo)?\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard|pannello|tool|web\s*app|pwa)/i,
  /realizza(?:re|mi)?\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard|pannello)/i,
  /sviluppa(?:re|mi)?\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard)/i,
  /costruisci(?:mi)?\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard)/i,
  /voglio\s+(?:creare|fare|realizzare|avere)\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard|pannello)/i,
  /vorrei\s+(?:creare|realizzare|sviluppare)\s+(?:un['’]?\s*)?(?:app|applicazione|software|gestionale|dashboard)/i,
  /apri\s+(?:in\s+)?crea\s+la\s+mia\s+app/i,
  /build\s+(?:an?\s+)?(?:app|application|dashboard|software)/i,
];

export function detectAppBuilderIntent(userText: string): boolean {
  const clean = userText.trim();
  if (clean.length < 6) return false;
  return APP_BUILD_TRIGGERS.some((re) => re.test(clean));
}

export function inferSuggestedAppType(prompt: string): AppProjectType {
  const lower = prompt.toLowerCase();
  if (/(gestionale|crm|fatture|clienti|magazzino|spese|ordini|contabilit)/i.test(lower)) {
    return 'gestionale';
  }
  if (/(dashboard|analytics|metriche|kpi|report|grafici)/i.test(lower)) {
    return 'dashboard';
  }
  if (/(admin|amministrazione|pannello|permessi|utenti)/i.test(lower)) {
    return 'admin_panel';
  }
  if (/(pwa|offline|mobile|installabile|web\s*app)/i.test(lower)) {
    return 'pwa_app';
  }
  if (/(landing|sito|portfolio|vetrina)/i.test(lower)) {
    return 'website';
  }
  return 'react_ts_app';
}

export function buildHandoffFromCentralBrain(params: {
  prompt: string;
  brain: NovaBrain;
  assistantSummary?: string;
  sourceChatId?: string;
  universalChatHits?: UniversalChatHit[];
}): BrainToBuilderHandoff {
  const cleanPrompt = params.prompt.trim();
  const tokens = cleanPrompt
    .toLowerCase()
    .split(/[^a-zàèéìòù0-9]+/i)
    .filter((w) => w.length >= 4);

  const scoredProjects = params.brain.projects
    .map((proj) => {
      const hay = `${proj.name} ${proj.description}`.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (hay.includes(t)) score += 1;
      }
      return { proj, score };
    })
    .sort((a, b) => b.score - a.score);

  const relatedProjects = (
    scoredProjects.some((p) => p.score > 0)
      ? scoredProjects.filter((p) => p.score > 0).slice(0, 4).map((p) => p.proj)
      : params.brain.projects.slice(0, 3)
  ).map((p) => (p.description ? `${p.name} (${p.description})` : p.name));

  const openTasks = params.brain.tasks.filter((t) => !t.done);
  const relatedTasks = openTasks.slice(0, 6).map((t) => t.text);

  const summaryParts: string[] = [];
  if (params.assistantSummary?.trim()) {
    summaryParts.push(params.assistantSummary.trim().slice(0, 420));
  }
  if (relatedProjects.length > 0) {
    summaryParts.push(`Progetti collegati: ${relatedProjects.join(', ')}`);
  }
  if (relatedTasks.length > 0) {
    summaryParts.push(`Attività aperte: ${relatedTasks.length}`);
  }
  if (params.universalChatHits && params.universalChatHits.length > 0) {
    const crossNotes = params.universalChatHits
      .slice(0, 3)
      .map((h) => `[Chat "${h.chatTitle}"] ${h.excerpt.slice(0, 140)}`)
      .join(' | ');
    summaryParts.push(`Contesto da chat precedenti: ${crossNotes}`);
  }

  return {
    id: `handoff_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
    prompt: cleanPrompt,
    summaryContext:
      summaryParts.join(' · ') ||
      `Richiesta avviata dalla chat con ${params.brain.identity.name || 'NOVA'}.`,
    relatedProjects,
    relatedTasks,
    suggestedAppType: inferSuggestedAppType(cleanPrompt),
    requestedAt: new Date().toISOString(),
  };
}
