import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Edit3,
  Eye,
  EyeOff,
  FolderGit2,
  History,
  MessageSquare,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { NovaProject } from '../types/nova';
import type {
  DerivedChatKnowledgeNote,
  ProjectCrossChatTimeline,
  UniversalChatHit,
  UniversalChatIndexEntry,
} from '../types/universalMemory';
import type {
  KnowledgeVerificationStatus,
  TechnicalKnowledgeCategory,
} from '../types/appBuilder';

interface UniversalMemoryPanelProps {
  loaded: boolean;
  entries: UniversalChatIndexEntry[];
  excludedChatIds: string[];
  derivedNotes: DerivedChatKnowledgeNote[];
  projects: NovaProject[];
  onSearchChats: (
    query: string,
    opts?: { excludeChatId?: string; limit?: number; projectFilter?: string }
  ) => UniversalChatHit[];
  onGetProjectTimeline: (projectName: string, projectDescription?: string) => ProjectCrossChatTimeline;
  onToggleChatExclusion: (chatId: string) => Promise<void>;
  onUpdateDerivedNote: (noteId: string, text: string) => Promise<void>;
  onDeleteDerivedNote: (noteId: string) => Promise<void>;
  onPromoteToTechnicalKnowledge?: (input: {
    title: string;
    category: TechnicalKnowledgeCategory;
    purpose: string;
    usageGuide: string;
    sourceRefs?: string[];
    verificationStatus?: KnowledgeVerificationStatus;
  }) => Promise<unknown>;
  onMarkNotePromoted?: (noteId: string, technicalId: string) => Promise<void>;
  onJumpToChat?: (chatId: string) => void;
}

const KIND_LABELS: Record<UniversalChatHit['kind'], string> = {
  decision: 'Decisione',
  solution: 'Soluzione tecnica',
  code_snippet: 'Snippet codice',
  project_context: 'Contesto progetto',
  summary: 'Sintesi chat',
  turn: 'Estratto dialogo',
};

