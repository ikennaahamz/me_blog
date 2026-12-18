export type SearchItemKind = "post" | "book" | "topic";

export interface SearchItem {
  id: string;
  kind: SearchItemKind;
  title: string;
  url: string;
  meta: string;
  excerpt: string;
  tags?: string[];
  body?: string;
}

export interface SearchResult {
  item: SearchItem;
  score: number;
  snippet: string;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/^---[\s\S]*?---\s*/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForSearch(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

export function tokenizeQuery(query: string): string[] {
  return [
    ...new Set(
      normalizeForSearch(query)
        .trim()
        .split(/\s+/u)
        .filter(Boolean),
    ),
  ];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordMatch(haystack: string, token: string): boolean {
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(token)}`, "iu");
  return pattern.test(haystack);
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const slice = text.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
}

function buildNormalizedIndex(text: string): { normalized: string; map: number[] } {
  let normalized = "";
  const map: number[] = [];

  for (let i = 0; i < text.length; ) {
    const codePoint = text.codePointAt(i)!;
    const char = String.fromCodePoint(codePoint);
    const charLen = char.length;
    const stripped = normalizeForSearch(char);
    for (let j = 0; j < stripped.length; j++) {
      normalized += stripped[j];
      map.push(i);
    }
    i += charLen;
  }

  return { normalized, map };
}

function findSnippetWindow(body: string, normalizedQuery: string, terms: string[], maxLength: number): string | null {
  const { normalized: bodyNorm, map } = buildNormalizedIndex(body);
  let matchStartNorm = normalizedQuery ? bodyNorm.indexOf(normalizedQuery) : -1;
  let matchLenNorm = normalizedQuery.length;

  if (matchStartNorm === -1) {
    for (const term of terms) {
      const index = bodyNorm.indexOf(term);
      if (index !== -1 && (matchStartNorm === -1 || index < matchStartNorm)) {
        matchStartNorm = index;
        matchLenNorm = term.length;
      }
    }
  }

  if (matchStartNorm === -1) return null;

  const matchIndex = map[matchStartNorm] ?? 0;
  const matchEndNorm = matchStartNorm + matchLenNorm;
  const matchEnd = matchEndNorm < map.length ? map[matchEndNorm] : body.length;
  const matchLength = matchEnd - matchIndex;

  const lead = Math.floor((maxLength - matchLength) / 3);
  let start = Math.max(0, matchIndex - lead);
  if (start > 0) {
    const nextSpace = body.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }

  let end = Math.min(body.length, start + maxLength);
  if (end < body.length) {
    const prevSpace = body.lastIndexOf(" ", end);
    if (prevSpace > matchEnd) {
      end = prevSpace;
    }
  }

  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  return `${prefix}${body.slice(start, end).trim()}${suffix}`;
}

function buildSnippet(item: SearchItem, normalizedQuery: string, terms: string[], maxLength = 140): string {
  const excerpt = item.excerpt.trim();
  const body = (item.body ?? "").trim();
  const excerptNorm = normalizeForSearch(excerpt);
  const titleNorm = normalizeForSearch(item.title);
  const metaNorm = normalizeForSearch(item.meta);

  const excerptHit = terms.some((term) => excerptNorm.includes(term));
  const titleOrMetaHit = terms.some((term) => titleNorm.includes(term) || metaNorm.includes(term));

  if (excerptHit && excerpt.length > maxLength) {
    const window = findSnippetWindow(excerpt, normalizedQuery, terms, maxLength);
    if (window) return window;
  }

  if (!excerptHit && body) {
    const window = findSnippetWindow(body, normalizedQuery, terms, maxLength);
    if (window) return window;
  }

  if (excerpt) return truncateText(excerpt, maxLength);
  if (titleOrMetaHit || !body) return "";
  return truncateText(body, maxLength);
}

const KIND_ORDER: Record<SearchItemKind, number> = {
  topic: 0,
  post: 1,
  book: 2,
};

export function searchItems(items: SearchItem[], query: string, limit = 12): SearchResult[] {
  const normalizedQuery = normalizeForSearch(query).trim().replace(/\s+/g, " ");
  const terms = tokenizeQuery(normalizedQuery);
  if (terms.length === 0) return [];

  const results: SearchResult[] = [];

  for (const item of items) {
    const title = normalizeForSearch(item.title);
    const meta = normalizeForSearch(item.meta);
    const excerpt = normalizeForSearch(item.excerpt);
    const tags = normalizeForSearch((item.tags ?? []).join(" "));
    const body = normalizeForSearch(item.body ?? "");

    const combined = `${title} ${meta} ${tags} ${excerpt} ${body}`;
    if (!terms.every((term) => combined.includes(term))) {
      continue;
    }

    let score = 0;

    if (title === normalizedQuery) {
      score += 120;
    } else if (title.startsWith(normalizedQuery)) {
      score += 80;
    } else if (title.includes(normalizedQuery)) {
      score += 50;
    }

    for (const term of terms) {
      if (title.includes(term)) {
        score += hasWordMatch(title, term) ? 20 : 14;
      }
      if (tags.includes(term)) {
        score += hasWordMatch(tags, term) ? 14 : 10;
      }
      if (meta.includes(term)) {
        score += hasWordMatch(meta, term) ? 10 : 7;
      }
      if (excerpt.includes(term)) {
        score += 7;
      }
      if (body.includes(term)) {
        score += 3;
      }
    }

    results.push({
      item,
      score,
      snippet: buildSnippet(item, normalizedQuery, terms),
    });
  }

  return results
    .sort(
      (left, right) =>
        right.score - left.score ||
        KIND_ORDER[left.item.kind] - KIND_ORDER[right.item.kind] ||
        left.item.title.localeCompare(right.item.title),
    )
    .slice(0, limit);
}

export function highlightSegments(text: string, terms: string[]): HighlightSegment[] {
  if (!text) return [];
  const uniqueTerms = [...new Set(terms.map((term) => normalizeForSearch(term).trim()).filter(Boolean))].sort(
    (left, right) => right.length - left.length,
  );
  if (uniqueTerms.length === 0) return [{ text, match: false }];

  const { normalized, map } = buildNormalizedIndex(text);
  const pattern = new RegExp(`(${uniqueTerms.map(escapeRegExp).join("|")})`, "g");
  const segments: HighlightSegment[] = [];
  let lastOrigIndex = 0;

  for (const match of normalized.matchAll(pattern)) {
    const startNorm = match.index ?? 0;
    const endNorm = startNorm + match[0].length;
    const origStart = map[startNorm] ?? text.length;
    const origEnd = endNorm < map.length ? map[endNorm] : text.length;

    if (origStart > lastOrigIndex) {
      segments.push({ text: text.slice(lastOrigIndex, origStart), match: false });
    }
    if (origEnd > origStart) {
      segments.push({ text: text.slice(origStart, origEnd), match: true });
      lastOrigIndex = origEnd;
    }
  }

  if (lastOrigIndex < text.length) {
    segments.push({ text: text.slice(lastOrigIndex), match: false });
  }

  return segments;
}
