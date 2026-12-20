import { validNasManagedPath } from '../../../shared/nas';
import type { PlexMapping } from '../../../shared/plex';

export function mapPlexFile(
  file: string,
  mappings: PlexMapping[],
): { nasId: string; relative: string } | null {
  if (!file || Array.from(file).some((c) => c.charCodeAt(0) < 32)) return null;
  const normalized = file.replace(/\\/g, '/');
  if (normalized.split('/').some((v) => v === '..' || v === '.')) return null;
  const candidates = mappings
    .map((mapping) => ({
      ...mapping,
      prefix: mapping.serverPrefix.replace(/\\/g, '/').replace(/\/+$/, ''),
    }))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  for (const mapping of candidates) {
    if (!mapping.prefix || mapping.prefix.split('/').some((v) => v === '..' || v === '.')) continue;
    const windows = /^[A-Za-z]:/.test(mapping.prefix);
    const source = windows ? normalized.toLowerCase() : normalized;
    const prefix = windows ? mapping.prefix.toLowerCase() : mapping.prefix;
    if (!source.startsWith(prefix + '/')) continue;
    const relative = normalized.slice(mapping.prefix.length + 1).replace(/\//g, '\\');
    if (validNasManagedPath(relative, false)) return { nasId: mapping.nasId, relative };
  }
  return null;
}
