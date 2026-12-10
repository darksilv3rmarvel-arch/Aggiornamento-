import type { NovaChatSession, NovaMemory, NovaMessage, NovaProject } from '../types/nova';
import type {
  DerivedChatCodeSnippet,
  DerivedChatKnowledgeNote,
  DerivedKnowledgeKind,
  ProjectCrossChatTimeline,
  UniversalChatChunk,
  UniversalChatHit,
  UniversalChatIndexEntry,
  UniversalMemoryStore,
} from '../types/universalMemory';
import { ensureScopedDir, readScopedJson, writeScopedJson } from './novaVaultIo';
import { GUEST_PATHS, readGuestJson, writeGuestJson } from './novaGuestVault';
import type { NovaStorageProfile } from '../types/nova';

const UNIVERSAL_MEMORY_DIR = 'NOVA/universal_memory';
const UNIVERSAL_MEMORY_PATH = 'NOVA/universal_memory/chat_index_v1.json';

const STOP_WORDS = new Set([
  'come', 'cosa', 'dove', 'quando', 'quale', 'quali', 'perche', 'perché', 'quindi', 'allora',
  'sono', 'siamo', 'siete', 'stato', 'stata', 'stati', 'fare', 'fatto', 'faccio', 'puoi',
  'posso', 'vuoi', 'voglio', 'vorrei', 'avere', 'aveva', 'della', 'dello', 'degli', 'delle',
  'nella', 'nello', 'negli', 'nelle', 'sulla', 'sullo', 'questo', 'questa', 'questi', 'queste',
  'quello', 'quella', 'anche', 'molto', 'poco', 'tutto', 'tutti', 'tutte', 'solo', 'sempre',
  'ancora', 'senza', 'prima', 'dopo', 'ciao', 'grazie', 'prego', 'nova', 'chat', 'messaggio',
  'with', 'from', 'that', 'this', 'have', 'will', 'your', 'about', 'what', 'when', 'where',
]);

const DECISION_RE =
  /\b(abbiamo deciso|deciso di|scelto|scegliamo|useremo|usiamo|preferisco|preferisci|confermo|struttura|architettura|impostiamo|adottiamo|decisione)\b/i;

const SOLUTION_RE =
  /\b(risolto|soluzione|fix|corretto|funziona con|workaround|evita|causa|rimosso il bug|sistema funziona|riparato|superato)\b/i;

function computeSimpleHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function extractTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-zàèéìòù0-9_+#.-]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function extractSentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 18 && s.length <= 280);
}

function extractCodeBlocks(text: string, date: string): DerivedChatCodeSnippet[] {
  const blocks: DerivedChatCodeSnippet[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const lang = (match[1] || 'code').trim() || 'code';
    const body = (match[2] || '').trim();
    if (body.length < 16) continue;
    const lines = body.split('\n');
    blocks.push({
      id: `code_${computeSimpleHash(body).slice(0, 8)}`,
      language: lang,
      preview: body.slice(0, 320),
      lineCount: lines.length,
      date,
    });
  }
  return blocks;
}

function matchProjectsForText(
  haystack: string,
  projects: NovaProject[],
  manualProjectNames: string[]
): { linkedProjectIds: string[]; linkedProjectNames: string[] } {
  const lower = haystack.toLowerCase();
  const ids = new Set<string>();
  const names = new Set<string>(manualProjectNames);

  for (const proj of projects) {
    const cleanName = proj.name.trim();
    if (!cleanName) continue;
    const lowerName = cleanName.toLowerCase();
    const matchedExact = lowerName.length >= 3 && lower.includes(lowerName);
    const nameTokens = extractTokens(cleanName).filter((t) => t.length >= 4);
    const tokenHits = nameTokens.filter((t) => lower.includes(t)).length;
    if (matchedExact || (nameTokens.length > 0 && tokenHits >= Math.min(2, nameTokens.length))) {
      if (proj.id) ids.add(proj.id);
      names.add(cleanName);
    }
  }

  return {
    linkedProjectIds: Array.from(ids),
    linkedProjectNames: Array.from(names),
  };
}

export function createEmptyUniversalMemoryStore(): UniversalMemoryStore {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    excludedChatIds: [],
    manualProjectLinks: {},
    entries: [],
    derivedNotes: [],
  };
}

