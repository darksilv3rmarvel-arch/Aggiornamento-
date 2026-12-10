import type { NovaMemory, NovaMessage } from '../types/nova';

export interface BuiltChatRequestContext {
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  conversationDigest: string;
  mergedMemories: NovaMemory[];
}

function normalizeMemoryDedupKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^a-zàèéìòù0-9]+/gi, ' ')
    .trim()
    .slice(0, 180);
}

function formatHistoryTurnText(msg: NovaMessage): string {
  const parts: string[] = [];
  const rawText = (msg.text || '').trim();
  if (rawText) {
    parts.push(rawText);
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
    const names = msg.attachments
      .map((a) => a.name)
      .filter(Boolean)
      .join(', ');
    if (names) {
      parts.push(`[File allegati: ${names}]`);
    }
  }
  if (msg.publishedSlot?.slot && msg.publishedSlot?.url) {
    parts.push(
      `[App pubblicata nello slot "${msg.publishedSlot.slot}": ${msg.publishedSlot.url}]`
    );
  }
  return parts.join('\n').trim();
}

export function buildChatRequestContext(params: {
  activeMessages: NovaMessage[];
  personalMemories: NovaMemory[];
  crossChatMemories: NovaMemory[];
  maxRecentTurns?: number;
}): BuiltChatRequestContext {
  const maxRecentTurns = params.maxRecentTurns ?? 20;

  // 1. Filter out UI error bubbles / empty placeholders and keep clean contextual turns
  const validTurns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const msg of params.activeMessages) {
    if (!msg || msg.isError) continue;
    const text = formatHistoryTurnText(msg);
    if (!text) continue;
    const prev = validTurns[validTurns.length - 1];
    if (prev && prev.role === msg.role && prev.text === text) {
      continue;
    }
    validTurns.push({ role: msg.role, text });
  }

  const history = validTurns.slice(-maxRecentTurns);

  // 2. Preserve opening goal & earliest context for long conversations (> maxRecentTurns)
  let conversationDigest = '';
  if (validTurns.length > maxRecentTurns) {
    const earlierTurns = validTurns.slice(0, validTurns.length - maxRecentTurns);
    const firstUser = earlierTurns.find((t) => t.role === 'user');
    const selected: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    if (firstUser) {
      selected.push(firstUser);
    }
    for (const turn of earlierTurns) {
      if (turn === firstUser) continue;
      if (selected.length >= 4) break;
      if (turn.text.length >= 20) {
        selected.push(turn);
      }
    }
    conversationDigest = selected
      .map((t) => {
        const label = t.role === 'user' ? 'Utente' : 'NOVA';
        const snippet = t.text.replace(/\s+/g, ' ').slice(0, 180);
        return `- ${label}: ${snippet}${t.text.length > 180 ? '...' : ''}`;
      })
      .join('\n')
      .slice(0, 820);
  }

  // 3. Deduplicate personal & cross-chat memories preserving personal embeddings first
  const seenKeys = new Set<string>();
  const uniquePersonal: NovaMemory[] = [];
  for (const m of params.personalMemories) {
    if (!m || typeof m.text !== 'string' || !m.text.trim()) continue;
    const key = normalizeMemoryDedupKey(m.text);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniquePersonal.push(m);
  }

  const uniqueCrossChat: NovaMemory[] = [];
  for (const m of params.crossChatMemories) {
    if (!m || typeof m.text !== 'string' || !m.text.trim()) continue;
    const key = normalizeMemoryDedupKey(m.text);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueCrossChat.push(m);
  }

  const personalQuota = Math.max(0, 100 - uniqueCrossChat.length);
  const mergedMemories = [
    ...uniquePersonal.slice(0, personalQuota),
    ...uniqueCrossChat,
  ];

  return {
    history,
    conversationDigest,
    mergedMemories,
  };
}
