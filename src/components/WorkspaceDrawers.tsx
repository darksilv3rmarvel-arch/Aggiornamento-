import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
  Clock,
  Eye,
  EyeOff,
  FolderKanban,
  FolderPlus,
  History,
  MessageSquare,
  MessageSquarePlus,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { NovaBrain, NovaChatSession, NovaMessage } from '../types/nova';

interface ChatHistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  brain: NovaBrain;
  excludedChatIds?: string[];
  onToggleExcludeChat?: (chatId: string) => void;
  onNewChat: () => void;
  onSelectChat: (chatId: string, focusMessageId?: string) => void;
  onTogglePinChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
  onClearUnpinnedChats: () => void;
}

function formatDayLabel(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (!ts) return 'Recenti';
  const d = new Date(ts);
  const now = new Date();
  const todayStr = now.toLocaleDateString('it-IT');
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayStr = yesterday.toLocaleDateString('it-IT');
  const dateStr = d.toLocaleDateString('it-IT');
  if (dateStr === todayStr) return 'Oggi';
  if (dateStr === yesterdayStr) return 'Ieri';
  return d.toLocaleDateString('it-IT', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeLabel(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (!ts) return '--:--';
  return new Date(ts).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface SessionCardModel {
  session: NovaChatSession;
  messages: NovaMessage[];
  lastMessage?: NovaMessage;
  matchedMessageId?: string;
  previewText: string;
}

export const ChatHistoryDrawer: React.FC<ChatHistoryDrawerProps> = ({
  isOpen,
  onClose,
  brain,
  excludedChatIds = [],
  onToggleExcludeChat,
  onNewChat,
  onSelectChat,
  onTogglePinChat,
  onDeleteChat,
  onClearUnpinnedChats,
}) => {
  const [filter, setFilter] = useState('');
  const [tab, setTab] = useState<'all' | 'pinned'>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmClear(false);
      setConfirmDeleteId(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const allSessions = useMemo<SessionCardModel[]>(() => {
    const sessions = brain.chatSessions || [];
    const msgsByChat = new Map<string, NovaMessage[]>();

    for (const msg of brain.conversations) {
      const cid = msg.chatId || sessions[0]?.id;
      if (!cid) continue;
      if (!msgsByChat.has(cid)) msgsByChat.set(cid, []);
      msgsByChat.get(cid)!.push(msg);
    }

    const q = filter.trim().toLowerCase();

    return [...sessions]
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) {
          return a.pinned ? -1 : 1;
        }
        return (Date.parse(b.lastActivityAt) || 0) - (Date.parse(a.lastActivityAt) || 0);
      })
      .map((session) => {
        const messages = msgsByChat.get(session.id) || [];
        const lastMessage = messages[messages.length - 1];
        const matchedMsg = q
          ? [...messages]
              .reverse()
              .find(
                (m) =>
                  (m.text || '').toLowerCase().includes(q) ||
                  m.attachments?.some((a) => a.name.toLowerCase().includes(q))
              )
          : undefined;

        const snippetSource = matchedMsg || lastMessage;
        let previewText = 'Chat vuota — premi Riprendi per iniziare a scrivere';
        if (snippetSource) {
          const speaker = snippetSource.role === 'user' ? 'Tu' : brain.identity.name || 'NOVA';
          const body =
            snippetSource.text.trim() ||
            (snippetSource.attachments?.length
              ? `Allegati: ${snippetSource.attachments.map((a) => a.name).join(', ')}`
              : 'Messaggio');
          previewText = `${speaker}: ${body}`;
        }

        return {
          session,
          messages,
          lastMessage,
          matchedMessageId: matchedMsg?.id,
          previewText,
        };
      })
      .filter((entry) => {
        if (tab === 'pinned' && !entry.session.pinned) return false;
        if (!q) return true;
        const titleMatch = entry.session.title.toLowerCase().includes(q);
        return titleMatch || Boolean(entry.matchedMessageId);
      });
  }, [brain.chatSessions, brain.conversations, brain.identity.name, filter, tab]);

  const totalSessions = brain.chatSessions?.length || 0;
  const pinnedCount = useMemo(
    () => (brain.chatSessions || []).filter((s) => s.pinned).length,
    [brain.chatSessions]
  );
  const unpinnedCount = Math.max(0, totalSessions - pinnedCount);

  const grouped = useMemo(() => {
    const buckets: Array<{ label: string; items: SessionCardModel[] }> = [];
    const map = new Map<string, SessionCardModel[]>();

    for (const item of allSessions) {
      const label =
        tab === 'all' && item.session.pinned
          ? 'Chat memorizzate'
          : formatDayLabel(item.session.startedAt);
      if (!map.has(label)) {
        const arr: SessionCardModel[] = [];
        map.set(label, arr);
        buckets.push({ label, items: arr });
      }
      map.get(label)!.push(item);
    }
    return buckets;
  }, [allSessions, tab]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-start bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="left-history-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="flex h-[100dvh] w-[90vw] max-w-sm flex-col border-r border-white/12 bg-[#0F1522] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#121826] px-4 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <History className="h-5 w-5 shrink-0 text-[#8CA4FF]" />
            <div className="min-w-0">
              <h2
                id="left-history-drawer-title"
                className="text-base font-semibold text-[#EDF1FA] truncate"
              >
                Cronologia chat
              </h2>
              <p className="text-xs text-[#9BAAC4] tabular-nums">
                {totalSessions} chat salvate · {pinnedCount}{' '}
                {pinnedCount === 1 ? 'memorizzata' : 'memorizzate'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/12 bg-[#161E31] text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white cursor-pointer shrink-0"
            aria-label="Chiudi cronologia chat"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search, New Chat & Filter Tabs */}
        <div className="shrink-0 space-y-2.5 border-b border-white/8 bg-[#0D1320] px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Cerca chat per titolo o contenuto..."
              className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#141D2F] pl-9 pr-3 py-1.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onClose();
              }}
              className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer whitespace-nowrap"
            >
              <MessageSquarePlus className="h-4 w-4" />
              <span>Nuova chat</span>
            </button>

            {unpinnedCount > 0 &&
              (confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearUnpinnedChats();
                      setConfirmClear(false);
                    }}
                    className="min-h-[40px] rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer whitespace-nowrap"
                  >
                    Elimina libere
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[40px] rounded-xl border border-white/12 bg-[#161E31] px-2.5 py-2 text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  title={
                    pinnedCount > 0
                      ? 'Elimina solo le chat non memorizzate'
                      : 'Elimina tutte le chat'
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-red-500/40 hover:text-red-300 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Svuota</span>
                </button>
              ))}
          </div>

          {/* Tutte / Memorizzate tabs */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/8 bg-[#12192A] p-1">
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                tab === 'all'
                  ? 'bg-[#223052] text-white'
                  : 'text-[#9BAAC4] hover:text-[#EDF1FA]'
              }`}
            >
              Tutte ({totalSessions})
            </button>
            <button
              type="button"
              onClick={() => setTab('pinned')}
              className={`min-h-[32px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                tab === 'pinned'
                  ? 'bg-[#223052] text-white'
                  : 'text-[#9BAAC4] hover:text-[#EDF1FA]'
              }`}
            >
              <BookmarkCheck className="h-3.5 w-3.5 text-amber-300" />
              <span>Memorizzate ({pinnedCount})</span>
            </button>
          </div>
        </div>

        {/* Chat-by-Chat Session List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#9BAAC4] space-y-2">
              <p>
                {tab === 'pinned'
                  ? 'Nessuna chat memorizzata al momento.'
                  : filter.trim()
                    ? 'Nessuna chat corrisponde alla ricerca.'
                    : 'Nessuna chat salvata.'}
              </p>
              {tab === 'pinned' && (
                <p className="text-xs text-[#7D8DA8]">
                  Premi &quot;Memorizza&quot; su una chat per conservarla qui in evidenza.
                </p>
              )}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.label} className="space-y-2.5">
                <p className="text-xs font-semibold text-[#8CA4FF] px-1">{group.label}</p>
                <div className="space-y-2.5">
                  {group.items.map(({ session, messages, matchedMessageId, previewText }) => {
                    const isActive = session.id === brain.activeChatId;
                    const startTime = formatTimeLabel(session.startedAt);
                    const startDay = formatDayLabel(session.startedAt);
                    const isConfirmingDelete = confirmDeleteId === session.id;

                    return (
                      <div
                        key={session.id}
                        className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
                          isActive
                            ? 'border-[#4F6DF5]/60 bg-[#16213B]'
                            : 'border-white/10 bg-[#12192A] hover:border-white/20'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectChat(session.id, matchedMessageId);
                            onClose();
                          }}
                          className="w-full text-left cursor-pointer group"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-semibold text-[#EDF1FA] group-hover:text-white line-clamp-1">
                              {session.title || 'Nuova chat'}
                            </h3>
                            <div className="flex items-center gap-1 shrink-0">
                              {isActive && (
                                <span className="rounded-md bg-[#4F6DF5]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#9CB3FF]">
                                  Attiva
                                </span>
                              )}
                              {session.pinned && (
                                <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                  <BookmarkCheck className="h-2.5 w-2.5" />
                                  <span>Salvata</span>
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9BAAC4] tabular-nums">
                            <span className="inline-flex items-center gap-1 text-[#CBD5E1]">
                              <Clock className="h-3 w-3 text-[#8CA4FF]" />
                              <span>Avviata alle {startTime}</span>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{startDay}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {messages.length}{' '}
                              {messages.length === 1 ? 'messaggio' : 'messaggi'}
                            </span>
                          </div>

                          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#AAB8CE]">
                            {previewText}
                          </p>
                        </button>

                        {/* Per-chat action bar: Riprendi / Memorizza / Cancella */}
                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/8 pt-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectChat(session.id, matchedMessageId);
                              onClose();
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#4F6DF5]/20 px-2.5 py-1 text-xs font-semibold text-[#A7BBFF] hover:bg-[#4F6DF5] hover:text-white transition-colors cursor-pointer"
                          >
                            <Play className="h-3 w-3" />
                            <span>Riprendi</span>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {onToggleExcludeChat && (
                              <button
                                type="button"
                                onClick={() => onToggleExcludeChat(session.id)}
                                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                                  excludedChatIds.includes(session.id)
                                    ? 'border-amber-400/45 bg-amber-950/35 text-amber-200 hover:bg-amber-950/55'
                                    : 'border-white/10 bg-[#161E31] text-[#CBD5E1] hover:border-[#4F6DF5]/40 hover:text-white'
                                }`}
                                title={
                                  excludedChatIds.includes(session.id)
                                    ? 'Esclusa dalla memoria universale (clicca per includere)'
                                    : 'Inclusa nella memoria universale (clicca per escludere)'
                                }
                              >
                                {excludedChatIds.includes(session.id) ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {excludedChatIds.includes(session.id) ? 'Esclusa' : 'Universale'}
                                </span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onTogglePinChat(session.id)}
                              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                                session.pinned
                                  ? 'border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                                  : 'border-white/10 bg-[#161E31] text-[#CBD5E1] hover:border-[#4F6DF5]/40 hover:text-white'
                              }`}
                              title={
                                session.pinned
                                  ? 'Rimuovi dai memorizzati'
                                  : 'Memorizza questa chat'
                              }
                            >
                              {session.pinned ? (
                                <BookmarkCheck className="h-3.5 w-3.5" />
                              ) : (
                                <Bookmark className="h-3.5 w-3.5" />
                              )}
                              <span>{session.pinned ? 'Memorizzata' : 'Memorizza'}</span>
                            </button>

                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteChat(session.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="min-h-[34px] rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                                >
                                  Elimina
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[34px] rounded-lg border border-white/10 bg-[#161E31] px-2 py-1 text-xs text-[#CBD5E1] cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(session.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:border-red-500/40 hover:text-red-300 transition-colors cursor-pointer"
                                aria-label={`Cancella chat ${session.title}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Cancella</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Sticky Bottom Close Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-white/10 bg-[#121826] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#1B263B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263552] cursor-pointer"
          >
            <X className="h-4 w-4" />
            <span>Chiudi cronologia</span>
          </button>
        </div>
      </aside>
    </div>,
    document.body
  );
};