export async function loadUniversalMemoryStore(
  scope: NovaStorageProfile = 'authenticated'
): Promise<UniversalMemoryStore> {
  if (scope === 'guest') {
    const existing = await readGuestJson<UniversalMemoryStore>(GUEST_PATHS.universalMemoryFile);
    if (existing && Array.isArray(existing.entries)) {
      return {
        schemaVersion: 1,
        updatedAt: existing.updatedAt || new Date().toISOString(),
        excludedChatIds: Array.isArray(existing.excludedChatIds) ? existing.excludedChatIds : [],
        manualProjectLinks:
          existing.manualProjectLinks && typeof existing.manualProjectLinks === 'object'
            ? existing.manualProjectLinks
            : {},
        entries: existing.entries,
        derivedNotes: Array.isArray(existing.derivedNotes) ? existing.derivedNotes : [],
      };
    }
    const empty = createEmptyUniversalMemoryStore();
    await writeGuestJson(GUEST_PATHS.universalMemoryFile, empty);
    return empty;
  }

  await ensureScopedDir(UNIVERSAL_MEMORY_DIR);
  const existing = await readScopedJson<UniversalMemoryStore>(UNIVERSAL_MEMORY_PATH);
  if (existing && Array.isArray(existing.entries)) {
    return {
      schemaVersion: 1,
      updatedAt: existing.updatedAt || new Date().toISOString(),
      excludedChatIds: Array.isArray(existing.excludedChatIds) ? existing.excludedChatIds : [],
      manualProjectLinks:
        existing.manualProjectLinks && typeof existing.manualProjectLinks === 'object'
          ? existing.manualProjectLinks
          : {},
      entries: existing.entries,
      derivedNotes: Array.isArray(existing.derivedNotes) ? existing.derivedNotes : [],
    };
  }
  const empty = createEmptyUniversalMemoryStore();
  await writeScopedJson(UNIVERSAL_MEMORY_PATH, empty);
  return empty;
}

export async function saveUniversalMemoryStore(
  store: UniversalMemoryStore,
  scope: NovaStorageProfile = 'authenticated'
): Promise<UniversalMemoryStore> {
  const next: UniversalMemoryStore = {
    ...store,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
  };
  if (scope === 'guest') {
    await writeGuestJson(GUEST_PATHS.universalMemoryFile, next);
    return next;
  }
  await writeScopedJson(UNIVERSAL_MEMORY_PATH, next);
  return next;
}

/**
 * Incrementally indexes local conversations into structured, compact entries & derived notes.
 * Automatically purges any deleted conversations and respects exclusion flags.
 */
