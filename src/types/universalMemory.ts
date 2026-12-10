export type DerivedKnowledgeKind = 'decision' | 'solution' | 'code_snippet' | 'project_context';

export interface DerivedChatCodeSnippet {
  id: string;
  language: string;
  preview: string;
  lineCount: number;
  date: string;
}

export interface UniversalChatChunk {
  id: string;
  kind: DerivedKnowledgeKind | 'turn';
  text: string;
  date: string;
  messageId?: string;
}

export interface UniversalChatIndexEntry {
  chatId: string;
  title: string;
  startedAt: string;
  lastActivityAt: string;
  messageCount: number;
  excluded: boolean;
  topics: string[];
  decisions: string[];
  solutions: string[];
  codeSnippets: DerivedChatCodeSnippet[];
  linkedProjectIds: string[];
  linkedProjectNames: string[];
  condensedSummary: string;
  searchableChunks: UniversalChatChunk[];
  contentHash: string;
  indexedAt: string;
}

export interface DerivedChatKnowledgeNote {
  id: string;
  sourceChatId: string;
  sourceChatTitle: string;
  sourceDate: string;
  kind: DerivedKnowledgeKind;
  text: string;
  linkedProjectNames: string[];
  promotedToTechnicalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UniversalMemoryStore {
  schemaVersion: 1;
  updatedAt: string;
  excludedChatIds: string[];
  manualProjectLinks: Record<string, string[]>;
  entries: UniversalChatIndexEntry[];
  derivedNotes: DerivedChatKnowledgeNote[];
}

export interface UniversalChatHit {
  id: string;
  chatId: string;
  chatTitle: string;
  date: string;
  kind: DerivedKnowledgeKind | 'summary' | 'turn';
  excerpt: string;
  matchedTopics: string[];
  linkedProjectNames: string[];
  score: number;
}

export interface ProjectCrossChatTimeline {
  projectName: string;
  projectDescription?: string;
  totalChats: number;
  decisions: Array<{ text: string; chatId: string; chatTitle: string; date: string }>;
  solutions: Array<{ text: string; chatId: string; chatTitle: string; date: string }>;
  codeSnippets: Array<{
    language: string;
    preview: string;
    chatId: string;
    chatTitle: string;
    date: string;
  }>;
  chats: Array<{
    chatId: string;
    title: string;
    startedAt: string;
    lastActivityAt: string;
    messageCount: number;
    condensedSummary: string;
  }>;
}