export const UniversalMemoryPanel: React.FC<UniversalMemoryPanelProps> = ({
  loaded,
  entries,
  excludedChatIds,
  derivedNotes,
  projects,
  onSearchChats,
  onGetProjectTimeline,
  onToggleChatExclusion,
  onUpdateDerivedNote,
  onDeleteDerivedNote,
  onPromoteToTechnicalKnowledge,
  onMarkNotePromoted,
  onJumpToChat,
}) => {
  const [query, setQuery] = useState('');
  const [selectedProjectName, setSelectedProjectName] = useState<string>(
    projects[0]?.name || ''
  );
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteText, setEditNoteText] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const activeEntriesCount = useMemo(
    () => entries.filter((e) => !e.excluded && !excludedChatIds.includes(e.chatId)).length,
    [entries, excludedChatIds]
  );

  const excludedEntries = useMemo(
    () => entries.filter((e) => e.excluded || excludedChatIds.includes(e.chatId)),
    [entries, excludedChatIds]
  );

  const searchHits = useMemo(() => {
    if (!loaded) return [];
    return onSearchChats(query, { limit: 10 });
  }, [loaded, onSearchChats, query, entries, derivedNotes, excludedChatIds]);

  const effectiveProjectName = selectedProjectName || projects[0]?.name || '';
  const selectedProjectObj = projects.find((p) => p.name === effectiveProjectName);
  const timeline = useMemo(() => {
    if (!loaded || !effectiveProjectName) return null;
    return onGetProjectTimeline(effectiveProjectName, selectedProjectObj?.description);
  }, [loaded, effectiveProjectName, selectedProjectObj?.description, onGetProjectTimeline, entries]);

  const promoteTextToTechnical = async (params: {
    noteId?: string;
    title: string;
    text: string;
    chatTitle: string;
    date: string;
    isCode?: boolean;
  }) => {
    if (!onPromoteToTechnicalKnowledge) return;
    const saved = (await onPromoteToTechnicalKnowledge({
      title: params.title.slice(0, 72),
      category: params.isCode ? 'code_generation' : 'local_patterns',
      purpose: `Soluzione emersa nella chat "${params.chatTitle}" (${new Date(params.date).toLocaleDateString('it-IT')}).`,
      usageGuide: params.text,
      sourceRefs: [`Chat locale "${params.chatTitle}"`],
      verificationStatus: 'tested_experimentally',
    })) as { id?: string } | undefined;

    if (params.noteId && saved?.id && onMarkNotePromoted) {
      await onMarkNotePromoted(params.noteId, saved.id);
    }
    setFeedbackMsg(
      'Soluzione salvata in NOVA TECHNICAL KNOWLEDGE come "Testata sperimentalmente".'
    );
    window.setTimeout(() => setFeedbackMsg(null), 3500);
  };

  return (
    <section className="rounded-2xl border border-[#4F6DF5]/30 bg-[#121826] p-5 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#8CA4FF]" />
          <div>
            <h3 className="text-lg font-semibold text-[#EDF1FA]">
              Memoria Universale tra tutte le Chat
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
              Indicizzazione locale incrementale in{' '}
              <span className="font-mono text-[#CBD5E1]">NOVA/universal_memory/</span> (zero invio massivo dell’archivio, zero sync automatica su Firebase). Collega decisioni, soluzioni tecniche, snippet e progetti tra conversazioni diverse.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0E1420] px-3.5 py-2 text-xs tabular-nums shrink-0">
          <p className="font-medium text-[#EDF1FA]">
            {activeEntriesCount} chat indicizzate · {derivedNotes.length} conoscenze estratte
          </p>
          <p className="mt-0.5 text-[11px] text-[#7D8DA8]">
            {excludedEntries.length} {excludedEntries.length === 1 ? 'chat esclusa' : 'chat escluse'}
          </p>
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-2.5 text-xs text-emerald-200">
          {feedbackMsg}
        </div>
      )}

      {/* Cross-chat semantic/keyword search */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca decisioni, bug risolti, codice o argomenti tra tutte le tue chat..."
            className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#0E1420] pl-10 pr-4 py-2 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
          />
        </div>

        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {!loaded ? (
            <p className="text-xs text-[#9BAAC4]">Caricamento indice universale locale...</p>
          ) : searchHits.length === 0 ? (
            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 text-xs text-[#9BAAC4]">
              {query.trim()
                ? 'Nessuna corrispondenza trovata nelle chat attive (verifica che la chat cercata non sia stata esclusa).'
                : 'Avvia qualche conversazione con NOVA per popolare automaticamente l’indice universale locale.'}
            </div>
          ) : (
            searchHits.map((hit) => (
              <div
                key={hit.id}
                className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9BAAC4] tabular-nums">
                    <span className="font-semibold text-[#8CA4FF]">{KIND_LABELS[hit.kind]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#EDF1FA]">Chat &quot;{hit.chatTitle}&quot;</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(hit.date).toLocaleDateString('it-IT')}</span>
                    {hit.linkedProjectNames.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-300">
                          Progetto: {hit.linkedProjectNames.join(', ')}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onJumpToChat && (
                      <button
                        type="button"
                        onClick={() => onJumpToChat(hit.chatId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:text-white cursor-pointer"
                      >
                        <MessageSquare className="h-3 w-3 text-[#8CA4FF]" />
                        <span>Apri chat</span>
                      </button>
                    )}
                    {onPromoteToTechnicalKnowledge && (hit.kind === 'solution' || hit.kind === 'code_snippet') && (
                      <button
                        type="button"
                        onClick={() =>
                          void promoteTextToTechnical({
                            title: `${KIND_LABELS[hit.kind]} da "${hit.chatTitle}"`,
                            text: hit.excerpt,
                            chatTitle: hit.chatTitle,
                            date: hit.date,
                            isCode: hit.kind === 'code_snippet',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                      >
                        <BookOpen className="h-3 w-3" />
                        <span>Salva in Tecnica</span>
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[#CBD5E1] whitespace-pre-wrap">
                  {hit.excerpt}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Project Cross-Chat History Reconstruction & Editable Derived Notes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2 border-t border-white/8">
        {/* Reconstruct project history */}
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderGit2 className="h-4 w-4 text-[#8CA4FF]" />
              <h4 className="text-sm font-semibold text-[#EDF1FA]">
                Ricostruisci storia progetto
              </h4>
            </div>
            {projects.length > 0 && (
              <select
                aria-label="Seleziona progetto da ricostruire"
                value={effectiveProjectName}
                onChange={(e) => setSelectedProjectName(e.target.value)}
                className="min-h-[36px] max-w-[200px] truncate rounded-lg border border-white/12 bg-[#121826] px-2.5 py-1 text-xs text-[#EDF1FA]"
              >
                {projects.map((p) => (
                  <option key={p.id || p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!timeline || projects.length === 0 ? (
            <p className="text-xs text-[#7D8DA8]">
              Crea un progetto nella sezione Progetti per collegare e ricostruire automaticamente le conversazioni correlate.
            </p>
          ) : timeline.totalChats === 0 ? (
            <p className="text-xs text-[#7D8DA8]">
              Nessuna chat ancora collegata al progetto &quot;{timeline.projectName}&quot;.
            </p>
          ) : (
            <div className="space-y-3 max-h-64 overflow-y-auto pr-1 text-xs">
              <p className="text-[#9BAAC4] tabular-nums">
                {timeline.totalChats} {timeline.totalChats === 1 ? 'chat collegata' : 'chat collegate'} ·{' '}
                {timeline.decisions.length} decisioni · {timeline.solutions.length} soluzioni ·{' '}
                {timeline.codeSnippets.length} snippet
              </p>

              {timeline.decisions.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-[#CBD5E1]">Decisioni prese:</p>
                  {timeline.decisions.map((d, i) => (
                    <div key={`${d.chatId}_d_${i}`} className="rounded-lg bg-[#121826] p-2.5">
                      <p className="text-[#EDF1FA]">{d.text}</p>
                      <p className="mt-1 text-[10px] text-[#7D8DA8] tabular-nums">
                        Chat &quot;{d.chatTitle}&quot; · {new Date(d.date).toLocaleDateString('it-IT')}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {timeline.solutions.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-emerald-300">Soluzioni emerse:</p>
                  {timeline.solutions.map((s, i) => (
                    <div key={`${s.chatId}_s_${i}`} className="rounded-lg bg-[#121826] p-2.5">
                      <p className="text-[#EDF1FA]">{s.text}</p>
                      <p className="mt-1 text-[10px] text-[#7D8DA8] tabular-nums">
                        Chat &quot;{s.chatTitle}&quot; · {new Date(s.date).toLocaleDateString('it-IT')}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1">
                <p className="font-semibold text-[#8CA4FF]">Cronologia conversazioni:</p>
                {timeline.chats.map((c) => (
                  <div
                    key={c.chatId}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#121826] px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#EDF1FA]">{c.title}</p>
                      <p className="text-[10px] text-[#7D8DA8] tabular-nums">
                        {new Date(c.lastActivityAt).toLocaleDateString('it-IT')} · {c.messageCount} msg
                      </p>
                    </div>
                    {onJumpToChat && (
                      <button
                        type="button"
                        onClick={() => onJumpToChat(c.chatId)}
                        className="inline-flex items-center gap-1 text-[11px] text-[#8CA4FF] hover:text-white cursor-pointer shrink-0"
                      >
                        <span>Apri</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Derived Chat Knowledge Notes (Editable, Deletable, Promotable) & Excluded Chats */}
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-emerald-400" />
              <h4 className="text-sm font-semibold text-[#EDF1FA]">
                Conoscenze derivate dalle chat ({derivedNotes.length})
              </h4>
            </div>
          </div>
          <p className="text-[11px] text-[#9BAAC4]">
            Quando elimini o escludi una chat dalla cronologia, le relative conoscenze derivate vengono rimosse automaticamente. Puoi anche modificarle, eliminarle o promuoverle in memoria tecnica.
          </p>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1 text-xs">
            {derivedNotes.length === 0 ? (
              <p className="text-[#7D8DA8]">
                Nessuna decisione o soluzione ancora estratta dalle chat.
              </p>
            ) : (
              derivedNotes.map((note) => {
                const isEditing = editingNoteId === note.id;
                return (
                  <div
                    key={note.id}
                    className="rounded-lg border border-white/8 bg-[#121826] p-3 space-y-2"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          rows={2}
                          value={editNoteText}
                          onChange={(e) => setEditNoteText(e.target.value)}
                          className="w-full rounded-lg border border-white/12 bg-[#0E1420] p-2 text-xs text-[#EDF1FA]"
                        />
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void onUpdateDerivedNote(note.id, editNoteText);
                              setEditingNoteId(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-[#4F6DF5] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                            <span>Salva</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingNoteId(null)}
                            className="rounded-md border border-white/12 px-2.5 py-1 text-[11px] text-[#CBD5E1] cursor-pointer"
                          >
                            Annulla
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] text-[#8CA4FF] tabular-nums">
                              {KIND_LABELS[note.kind]} · &quot;{note.sourceChatTitle}&quot; ·{' '}
                              {new Date(note.sourceDate).toLocaleDateString('it-IT')}
                            </p>
                            <p className="mt-1 text-xs text-[#EDF1FA] whitespace-pre-wrap">
                              {note.text}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(note.id);
                                setEditNoteText(note.text);
                              }}
                              className="p-1 text-[#9BAAC4] hover:text-white cursor-pointer"
                              aria-label="Modifica conoscenza derivata"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteDerivedNote(note.id)}
                              className="p-1 text-[#7D8DA8] hover:text-red-400 cursor-pointer"
                              aria-label="Elimina conoscenza derivata"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {onPromoteToTechnicalKnowledge && !note.promotedToTechnicalId && (
                          <button
                            type="button"
                            onClick={() =>
                              void promoteTextToTechnical({
                                noteId: note.id,
                                title: `${KIND_LABELS[note.kind]}: ${note.sourceChatTitle}`,
                                text: note.text,
                                chatTitle: note.sourceChatTitle,
                                date: note.sourceDate,
                                isCode: note.kind === 'code_snippet',
                              })
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-emerald-300 hover:text-white cursor-pointer"
                          >
                            <BookOpen className="h-3 w-3" />
                            <span>Promuovi in NOVA TECHNICAL KNOWLEDGE</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {excludedEntries.length > 0 && (
            <div className="border-t border-white/8 pt-3 space-y-1.5">
              <p className="text-[11px] font-semibold text-amber-200 flex items-center gap-1.5">
                <EyeOff className="h-3.5 w-3.5" />
                <span>Chat escluse dalla memoria universale ({excludedEntries.length})</span>
              </p>
              <div className="space-y-1">
                {excludedEntries.map((ex) => (
                  <div
                    key={ex.chatId}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#121826] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-[#CBD5E1]">{ex.title}</span>
                    <button
                      type="button"
                      onClick={() => void onToggleChatExclusion(ex.chatId)}
                      className="inline-flex items-center gap-1 text-emerald-300 hover:text-white cursor-pointer shrink-0"
                    >
                      <Eye className="h-3 w-3" />
                      <span>Reinserisci</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
