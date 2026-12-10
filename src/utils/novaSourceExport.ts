import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { INITIAL_NOVA_PROTOTYPE_HTML } from '../data/initialNovaHtml';
import type { NovaBrain } from '../types/nova';
import { authorizedFetch } from './authFetch';
import { apiUrl, saveBlobFile } from './platform';

export interface SourceBundleFile {
  path: string;
  content: string;
  encoding?: 'utf-8' | 'base64';
  size: number;
  updatedAt: string;
  group: 'attuale' | 'prototipo' | 'nucleo';
}

interface RawServerBundleFile {
  path: string;
  content: string;
  encoding?: 'utf-8' | 'base64';
  size: number;
  updatedAt: string;
}

export function buildCombinedNovaSourceFiles(
  brain: NovaBrain,
  serverFiles: RawServerBundleFile[]
): SourceBundleFile[] {
  const currentFiles: SourceBundleFile[] = serverFiles
    .filter((f) => f.path !== 'src/data/initialNovaHtml.ts')
    .map((f) => ({
      path: f.path,
      content: f.content,
      encoding: f.encoding || 'utf-8',
      size: f.size,
      updatedAt: f.updatedAt,
      group: 'attuale' as const,
    }));

  const prototypeEntry: SourceBundleFile = {
    path: 'prototipo_iniziale/nova_v1_iniziale.html',
    content: INITIAL_NOVA_PROTOTYPE_HTML,
    encoding: 'utf-8',
    size: INITIAL_NOVA_PROTOTYPE_HTML.length,
    updatedAt: brain.updatedAt,
    group: 'prototipo',
  };

  const workspaceCodeEntry: SourceBundleFile = {
    path: `laboratorio_utente/${brain.filename || 'mio_progetto.html'}`,
    content: brain.code || '',
    encoding: 'utf-8',
    size: (brain.code || '').length,
    updatedAt: brain.updatedAt,
    group: 'nucleo',
  };

  const memoryJson = JSON.stringify(brain, null, 2);
  const memoryEntry: SourceBundleFile = {
    path: 'nucleo_locale/NOVA_MEMORY.json',
    content: memoryJson,
    encoding: 'utf-8',
    size: memoryJson.length,
    updatedAt: brain.updatedAt,
    group: 'nucleo',
  };

  return [...currentFiles, prototypeEntry, workspaceCodeEntry, memoryEntry];
}

export async function fetchCombinedNovaSourceBundle(brain: NovaBrain): Promise<{
  files: SourceBundleFile[];
  syncedAt: string;
  fromServer: boolean;
  error?: string;
}> {
  try {
    const resp = await authorizedFetch(apiUrl('/api/source/bundle'), { cache: 'no-store' });
    if (!resp.ok) {
      throw new Error(
        resp.status === 403
          ? 'Esportazione completa riservata all’account Manager.'
          : 'Sincronizzazione sorgenti dal server non disponibile.'
      );
    }
    const data = (await resp.json()) as {
      syncedAt?: string;
      files?: RawServerBundleFile[];
    };
    const combined = buildCombinedNovaSourceFiles(
      brain,
      Array.isArray(data.files) ? data.files : []
    );
    return {
      files: combined,
      syncedAt: data.syncedAt || new Date().toISOString(),
      fromServer: true,
    };
  } catch (err) {
    return {
      files: buildCombinedNovaSourceFiles(brain, []),
      syncedAt: new Date().toISOString(),
      fromServer: false,
      error: err instanceof Error ? err.message : 'Connessione al server non riuscita.',
    };
  }
}

export async function exportNovaProjectZip(brain: NovaBrain): Promise<{
  files: SourceBundleFile[];
  syncedAt: string;
}> {
  const result = await fetchCombinedNovaSourceBundle(brain);
  const zip = new JSZip();

  for (const file of result.files) {
    if (file.encoding === 'base64') {
      zip.file(file.path, file.content, { base64: true });
    } else {
      zip.file(file.path, file.content);
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  await saveBlobFile(blob, 'NOVA_AI_Progetto_Completo.zip');
  return { files: result.files, syncedAt: result.syncedAt };
}

function sanitizePdfText(text: string): string {
  // Replace common Unicode symbols outside standard Latin-1 PDF font range cleanly
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2192/g, '->')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

export async function exportNovaProjectPdf(brain: NovaBrain): Promise<{
  files: SourceBundleFile[];
  syncedAt: string;
}> {
  const result = await fetchCombinedNovaSourceBundle(brain);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const usableWidth = pageWidth - margin * 2;
  let y = 20;

  // Cover Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(
    sanitizePdfText(`${brain.identity.name || 'NOVA'} AI — Progetto Completo`),
    margin,
    y
  );
  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    sanitizePdfText(
      `Sincronizzato il ${new Date(result.syncedAt).toLocaleString('it-IT')} · ${result.files.length} file inclusi (App Web/Server + Android + GitHub Actions + Nucleo NOVA)`
    ),
    margin,
    y,
    { maxWidth: usableWidth }
  );
  y += 12;

  // Table of Contents
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Indice completo dei file', margin, y);
  y += 6;
  doc.setFont('courier', 'normal');
  doc.setFontSize(8);

  for (const file of result.files) {
    if (y > pageHeight - 16) {
      doc.addPage();
      y = 18;
    }
    const kind = file.encoding === 'base64' ? ' [binario]' : '';
    doc.text(sanitizePdfText(`- ${file.path} (${file.size} byte)${kind}`), margin, y);
    y += 4.2;
  }

  // File Contents
  for (const file of result.files) {
    doc.addPage();
    y = 18;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(sanitizePdfText(file.path), margin, y, { maxWidth: usableWidth });
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(
      sanitizePdfText(
        `Gruppo: ${file.group} · Dimensione: ${file.size} byte · Aggiornato: ${new Date(file.updatedAt).toLocaleString('it-IT')}`
      ),
      margin,
      y
    );
    y += 6;

    if (file.encoding === 'base64') {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9);
      doc.text(
        sanitizePdfText(
          `[Asset binario (${file.size} byte) incluso integralmente nel pacchetto ZIP completo.]`
        ),
        margin,
        y,
        { maxWidth: usableWidth }
      );
      continue;
    }

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.2);

    const rawLines = sanitizePdfText(file.content.replace(/\r\n/g, '\n')).split('\n');
    for (const rawLine of rawLines) {
      const wrapped = doc.splitTextToSize(rawLine || ' ', usableWidth) as string[];
      for (const line of wrapped) {
        if (y > pageHeight - 14) {
          doc.addPage();
          y = 16;
        }
        doc.text(line, margin, y);
        y += 3.5;
      }
    }
  }

  const pdfBlob = doc.output('blob');
  await saveBlobFile(pdfBlob, 'NOVA_AI_Progetto_Completo.pdf');
  return { files: result.files, syncedAt: result.syncedAt };
}
