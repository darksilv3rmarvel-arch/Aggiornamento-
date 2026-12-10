import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const DEFAULT_REMOTE_BACKEND = 'https://nova-ai-1164.ai.studio';

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;

  if (isNativePlatform()) {
    try {
      const override = (localStorage.getItem('NOVA_API_BASE_URL') || '').trim().replace(/\/+$/, '');
      if (override) return override;
    } catch {
      // Ignore storage access errors
    }
    return DEFAULT_REMOTE_BACKEND;
  }

  return '';
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function getBuilderApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_BUILDER_API_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured) return configured;
  try {
    const override = (localStorage.getItem('NOVA_BUILDER_API_BASE_URL') || '')
      .trim()
      .replace(/\/+$/, '');
    if (override) return override;
  } catch {
    // Ignore storage read errors
  }
  return '';
}

export function builderApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getBuilderApiBaseUrl();
  return base ? `${base}${normalizedPath}` : apiUrl(normalizedPath);
}

export function wsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) {
    const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}${normalizedPath}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${normalizedPath}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Errore conversione file.'));
    reader.readAsDataURL(blob);
  });
}

export async function saveBlobFile(blob: Blob, filename: string): Promise<void> {
  if (!isNativePlatform()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  const base64Data = await blobToBase64(blob);
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'nova_file';

  try {
    const writeRes = await Filesystem.writeFile({
      path: safeName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title: safeName,
      url: writeRes.uri,
      dialogTitle: `Salva o condividi ${safeName}`,
    });
  } catch {
    // Fallback strictly to private internal app folder NOVA/files (no external storage access)
    await Filesystem.writeFile({
      path: `NOVA/files/${safeName}`,
      data: base64Data,
      directory: Directory.Data,
      recursive: true,
    });
  }
}

export async function saveDataUrlFile(dataUrl: string, filename: string): Promise<void> {
  if (!isNativePlatform()) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    return;
  }

  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  await saveBlobFile(blob, filename);
}
