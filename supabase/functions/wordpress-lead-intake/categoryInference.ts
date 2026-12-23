/**
 * Categoría de un lead web cuando WordPress no envía una válida.
 *
 * Una categoría usable (texto distinto de vacío o '-') se conserva tal cual.
 * Si no hay, se busca en este orden y se detiene en la primera fuente que
 * coincida: url_origen, nombre, comentarios. Sin coincidencias, el lead queda
 * en "Deseo contactar un asesor" para no crear la oportunidad sin categoría.
 *
 * Las palabras se leen en minúscula y sin tildes, al inicio de cada palabra
 * (así "jacuzzis", "mesones" o "carpintería" entran). "hidro" solo cuenta como
 * palabra completa, para no marcar "hidroeléctrica". La URL se decodifica con
 * cuidado; el dominio de Google y el query string no clasifican.
 */

export const LEAD_CATEGORY_FALLBACK = 'Deseo contactar un asesor';

const CATEGORY_RULES: ReadonlyArray<{
  label: string;
  /** Prefijo de palabra: "cocina" cubre "cocinas". */
  terms: readonly string[];
  /** Palabra completa, no un prefijo. */
  words?: readonly string[];
}> = [
  {
    label: 'Baños',
    terms: ['bano', 'banos', 'lavamanos', 'sanitario', 'ducha', 'meson', 'orinal', 'inodoro', 'griferia'],
  },
  {
    label: 'Cocinas',
    terms: ['cocina', 'lavaplatos'],
  },
  {
    label: 'Zona de Labores',
    terms: ['labores', 'lavadero', 'ropas', 'lavarropas'],
  },
  {
    label: 'Hidromasajes',
    terms: ['jacuzzi', 'hidromasaje', 'hidros', 'sauna', 'turco', 'spa', 'tina'],
    words: ['hidro'],
  },
  {
    label: 'Carpintería de obras',
    terms: ['carpinter'],
  },
  {
    label: 'Accesorios',
    terms: ['accesorio'],
  },
];

export type LeadCategoryInput = {
  categoria?: string | string[] | null;
  url_origen?: string | null;
  nombre?: string | null;
  comentarios?: string | null;
};

function partText(part: unknown): string {
  if (part == null) return '';
  return String(part);
}

function categoryParts(categoria: string | string[]): string[] {
  const raw = Array.isArray(categoria) ? categoria : categoria.split(',');
  return raw.map(partText);
}

/** True si hay al menos un valor que, recortado, no está vacío ni es '-'. */
export function hasUsableLeadCategory(categoria: string | string[] | null | undefined): boolean {
  if (typeof categoria !== 'string' && !Array.isArray(categoria)) return false;
  return categoryParts(categoria).some((part) => {
    const trimmed = part.trim();
    return trimmed.length > 0 && trimmed !== '-';
  });
}

function preservedCategory(categoria: string | string[]): string {
  if (Array.isArray(categoria)) return categoria.map(partText).join(', ');
  return categoria;
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    try {
      return decodeURIComponent(value.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
    } catch {
      return value;
    }
  }
}

function isGoogleHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return /(^|\.)google\.(com|co|es|com\.[a-z]{2}|co\.[a-z]{2})$/.test(host);
}

/** Path de la URL, sin query ni dominio de Google. Cadena vacía si no aporta. */
function urlPathForMatch(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const decoded = safeDecode(raw.trim());
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(decoded)
    ? decoded
    : decoded.startsWith('//')
      ? `https:${decoded}`
      : decoded.startsWith('/')
        ? `https://local.invalid${decoded}`
        : `https://${decoded}`;
  try {
    const url = new URL(candidate);
    if (isGoogleHostname(url.hostname)) return '';
    // pathname vuelve a dejar la ñ como %C3%B1; se decodifica otra vez.
    return safeDecode(url.pathname);
  } catch {
    if (/(^|\/\/|@)([^/?#]*\.)?google\./i.test(decoded)) return '';
    return decoded.split(/[?#]/)[0] ?? decoded;
  }
}

function tokensOf(text: string): string[] {
  return stripAccents(text.toLowerCase()).split(/[^a-z0-9]+/).filter(Boolean);
}

function categoriesIn(text: string): string[] {
  const tokens = tokensOf(text);
  if (tokens.length === 0) return [];
  const found: string[] = [];
  for (const rule of CATEGORY_RULES) {
    const byTerm = rule.terms.some((term) => tokens.some((token) => token.startsWith(term)));
    const byWord = (rule.words ?? []).some((word) => tokens.includes(word));
    if (byTerm || byWord) found.push(rule.label);
  }
  return found;
}

function textSource(value: string | null | undefined): string {
  return typeof value === 'string' ? value : '';
}

export function resolveLeadCategory(input: LeadCategoryInput = {}): string {
  const categoria = input.categoria;
  if (hasUsableLeadCategory(categoria)) {
    return preservedCategory(categoria as string | string[]);
  }

  const sources = [
    urlPathForMatch(input.url_origen),
    textSource(input.nombre),
    textSource(input.comentarios),
  ];
  for (const source of sources) {
    const matches = categoriesIn(source);
    if (matches.length > 0) return matches.join(', ');
  }
  return LEAD_CATEGORY_FALLBACK;
}