export function buildSyncedUniversalMemoryStore(params: {
  currentStore: UniversalMemoryStore;
  sessions: NovaChatSession[];
  conversations: NovaMessage[];
  projects: NovaProject[];
}): { store: UniversalMemoryStore; changed: boolean } {
  const { currentStore, sessions, conversations, projects } = params;
  const activeSessionIds = new Set(sessions.map((s) => s.id));
  const excludedSet = new Set(
    currentStore.excludedChatIds.filter((id) => activeSessionIds.has(id))
  );

  const msgsByChat = new Map<string, NovaMessage[]>();
  for (const m of conversations) {
    const cid = m.chatId || sessions[0]?.id;
    if (!cid || !activeSessionIds.has(cid)) continue;
    if (!msgsByChat.has(cid)) msgsByChat.set(cid, []);
    msgsByChat.get(cid)!.push(m);
  }

  const prevByChat = new Map(currentStore.entries.map((e) => [e.chatId, e]));
  const nextEntries: UniversalChatIndexEntry[] = [];
  const nextManualLinks: Record<string, string[]> = {};
  const retainedNotesByChat = new Map<string, DerivedChatKnowledgeNote[]>();

  // Retain user-edited notes ONLY for chats that still exist and are not excluded
  for (const note of currentStore.derivedNotes) {
    if (!activeSessionIds.has(note.sourceChatId) || excludedSet.has(note.sourceChatId)) continue;
    const list = retainedNotesByChat.get(note.sourceChatId) || [];
    list.push(note);
    retainedNotesByChat.set(note.sourceChatId, list);
  }

  let changed = currentStore.entries.some((e) => !activeSessionIds.has(e.chatId));
  const projectSig = projects.map((p) => `${p.id || ''}:${p.name}`).join('|');

  for (const session of sessions) {
    const manualLinks = currentStore.manualProjectLinks[session.id] || [];
    if (manualLinks.length > 0) nextManualLinks[session.id] = manualLinks;

    const msgs = (msgsByChat.get(session.id) || []).filter((m) => (m.text || '').trim().length > 0);
    if (msgs.length === 0) continue;

    const isExcluded = excludedSet.has(session.id);
    const sigSource = `${session.title}|${session.lastActivityAt}|${isExcluded}|${manualLinks.join(',')}|${projectSig}|${msgs
      .map((m) => `${m.id || ''}:${m.date}:${m.text.length}:${m.text.slice(0, 48)}`)
      .join(';')}`;
    const contentHash = computeSimpleHash(sigSource);
    const prevEntry = prevByChat.get(session.id);

    if (prevEntry && prevEntry.contentHash === contentHash) {
      nextEntries.push(prevEntry);
      continue;
    }

    changed = true;
    const fullText = [session.title, ...msgs.map((m) => m.text)].join('\n');

    // Top TF tokens as topics
    const freq = new Map<string, number>();
    for (const tok of extractTokens(fullText)) {
      freq.set(tok, (freq.get(tok) || 0) + 1);
    }
    const topics = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([word]) => word);

    const decisions: string[] = [];
    const solutions: string[] = [];
    const codeSnippets: DerivedChatCodeSnippet[] = [];
    const searchableChunks: UniversalChatChunk[] = [];

    for (const msg of msgs) {
      const blocks = extractCodeBlocks(msg.text, msg.date);
      for (const blk of blocks) {
        if (codeSnippets.length < 6) codeSnippets.push(blk);
      }
      for (const sentence of extractSentences(msg.text)) {
        if (DECISION_RE.test(sentence) && decisions.length < 6 && !decisions.includes(sentence)) {
          decisions.push(sentence);
          searchableChunks.push({
            id: `chk_d_${computeSimpleHash(sentence).slice(0, 8)}`,
            kind: 'decision',
            text: sentence,
            date: msg.date,
            messageId: msg.id,
          });
        }
        if (SOLUTION_RE.test(sentence) && solutions.length < 6 && !solutions.includes(sentence)) {
          solutions.push(sentence);
          searchableChunks.push({
            id: `chk_s_${computeSimpleHash(sentence).slice(0, 8)}`,
            kind: 'solution',
            text: sentence,
            date: msg.date,
            messageId: msg.id,
          });
        }
      }

      // Add compact turn excerpt (max 240 chars) for general semantic/keyword lookup
      const cleanTurn = msg.text.replace(/```[\s\S]*?```/g, '[codice]').replace(/\s+/g, ' ').trim();
      if (cleanTurn.length >= 16) {
        searchableChunks.push({
          id: `chk_t_${computeSimpleHash(`${msg.id || msg.date}:${cleanTurn}`).slice(0, 8)}`,
          kind: 'turn',
          text: `${msg.role === 'user' ? 'Utente' : 'NOVA'}: ${cleanTurn.slice(0, 240)}`,
          date: msg.date,
          messageId: msg.id,
        });
      }
    }

    const firstUser = msgs.find((m) => m.role === 'user')?.text.replace(/\s+/g, ' ').trim() || '';
    const lastAssistant =
      [...msgs].reverse().find((m) => m.role === 'assistant')?.text.replace(/\s+/g, ' ').trim() ||
      '';
    const condensedSummary = [
      session.title && session.title !== 'Nuova chat' ? `Tema: ${session.title}.` : '',
      firstUser ? `Richiesta: ${firstUser.slice(0, 140)}.` : '',
      lastAssistant ? `Conclusione: ${lastAssistant.slice(0, 180)}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const { linkedProjectIds, linkedProjectNames } = matchProjectsForText(
      fullText,
      projects,
      manualLinks
    );

    const entry: UniversalChatIndexEntry = {
      chatId: session.id,
      title: session.title || 'Chat senza titolo',
      startedAt: session.startedAt,
      lastActivityAt: session.lastActivityAt,
      messageCount: msgs.length,
      excluded: isExcluded,
      topics,
      decisions,
      solutions,
      codeSnippets,
      linkedProjectIds,
      linkedProjectNames,
      condensedSummary: condensedSummary.slice(0, 420),
      searchableChunks: searchableChunks.slice(-28),
      contentHash,
      indexedAt: new Date().toISOString(),
    };
    nextEntries.push(entry);

    // Refresh auto-derived notes for this chat if not excluded
    if (!isExcluded) {
      const now = new Date().toISOString();
      const autoNotes: DerivedChatKnowledgeNote[] = [];
      for (const dec of decisions.slice(0, 3)) {
        autoNotes.push({
          id: `note_dec_${computeSimpleHash(`${session.id}:${dec}`).slice(0, 10)}`,
          sourceChatId: session.id,
          sourceChatTitle: entry.title,
          sourceDate: entry.lastActivityAt,
          kind: 'decision',
          text: dec,
          linkedProjectNames,
          createdAt: now,
          updatedAt: now,
        });
      }
      for (const sol of solutions.slice(0, 3)) {
        autoNotes.push({
          id: `note_sol_${computeSimpleHash(`${session.id}:${sol}`).slice(0, 10)}`,
          sourceChatId: session.id,
          sourceChatTitle: entry.title,
          sourceDate: entry.lastActivityAt,
          kind: 'solution',
          text: sol,
          linkedProjectNames,
          createdAt: now,
          updatedAt: now,
        });
      }
      for (const code of codeSnippets.slice(0, 2)) {
        autoNotes.push({
          id: `note_code_${computeSimpleHash(`${session.id}:${code.id}`).slice(0, 10)}`,
          sourceChatId: session.id,
          sourceChatTitle: entry.title,
          sourceDate: code.date,
          kind: 'code_snippet',
          text: `[${code.language}] ${code.preview}`,
          linkedProjectNames,
          createdAt: now,
          updatedAt: now,
        });
      }

      const existingNotes = retainedNotesByChat.get(session.id) || [];
      const byId = new Map(existingNotes.map((n) => [n.id, n]));
      for (const n of autoNotes) {
        if (!byId.has(n.id)) byId.set(n.id, n);
      }
      retainedNotesByChat.set(session.id, Array.from(byId.values()));
    }
  }

  const nextDerivedNotes = Array.from(retainedNotesByChat.values())
    .flat()
    .sort((a, b) => (Date.parse(b.sourceDate) || 0) - (Date.parse(a.sourceDate) || 0))
    .slice(0, 120);

  if (nextDerivedNotes.length !== currentStore.derivedNotes.length) {
    changed = true;
  }

  const sortedEntries = nextEntries.sort(
    (a, b) => (Date.parse(b.lastActivityAt) || 0) - (Date.parse(a.lastActivityAt) || 0)
  );

  return {
    changed,
    store: {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      excludedChatIds: Array.from(excludedSet),
      manualProjectLinks: nextManualLinks,
      entries: sortedEntries,
      derivedNotes: nextDerivedNotes,
    },
  };
}

/**
 * Searches across ALL non-excluded local chats and returns strictly the most relevant,
 * compact snippets attributed with chat title and date (never dumping whole archives).
 */
export function searchUniversalChatMemory(
  store: UniversalMemoryStore,
  query: string,
  options?: {
    excludeChatId?: string;
    limit?: number;
    projectFilter?: string;
  }
): UniversalChatHit[] {
  const limit = options?.limit ?? 6;
  const excludeChatId = options?.excludeChatId;
  const projectFilter = options?.projectFilter?.toLowerCase().trim();
  const excludedSet = new Set(store.excludedChatIds);

  const queryLower = query.toLowerCase().trim();
  const queryTokens = extractTokens(queryLower);
  if (!queryLower && !projectFilter) {
    return store.entries
      .filter((e) => !e.excluded && !excludedSet.has(e.chatId) && e.chatId !== excludeChatId)
      .slice(0, limit)
      .map((e) => ({
        id: `hit_${e.chatId}`,
        chatId: e.chatId,
        chatTitle: e.title,
        date: e.lastActivityAt,
        kind: 'summary',
        excerpt: e.condensedSummary,
        matchedTopics: e.topics.slice(0, 4),
        linkedProjectNames: e.linkedProjectNames,
        score: 1,
      }));
  }

  const hits: UniversalChatHit[] = [];

  // Search curated/edited derived notes first (higher signal)
  for (const note of store.derivedNotes) {
    if (excludedSet.has(note.sourceChatId) || note.sourceChatId === excludeChatId) continue;
    if (
      projectFilter &&
      !note.linkedProjectNames.some((p) => p.toLowerCase().includes(projectFilter))
    ) {
      continue;
    }
    const hay = `${note.text} ${note.sourceChatTitle} ${note.linkedProjectNames.join(' ')}`.toLowerCase();
    let score = 0;
    for (const tok of queryTokens) {
      if (hay.includes(tok)) score += 3;
    }
    if (queryLower.length >= 6 && hay.includes(queryLower)) score += 5;
    if (note.kind === 'decision' || note.kind === 'solution') score += 1.5;

    if (score >= 3) {
      hits.push({
        id: note.id,
        chatId: note.sourceChatId,
        chatTitle: note.sourceChatTitle,
        date: note.sourceDate,
        kind: note.kind,
        excerpt: note.text.slice(0, 260),
        matchedTopics: note.linkedProjectNames,
        linkedProjectNames: note.linkedProjectNames,
        score,
      });
    }
  }

  // Search indexed chunks & condensed chat summaries
  for (const entry of store.entries) {
    if (entry.excluded || excludedSet.has(entry.chatId) || entry.chatId === excludeChatId) {
      continue;
    }
    if (
      projectFilter &&
      !entry.linkedProjectNames.some((p) => p.toLowerCase().includes(projectFilter))
    ) {
      continue;
    }

    let bestChunkText = entry.condensedSummary;
    let bestChunkKind: UniversalChatHit['kind'] = 'summary';
    let bestChunkDate = entry.lastActivityAt;
    let bestChunkScore = 0;
    const matchedTopics: string[] = [];

    for (const tok of queryTokens) {
      if (entry.topics.some((t) => t.includes(tok))) matchedTopics.push(tok);
      if (entry.title.toLowerCase().includes(tok)) bestChunkScore += 2.5;
      if (entry.linkedProjectNames.some((p) => p.toLowerCase().includes(tok))) {
        bestChunkScore += 3;
      }
    }

    for (const chk of entry.searchableChunks) {
      const lower = chk.text.toLowerCase();
      let s = 0;
      for (const tok of queryTokens) {
        if (lower.includes(tok)) s += 2.5;
      }
      if (queryLower.length >= 6 && lower.includes(queryLower)) s += 5;
      if (chk.kind === 'decision' || chk.kind === 'solution') s += 1;
      if (s > bestChunkScore) {
        bestChunkScore = s;
        bestChunkText = chk.text;
        bestChunkKind = chk.kind === 'turn' ? 'turn' : chk.kind;
        bestChunkDate = chk.date;
      }
    }

    // Also match code snippets if user asks for code/funzione/componente
    if (/codice|snippet|funzion|esempio|component|hook|api/i.test(queryLower)) {
      for (const code of entry.codeSnippets) {
        const lowerCode = `${code.language} ${code.preview}`.toLowerCase();
        const codeHits = queryTokens.filter((t) => lowerCode.includes(t)).length;
        if (codeHits > 0) {
          const codeScore = codeHits * 3 + 2;
          if (codeScore > bestChunkScore) {
            bestChunkScore = codeScore;
            bestChunkKind = 'code_snippet';
            bestChunkText = `[${code.language}] ${code.preview}`;
            bestChunkDate = code.date;
          }
        }
      }
    }

    if (bestChunkScore >= 2.5) {
      hits.push({
        id: `uchat_${entry.chatId}_${bestChunkKind}`,
        chatId: entry.chatId,
        chatTitle: entry.title,
        date: bestChunkDate,
        kind: bestChunkKind,
        excerpt: bestChunkText.slice(0, 280),
        matchedTopics: matchedTopics.slice(0, 5),
        linkedProjectNames: entry.linkedProjectNames,
        score: bestChunkScore,
      });
    }
  }

  // Deduplicate keeping top hit per chat+kind while prioritizing diversity across chats
  const seenExcerpts = new Set<string>();
  const perChatCount = new Map<string, number>();
  const finalHits: UniversalChatHit[] = [];

  for (const hit of hits.sort((a, b) => b.score - a.score)) {
    const key = `${hit.chatId}:${hit.excerpt.slice(0, 60)}`;
    if (seenExcerpts.has(key)) continue;
    const count = perChatCount.get(hit.chatId) || 0;
    if (count >= 2) continue;
    seenExcerpts.add(key);
    perChatCount.set(hit.chatId, count + 1);
    finalHits.push(hit);
    if (finalHits.length >= limit) break;
  }

  return finalHits;
}

/**
 * Formats ONLY top-K pertinent cross-chat hits into NovaMemory items accepted by /api/chat
 * without touching server.ts or transmitting the entire chat archive.
 */
export function buildCrossChatMemoriesForRequest(
  store: UniversalMemoryStore,
  query: string,
  activeChatId: string | undefined,
  maxItems = 5
): NovaMemory[] {
  const hits = searchUniversalChatMemory(store, query, {
    excludeChatId: activeChatId,
    limit: maxItems,
  });

  return hits.map((hit) => {
    const dateLabel = new Date(hit.date).toLocaleDateString('it-IT', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const kindLabel =
      hit.kind === 'decision'
        ? 'Decisione'
        : hit.kind === 'solution'
          ? 'Soluzione tecnica'
          : hit.kind === 'code_snippet'
            ? 'Codice'
            : 'Conversazione';
    return {
      id: `uchat_${hit.chatId}_${computeSimpleHash(hit.excerpt).slice(0, 6)}`,
      category: `Memoria Universale · Chat "${hit.chatTitle}" (${dateLabel})`,
      date: hit.date,
      text: `[${kindLabel} da chat "${hit.chatTitle}" del ${dateLabel}] ${hit.excerpt}`,
    };
  });
}

export function reconstructProjectTimeline(
  store: UniversalMemoryStore,
  projectName: string,
  projectDescription?: string
): ProjectCrossChatTimeline {
  const needle = projectName.trim().toLowerCase();
  const excludedSet = new Set(store.excludedChatIds);

  const matchingChats = store.entries
    .filter((entry) => !entry.excluded && !excludedSet.has(entry.chatId))
    .filter((entry) => {
      if (entry.linkedProjectNames.some((n) => n.toLowerCase() === needle)) return true;
      const hay = `${entry.title} ${entry.condensedSummary} ${entry.topics.join(' ')}`.toLowerCase();
      return needle.length >= 3 && hay.includes(needle);
    })
    .sort((a, b) => (Date.parse(a.startedAt) || 0) - (Date.parse(b.startedAt) || 0));

  const decisions: ProjectCrossChatTimeline['decisions'] = [];
  const solutions: ProjectCrossChatTimeline['solutions'] = [];
  const codeSnippets: ProjectCrossChatTimeline['codeSnippets'] = [];

  for (const chat of matchingChats) {
    for (const d of chat.decisions) {
      decisions.push({ text: d, chatId: chat.chatId, chatTitle: chat.title, date: chat.lastActivityAt });
    }
    for (const s of chat.solutions) {
      solutions.push({ text: s, chatId: chat.chatId, chatTitle: chat.title, date: chat.lastActivityAt });
    }
    for (const c of chat.codeSnippets) {
      codeSnippets.push({
        language: c.language,
        preview: c.preview,
        chatId: chat.chatId,
        chatTitle: chat.title,
        date: c.date,
      });
    }
  }

  return {
    projectName,
    projectDescription,
    totalChats: matchingChats.length,
    decisions,
    solutions,
    codeSnippets,
    chats: matchingChats.map((c) => ({
      chatId: c.chatId,
      title: c.title,
      startedAt: c.startedAt,
      lastActivityAt: c.lastActivityAt,
      messageCount: c.messageCount,
      condensedSummary: c.condensedSummary,
    })),
  };
}
