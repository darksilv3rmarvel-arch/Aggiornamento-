import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Brain,
  CheckSquare,
  FolderKanban,
  MessageSquare,
  Search,
  X,
} from 'lucide-react';
import type { NovaBrain, NovaPage } from '../types/nova';

type SearchScope = 'all' | 'chat' | 'memory' | 'projects';

export interface SearchResultItem {
  id: string;
  scope: Exclude<SearchScope, 'all'>;
  targetPage: NovaPage;
  title: string;
  snippet: string;
  meta: string;
  timestamp: number;
  queryMatchText: string;
  chatId?: string;
  messageId?: string;
}

interface GlobalSearchModalProps {
  brain: NovaBrain;
  onNavigateFromSearch: (
    page: NovaPage,
    filterHint?: string,
    extra?: { chatId?: string; focusMessageId?: string }
  ) => void;
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, i) =>
    regex.test(part) ? (
      <mark key={i} className="rounded bg-[#4F6DF5]/35 px-0.5 text-white">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export const GlobalSearchControl: React.FC<GlobalSearchModalProps> = ({
  brain,
  onNavigateFromSearch,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  const allItems = useMemo<SearchResultItem[]>(() => {
    const items: SearchResultItem[] = [];

    const sessionMap = new Map(
      (brain.chatSessions || []).map((s) => [s.id, s])
    );

    brain.conversations.forEach((msg, idx) => {
      if (!msg.text?.trim()) return;
      const ts = Date.parse(msg.date) || 0;
      const session = msg.chatId ? sessionMap.get(msg.chatId) : undefined;
      items.push({
        id: `chat-${msg.id || idx}`,
        scope: 'chat',
        targetPage: 'chat',
        title: msg.role === 'user' ? 'Tu in Chat' : `${brain.identity.name || 'NOVA'} in Chat`,
        snippet: msg.text,
        meta: `${session ? `Chat: ${session.title}` : 'Conversazione'} · ${
          ts ? new Date(ts).toLocaleDateString('it-IT') : 'Recente'
        }`,
        timestamp: ts,
        queryMatchText: `${msg.text} ${session?.title || ''}`,
        chatId: msg.chatId,
        messageId: msg.id,
      });
    });

    brain.memories.forEach((mem) => {
      const ts = Date.parse(mem.date) || 0;
      items.push({
        id: `mem-${mem.id}`,
        scope: 'memory',
        targetPage: 'memory',
        title: mem.category || 'Ricordo personale',
        snippet: mem.text,
        meta: `Memoria · ${
          ts ? new Date(ts).toLocaleDateString('it-IT') : 'Salvato'
        }`,
        timestamp: ts,
        queryMatchText: `${mem.text} ${mem.category || ''}`,
      });
    });

    brain.projects.forEach((proj, idx) => {
      const ts = Date.parse(proj.date) || 0;
      items.push({
        id: `proj-${proj.id || idx}`,
        scope: 'projects',
        targetPage: 'projects',
        title: proj.name,
        snippet: proj.description || 'Nessuna descrizione',
        meta: `Progetto · ${
          ts ? new Date(ts).toLocaleDateString('it-IT') : 'Attivo'
        }`,
        timestamp: ts,
        queryMatchText: `${proj.name} ${proj.description || ''}`,
      });
    });

    brain.tasks.forEach((task, idx) => {
      items.push({
        id: `task-${task.id || idx}`,
        scope: 'projects',
        targetPage: 'projects',
        title: task.text,
        snippet: task.done ? 'Attività completata' : 'Attività aperta',
        meta: `Attività · ${task.done ? 'Completata' : 'Aperta'}`,
        timestamp: 0,
        queryMatchText: task.text,
      });
    });

    return items.sort((a, b) => b.timestamp - a.timestamp);
  }, [brain]);

  const matchingItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.queryMatchText.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q)
    );
  }, [allItems, query]);

  const counts = useMemo(() => {
    return {
      all: matchingItems.length,
      chat: matchingItems.filter((i) => i.scope === 'chat').length,
      memory: matchingItems.filter((i) => i.scope === 'memory').length,
      projects: matchingItems.filter((i) => i.scope === 'projects').length,
    };
  }, [matchingItems]);

  const visibleItems = useMemo(() => {
    const filtered =
      scope === 'all'
        ? matchingItems
        : matchingItems.filter((item) => item.scope === scope);
    return filtered.slice(0, 40);
  }, [matchingItems, scope]);

  const handleSelect = (item: SearchResultItem) => {
    setIsOpen(false);
    onNavigateFromSearch(
      item.targetPage,
      item.scope === 'memory' ? query.trim() || item.snippet.slice(0, 32) : undefined,
      item.scope === 'chat'
        ? { chatId: item.chatId, focusMessageId: item.messageId }
        : undefined
    );
  };

  const scopeIcon = (item: SearchResultItem) => {
    if (item.scope === 'chat') return <MessageSquare className="h-4 w-4 text-[#8CA4FF]" />;
    if (item.scope === 'memory') return <Brain className="h-4 w-4 text-[#8CA4FF]" />;
    if (item.id.startsWith('task-')) return <CheckSquare className="h-4 w-4 text-[#8CA4FF]" />;
    return <FolderKanban className="h-4 w-4 text-[#8CA4FF]" />;
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="Ricerca globale"
        title="Cerca in chat, memoria e progetti (Ctrl+K)"
        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center gap-2 rounded-lg border border-white/12 bg-[#141C2E] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#4F6DF5]/60 hover:bg-[#1B253C] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Search className="h-3.5 w-3.5 text-[#8CA4FF]" />
        <span className="hidden sm:inline">Cerca</span>
      </button>

      {isOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 pt-4 sm:pt-20"
          role="dialog"
          aria-modal="true"
          aria-labelledby="global-search-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
        >
          <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0F1522] shadow-2xl">
            <h2 id="global-search-title" className="sr-only">
              Ricerca globale in NOVA
            </h2>

            {/* Search Input Bar */}
            <div className="flex items-center gap-3 border-b border-white/10 bg-[#121826] px-4 py-3.5">
              <Search className="h-4 w-4 shrink-0 text-[#8CA4FF]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cerca nelle conversazioni, nei ricordi o nei progetti..."
                className="flex-1 bg-transparent text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="rounded-md px-2 py-1 text-xs text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                >
                  Pulisci
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                aria-label="Chiudi ricerca"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scope Filter Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/8 bg-[#0D1320] px-4 py-2.5">
              {(
                [
                  ['all', 'Tutti', counts.all],
                  ['chat', 'Chat', counts.chat],
                  ['memory', 'Memoria', counts.memory],
                  ['projects', 'Progetti e Attività', counts.projects],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setScope(key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    scope === key
                      ? 'bg-[#4F6DF5] text-white'
                      : 'text-[#9BAAC4] hover:bg-white/5 hover:text-[#EDF1FA]'
                  }`}
                >
                  <span>{label}</span>
                  <span className="tabular-nums opacity-80">{count}</span>
                </button>
              ))}
            </div>

            {/* Results List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {visibleItems.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-[#EDF1FA]">
                    Nessun risultato trovato
                  </p>
                  <p className="mt-1 text-xs text-[#9BAAC4]">
                    {allItems.length === 0
                      ? 'Non ci sono ancora conversazioni, ricordi o progetti salvati.'
                      : 'Prova con parole chiave diverse o cambia filtro.'}
                  </p>
                </div>
              ) : (
                visibleItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item)}
                    className="group flex w-full items-start justify-between gap-3 rounded-xl border border-white/8 bg-[#121826] p-3.5 text-left transition-colors hover:border-[#4F6DF5]/45 hover:bg-[#161E31] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1A243B]">
                        {scopeIcon(item)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#EDF1FA] truncate">
                          {highlightMatch(item.title, query)}
                        </p>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#AAB8CE]">
                          {highlightMatch(item.snippet, query)}
                        </p>
                        <p className="mt-1.5 text-[11px] text-[#7D8DA8] tabular-nums">
                          {item.meta}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-[#64748B] transition-transform group-hover:translate-x-0.5 group-hover:text-[#EDF1FA]" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