interface ProjectsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  brain: NovaBrain;
  onAddProject: (name: string, description: string) => void;
  onDeleteProject: (index: number) => void;
  onToggleTask: (index: number) => void;
  onOpenProjectsPage: () => void;
  onAskNovaAboutProject: (projectName: string, description?: string) => void;
}

export const ProjectsDrawer: React.FC<ProjectsDrawerProps> = ({
  isOpen,
  onClose,
  brain,
  onAddProject,
  onDeleteProject,
  onToggleTask,
  onOpenProjectsPage,
  onAskNovaAboutProject,
}) => {
  const [showNewForm, setShowNewForm] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteIdx(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    onAddProject(projName, projDesc);
    setProjName('');
    setProjDesc('');
    setShowNewForm(false);
  };

  if (!isOpen) return null;

  const openTasks = brain.tasks
    .map((task, idx) => ({ task, idx }))
    .filter(({ task }) => !task.done);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="right-projects-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="flex h-[100dvh] w-[88vw] max-w-sm flex-col border-l border-white/12 bg-[#0F1522] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#121826] px-4 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderKanban className="h-5 w-5 shrink-0 text-[#8CA4FF]" />
            <div className="min-w-0">
              <h2
                id="right-projects-drawer-title"
                className="text-base font-semibold text-[#EDF1FA] truncate"
              >
                Elenco progetti
              </h2>
              <p className="text-xs text-[#9BAAC4] tabular-nums">
                {brain.projects.length}{' '}
                {brain.projects.length === 1 ? 'progetto' : 'progetti'} · {openTasks.length}{' '}
                attività aperte
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/12 bg-[#161E31] text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white cursor-pointer shrink-0"
            aria-label="Chiudi elenco progetti"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Quick Actions Bar */}
        <div className="shrink-0 space-y-3 border-b border-white/8 bg-[#0D1320] px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm((prev) => !prev)}
              className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4F6DF5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>{showNewForm ? 'Nascondi modulo' : 'Nuovo progetto'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProjectsPage();
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white cursor-pointer whitespace-nowrap"
            >
              <span>Gestisci tutti</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {showNewForm && (
            <form onSubmit={handleCreate} className="space-y-2 pt-1">
              <input
                type="text"
                value={projName}
                onChange={(e) => setProjName(e.target.value)}
                placeholder="Nome progetto..."
                className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#141D2F] px-3 py-2 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
              <textarea
                rows={2}
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                placeholder="Obiettivo o note brevi..."
                className="w-full rounded-xl border border-white/12 bg-[#141D2F] px-3 py-2 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!projName.trim()}
                className="min-h-[40px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Salva progetto</span>
              </button>
            </form>
          )}
        </div>

        {/* Projects & Open Tasks List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#8CA4FF] px-1">Progetti salvati</p>
            {brain.projects.length === 0 ? (
              <div className="rounded-xl border border-white/8 bg-[#12192A] p-4 text-xs text-[#9BAAC4] leading-relaxed">
                Nessun progetto salvato. Premi &quot;Nuovo progetto&quot; qui sopra per iniziare.
              </div>
            ) : (
              brain.projects.map((project, idx) => (
                <div
                  key={project.id || `${project.name}-${idx}`}
                  className="rounded-xl border border-white/8 bg-[#12192A] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#EDF1FA] break-words">
                        {project.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-[#7D8DA8] tabular-nums">
                        Creato il {new Date(project.date).toLocaleDateString('it-IT')}
                      </p>
                    </div>
                    {confirmDeleteIdx === idx ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(idx);
                            setConfirmDeleteIdx(null);
                          }}
                          className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Elimina
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIdx(null)}
                          className="rounded-lg bg-white/10 px-2 py-1 text-[11px] text-[#CBD5E1] cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteIdx(idx)}
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 cursor-pointer shrink-0"
                        aria-label={`Elimina ${project.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {project.description && (
                    <p className="text-xs leading-relaxed text-[#AAB8CE] whitespace-pre-wrap">
                      {project.description}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onAskNovaAboutProject(project.name, project.description);
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs font-medium text-[#8CA4FF] hover:border-[#4F6DF5]/50 hover:text-white cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Chiedi a {brain.identity.name || 'NOVA'}</span>
                  </button>
                </div>
              ))
            )}
          </div>

          {openTasks.length > 0 && (
            <div className="space-y-2 border-t border-white/8 pt-4">
              <p className="text-xs font-semibold text-[#8CA4FF] px-1">
                Attività aperte ({openTasks.length})
              </p>
              <div className="space-y-1.5">
                {openTasks.map(({ task, idx }) => (
                  <button
                    key={task.id || `${task.text}-${idx}`}
                    type="button"
                    onClick={() => onToggleTask(idx)}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-white/8 bg-[#12192A] px-3 py-2.5 text-left text-xs text-[#EDF1FA] hover:border-[#4F6DF5]/40 cursor-pointer"
                  >
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[#4F6DF5] text-transparent">
                      <Check className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1 break-words">{task.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Close Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-white/10 bg-[#121826] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#1B263B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263552] cursor-pointer"
          >
            <X className="h-4 w-4" />
            <span>Chiudi progetti</span>
          </button>
        </div>
      </aside>
    </div>,
    document.body
  );
};
