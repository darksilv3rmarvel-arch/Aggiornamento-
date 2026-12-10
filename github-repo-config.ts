import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIGURED_GITHUB_REPO = 'darksilv3rmarvel-arch/Aggiornamento-';

export function normalizeGithubRepoSlug(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const maybeRedirect = new URL(trimmed);
    if (
      maybeRedirect.hostname.toLowerCase().endsWith('google.com') &&
      maybeRedirect.pathname === '/url'
    ) {
      const target = maybeRedirect.searchParams.get('q') || maybeRedirect.searchParams.get('url');
      if (target) trimmed = target.trim();
    }
  } catch {
    // not a URL wrapper
  }

  const withoutGitSuffix = trimmed.replace(/\/+$/, '').replace(/\.git$/i, '');
  if (/^[a-zA-Z0-9_.-]{1,100}\/[a-zA-Z0-9_.-]{1,100}$/.test(withoutGitSuffix)) {
    return withoutGitSuffix;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com') {
      const match = parsed.pathname.match(/^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
      if (match) {
        const slug = `${match[1]}/${match[2]}`;
        if (/^[a-zA-Z0-9_.-]{1,100}\/[a-zA-Z0-9_.-]{1,100}$/.test(slug)) {
          return slug;
        }
      }
    }
  } catch {
    // not a URL
  }

  return null;
}

export function resolveConfiguredGithubRepoFromEnv(rootDir: string): {
  repo: string;
  source: 'env' | 'env_example' | 'default';
} {
  try {
    const resolvedRoot = path.resolve(rootDir);
    const envExamplePath = path.resolve(resolvedRoot, '.env.example');
    if (
      envExamplePath.startsWith(resolvedRoot + path.sep) &&
      fs.existsSync(envExamplePath)
    ) {
      const raw = fs.readFileSync(envExamplePath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = trimmed.match(/^(?:ANDROID_GITHUB_REPO|VITE_GITHUB_REPO)\s*=\s*(.+)$/);
        if (!match) continue;
        const rawVal = match[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
        const normalizedFile = normalizeGithubRepoSlug(rawVal);
        if (normalizedFile) {
          return { repo: normalizedFile, source: 'env_example' };
        }
      }
    }
  } catch {
    // Fall through to process.env / default
  }

  const fromProcessEnv = (process.env.ANDROID_GITHUB_REPO || process.env.VITE_GITHUB_REPO || '').trim();
  const normalizedEnv = fromProcessEnv ? normalizeGithubRepoSlug(fromProcessEnv) : null;
  if (normalizedEnv) {
    return { repo: normalizedEnv, source: 'env' };
  }

  return { repo: DEFAULT_CONFIGURED_GITHUB_REPO, source: 'default' };
}
