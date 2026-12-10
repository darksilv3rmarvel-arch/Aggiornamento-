import React, { useState } from 'react';
import {
  ArrowRight,
  Brain,
  Code2,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  LogIn,
  MessageSquare,
  Mic,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { NovaBrain, NovaPage } from '../types/nova';
import { InstallNovaSection } from './InstallNovaSection';

interface HomeViewProps {
  brain: NovaBrain;
  cloudAccountEmail?: string | null;
  cloudAccountUid?: string | null;
  isManager?: boolean;
  isGuest?: boolean;
  userCanUseBuilderPreview?: boolean;
  onApprovedReleasePublished?: () => Promise<void>;
  appProjectsCount?: number;
  technicalEntriesCount?: number;
  onNavigate: (page: NovaPage) => void;
  onOpenVoice: () => void;
  onSwitchToManager?: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  brain,
  cloudAccountEmail,
  isManager = false,
  isGuest = false,
  userCanUseBuilderPreview = true,
  appProjectsCount = 0,
  technicalEntriesCount = 0,
  onNavigate,
  onOpenVoice,
  onSwitchToManager,
}) => {
  const [imgError, setImgError] = useState(false);

  const openTasksCount = brain.tasks.filter((t) => !t.done).length;
  const embeddedCount = brain.memories.filter((m) => Array.isArray(m.embedding) && m.embedding.length > 0).length;

  const capabilities: Array<{
    page: NovaPage;
    scrollToInstall?: boolean;
    title: string;
    description: string;
    detail: string;
    icon: React.ReactNode;
    visible?: boolean;
  }> = [
    {
      page: 'chat',
      title: 'Conversazione AI & Voce Bidirezionale',
      description: 'Dialoga in testo o dal vivo a voce con risposta naturale e sintesi vocale in italiano.',
      detail: 'Streaming in tempo reale · Audio bidirezionale',
      icon: <MessageSquare className="h-5 w-5 text-[#8CA4FF]" />,
      visible: true,
    },
    {
      page: 'app_builder',
      title: isManager ? 'CREA LA MIA APP' : 'Anteprima App Sandbox',
      description: isManager
        ? 'Ambiente autonomo multi-file per progettare, compilare e provare app complete con anteprima live ed export ZIP.'
        : 'Esplora e prova le applicazioni sandbox disponibili oppure scaricane il pacchetto ZIP.',
      detail: isManager
        ? `${appProjectsCount} progetti app · ${technicalEntriesCount} schede tecniche`
        : `${appProjectsCount} app disponibili`,
      icon: <Layers className="h-5 w-5 text-[#8CA4FF]" />,
      visible: !isGuest && (isManager || userCanUseBuilderPreview),
    },
    {
      page: 'memory',
      title: isManager
        ? 'Memoria Semantica & Tecnica'
        : isGuest
          ? 'Memoria & Archivio Utente Prova'
          : 'Memoria & Archivio Personale',
      description: isManager
        ? 'Ricordi personali richiamati automaticamente e conoscenza tecnica separata per API, limiti e procedure verificate.'
        : isGuest
          ? 'Ricordi, conversazioni, progetti e impostazioni salvati su cloud anonimo Firebase e memoria locale del dispositivo.'
          : 'Gestisci i tuoi ricordi personali, le note private locali e la sincronizzazione del tuo account.',
      detail: isManager
        ? `${embeddedCount} su ${brain.memories.length} ricordi · ${technicalEntriesCount} schede`
        : `${embeddedCount} su ${brain.memories.length} ricordi indicizzati`,
      icon: <Brain className="h-5 w-5 text-[#8CA4FF]" />,
      visible: true,
    },
    {
      page: 'code',
      title: 'Laboratorio Codice Rapido',
      description: 'Crea e modifica prototipi web singoli velocemente in un editor snello con cronologia locale.',
      detail: 'Anteprima live · Snippet singolo file',
      icon: <Code2 className="h-5 w-5 text-[#8CA4FF]" />,
      visible: isManager,
    },
    {
      page: 'photo',
      title: 'Studio Fotografico AI',
      description: 'Carica una foto, descrivi l’intervento e applica correzioni ottiche e cromatiche istantanee.',
      detail: 'Analisi visiva · Motore Canvas HD',
      icon: <ImageIcon className="h-5 w-5 text-[#8CA4FF]" />,
      visible: true,
    },
    {
      page: 'projects',
      title: 'Progetti & Attività',
      description: 'Organizza obiettivi e attività quotidiane integrate direttamente nel contesto di NOVA.',
      detail: `${brain.projects.length} progetti · ${openTasksCount} attività aperte`,
      icon: <FolderKanban className="h-5 w-5 text-[#8CA4FF]" />,
      visible: true,
    },
    {
      page: 'manager',
      title: 'Pannello Manager & Utenti',
      description: 'Gestisci account Utenti e Manager, configurazioni globali, rilasci APK GitHub e test separato dei ruoli.',
      detail: 'Solo Manager · Sicurezza & Amministrazione',
      icon: <ShieldCheck className="h-5 w-5 text-[#8CA4FF]" />,
      visible: isManager,
    },
    {
      page: 'home',
      scrollToInstall: true,
      title: 'Installa NOVA (Android & iPhone)',
      description: 'Scarica l’APK Android verificato oppure aggiungi NOVA alla schermata Home di iPhone tramite Safari.',
      detail: 'Android APK · iPhone Safari PWA',
      icon: <Smartphone className="h-5 w-5 text-[#8CA4FF]" />,
      visible: true,
    },
  ];

  const visibleCapabilities = capabilities.filter((c) => c.visible !== false);

  return (
    <div className="space-y-10">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl border border-white/8 bg-[#121826] p-6 sm:p-8">
          <div>
            <p className={`text-xs font-medium ${isGuest ? 'text-emerald-300' : 'text-[#8CA4FF]'}`}>
              {isGuest
                ? 'UTENTE PROVA · Account anonimo Firebase (Cloud + Dispositivo sincronizzati)'
                : cloudAccountEmail
                  ? `${isManager ? 'Modalità Manager' : 'Modalità Utente'} · ${cloudAccountEmail}`
                  : 'Nucleo personale attivo · Locale & Cloud Firebase pronti'}
            </p>
            <h1 className="mt-3 text-3xl sm:text-5xl font-semibold tracking-tight text-[#EDF1FA] text-balance">
              Ciao, sono {brain.identity.name}.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-[#AAB8CE]">
              {brain.identity.personality ||
                'La tua intelligenza artificiale personale progettata per ricordare il tuo contesto, scrivere applicazioni, elaborare fotografie e dialogare a voce.'}
            </p>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className="inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#5F7BFF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6382FF] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Inizia conversazione</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenVoice}
              className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#182034] px-5 py-3 text-sm font-medium text-[#EDF1FA] transition-colors hover:bg-[#1E2942] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6382FF] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="h-4 w-4 text-[#8CA4FF]" />
              <span>Parla dal vivo</span>
            </button>
            {isManager && (
              <button
                type="button"
                onClick={() => onNavigate('manager')}
                className="inline-flex items-center gap-2 rounded-xl border border-[#4F6DF5]/40 bg-[#4F6DF5]/15 px-4 py-3 text-sm font-semibold text-[#CBD8FF] transition-colors hover:bg-[#4F6DF5]/25 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>Pannello Manager</span>
              </button>
            )}
            {isGuest && onSwitchToManager && (
              <button
                type="button"
                onClick={onSwitchToManager}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-100 transition-colors hover:bg-emerald-500/20 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="h-4 w-4 text-emerald-300" />
                <span>Collega Google o Email</span>
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 relative overflow-hidden rounded-2xl border border-white/8 bg-[#121826] min-h-[260px]">
          {!imgError ? (
            <img
              src="/src/assets/images/nova_emblem_1795990003917.jpg"
              alt="Emblema ottico di NOVA AI"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full min-h-[260px] w-full flex-col items-center justify-center bg-gradient-to-br from-[#131C30] via-[#0E1525] to-[#1A2540] p-6 text-center">
              <Brain className="h-12 w-12 text-[#6382FF]" />
              <span className="mt-3 font-display text-lg font-semibold text-[#EDF1FA]">
                {brain.identity.name}
              </span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B0F19]/90 via-[#0B0F19]/40 to-transparent p-5">
            <p className="text-xs text-[#CBD5E1]">
              Identità attiva · Voce {brain.identity.voiceName || 'Kore'}
            </p>
          </div>
        </div>
      </section>

      {/* 4-column metric strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-y border-white/8 py-6">
        <div className="px-2">
          <p className="text-xs text-[#9BAAC4]">Ricordi salvati</p>
          <p className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#EDF1FA] tabular-nums">
            {brain.memories.length}
          </p>
        </div>
        <div className="px-2">
          <p className="text-xs text-[#9BAAC4]">Progetti attivi</p>
          <p className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#EDF1FA] tabular-nums">
            {brain.projects.length}
          </p>
        </div>
        <div className="px-2">
          <p className="text-xs text-[#9BAAC4]">Attività aperte</p>
          <p className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#EDF1FA] tabular-nums">
            {openTasksCount}
          </p>
        </div>
        <div className="px-2">
          <p className="text-xs text-[#9BAAC4]">Messaggi scambiati</p>
          <p className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#EDF1FA] tabular-nums">
            {brain.conversations.length}
          </p>
        </div>
      </section>

      {/* Capabilities grid */}
      <section>
        <div className="mb-5 flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-semibold text-[#EDF1FA]">Strumenti del nucleo</h2>
          <span className="text-xs text-[#9BAAC4]">Seleziona uno spazio di lavoro</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleCapabilities.map((cap) => (
            <button
              key={cap.title}
              type="button"
              onClick={() => {
                if (cap.scrollToInstall) {
                  document.getElementById('installa-nova')?.scrollIntoView({ behavior: 'smooth' });
                } else {
                  onNavigate(cap.page);
                }
              }}
              className="group flex flex-col justify-between rounded-2xl border border-white/8 bg-[#121826] p-5 text-left transition-colors hover:border-[#4F6DF5]/40 hover:bg-[#161E31] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6382FF] cursor-pointer"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#1A243B]">
                    {cap.icon}
                  </span>
                  <ArrowRight className="h-4 w-4 text-[#64748B] transition-transform group-hover:translate-x-0.5 group-hover:text-[#EDF1FA]" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-[#EDF1FA]">{cap.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#9BAAC4]">{cap.description}</p>
              </div>
              <p className="mt-4 pt-3 border-t border-white/6 text-xs text-[#8CA4FF] tabular-nums">
                {cap.detail}
              </p>
            </button>
          ))}
        </div>
      </section>

      <InstallNovaSection isManager={isManager} />
    </div>
  );
};
