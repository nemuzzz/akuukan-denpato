/* Pure full-text & fuzzy wiki search engine. No DOM or storage dependencies. */
(function (scope) {
  const MAX_QUERY_LEN = 120;
  const MAX_TOKENS = 8;
  const ENTITY_MAP = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
  };

  function normalizeText(str) {
    return String(str ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase();
  }

  function decodeEntities(text) {
    return String(text || '')
      .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos|mdash|ndash|hellip);/gi, m => ENTITY_MAP[m.toLowerCase()] || m)
      .replace(/&#(\d+);/g, (_, num) => {
        const code = Number(num);
        return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = parseInt(hex, 16);
        return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
      });
  }

  function htmlToPlainText(html) {
    const spaced = String(html || '')
      .replace(/<\s*(?:br|hr)\s*\/?>/gi, ' ')
      .replace(/<\/(?:p|div|h[1-6]|li|blockquote|tr|td|th|summary|details)>/gi, ' ')
      .replace(/<[^>]+>/g, '');
    return decodeEntities(spaced).replace(/\s+/g, ' ').trim();
  }

  function extractHeadings(html) {
    const headings = [];
    const re = /<h([2-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
    let m;
    while ((m = re.exec(String(html || ''))) !== null) {
      const text = htmlToPlainText(m[2]);
      if (text) headings.push(text);
    }
    return headings;
  }

  function cleanWikiLinks(text) {
    return String(text || '').replace(/\[\[([^\]\n]{1,100})\]\]/g, '$1');
  }

  function tokenize(query) {
    const normalized = normalizeText(String(query || '').slice(0, MAX_QUERY_LEN)).trim();
    if (!normalized) return { raw: '', normalized: '', tokens: [] };
    const tokens = [...new Set(normalized.split(/\s+/).filter(Boolean))].slice(0, MAX_TOKENS);
    return { raw: String(query || '').trim().slice(0, MAX_QUERY_LEN), normalized, tokens };
  }

  function countOccurrences(haystack, needle, cap = 5) {
    if (!needle) return 0;
    let count = 0;
    let pos = 0;
    while (count < cap) {
      const idx = haystack.indexOf(needle, pos);
      if (idx === -1) break;
      count++;
      pos = idx + needle.length;
    }
    return count;
  }

  function fuzzySubsequenceScore(haystack, query) {
    if (query.length < 2 || query.length > 24 || haystack.length < query.length) return 0;
    let qi = 0;
    let consecutive = 0;
    let maxConsecutive = 0;
    let firstIdx = -1;
    let lastIdx = -1;
    for (let hi = 0; hi < haystack.length && qi < query.length; hi++) {
      if (haystack[hi] === query[qi]) {
        if (firstIdx === -1) firstIdx = hi;
        if (lastIdx === hi - 1) consecutive++;
        else consecutive = 1;
        if (consecutive > maxConsecutive) maxConsecutive = consecutive;
        lastIdx = hi;
        qi++;
      }
    }
    if (qi !== query.length) return 0;
    const span = lastIdx - firstIdx + 1;
    const compactness = query.length / span;
    return Math.round(24 + compactness * 30 + maxConsecutive * 5);
  }

  function buildSnippet(sourceText, tokens, radius = 34) {
    const text = String(sourceText || '').trim();
    if (!text) return '';
    const norm = normalizeText(text);
    let bestPos = -1;
    let bestLen = 0;
    for (const token of tokens) {
      const idx = norm.indexOf(token);
      if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
        bestPos = idx;
        bestLen = token.length;
      }
    }
    if (bestPos === -1) {
      return text.length > radius * 2 + 12 ? text.slice(0, radius * 2 + 12) + '…' : text;
    }
    const start = Math.max(0, bestPos - radius);
    const end = Math.min(text.length, bestPos + bestLen + radius + 16);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    return prefix + text.slice(start, end).trim() + suffix;
  }

  function highlightSegments(text, tokens) {
    const str = String(text || '');
    if (!str || !tokens || !tokens.length) return [{ text: str, hit: false }];
    const norm = normalizeText(str);
    // Map normalized indices safely when lengths match (common for CJK/ASCII); fallback to simple case-insensitive regex.
    const ranges = [];
    if (norm.length === str.length) {
      for (const token of tokens) {
        if (!token) continue;
        let from = 0;
        while (from < norm.length) {
          const idx = norm.indexOf(token, from);
          if (idx === -1) break;
          ranges.push([idx, idx + token.length]);
          from = idx + token.length;
        }
      }
    } else {
      const escaped = tokens
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)
        .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (escaped.length) {
        const re = new RegExp(escaped.join('|'), 'gi');
        let m;
        while ((m = re.exec(str)) !== null) {
          if (!m[0].length) break;
          ranges.push([m.index, m.index + m[0].length]);
        }
      }
    }
    if (!ranges.length) return [{ text: str, hit: false }];
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [];
    for (const [s, e] of ranges) {
      if (!merged.length || s > merged[merged.length - 1][1]) {
        merged.push([s, e]);
      } else if (e > merged[merged.length - 1][1]) {
        merged[merged.length - 1][1] = e;
      }
    }
    const segments = [];
    let cursor = 0;
    for (const [s, e] of merged) {
      if (s > cursor) segments.push({ text: str.slice(cursor, s), hit: false });
      segments.push({ text: str.slice(s, e), hit: true });
      cursor = e;
    }
    if (cursor < str.length) segments.push({ text: str.slice(cursor), hit: false });
    return segments;
  }

  const textCache = new Map();
  function getExtracted(entry) {
    const key = entry.id || entry.title;
    const html = String(entry.html || '');
    const cached = textCache.get(key);
    if (cached && cached.html === html) return cached;
    const extracted = {
      html,
      body: htmlToPlainText(html),
      headings: extractHeadings(html),
    };
    if (textCache.size > 4000) textCache.clear();
    textCache.set(key, extracted);
    return extracted;
  }

  function ancestorTitles(entries, entryId) {
    if (!entryId) return [];
    const byId = new Map(entries.map(e => [e.id, e]));
    const chain = [];
    const seen = new Set([entryId]);
    let parentId = byId.get(entryId)?.parentId ?? null;
    while (parentId !== null) {
      if (seen.has(parentId) || !byId.has(parentId)) break;
      seen.add(parentId);
      const p = byId.get(parentId);
      chain.unshift(p.title);
      parentId = p.parentId ?? null;
    }
    return chain;
  }

  /**
   * Search across worlds.
   * @param {Object} params
   * @param {Record<string, Record<string, Object>>} params.pages - map of worldName -> { title: entry }
   * @param {string} params.currentWorld
   * @param {string} params.query
   * @param {'current'|'all'} [params.scope='current']
   * @param {string} [params.category='']
   * @param {number} [params.limit=50]
   */
  function search({ pages, currentWorld, query, scope: searchScope = 'current', category = '', limit = 50 }) {
    const parsed = tokenize(query);
    const worldNames =
      searchScope === 'all' ? Object.keys(pages || {}) : pages?.[currentWorld] ? [currentWorld] : [];
    const filterCat = category ? normalizeText(category).trim() : '';
    const results = [];

    for (const worldName of worldNames) {
      const worldEntries = Object.values(pages[worldName] || {});
      for (const entry of worldEntries) {
        if (filterCat && normalizeText(entry.category || '') !== filterCat) continue;
        const extracted = getExtracted(entry);
        const ancestors = ancestorTitles(worldEntries, entry.id);

        if (!parsed.tokens.length) {
          results.push({
            world: worldName,
            entry,
            ancestors,
            score: worldName === currentWorld ? 10 : 0,
            matchSource: 'title',
            sourceLabel: entry.category || '词条',
            snippet: extracted.body.slice(0, 72) + (extracted.body.length > 72 ? '…' : ''),
            tokens: [],
            jumpTerm: '',
          });
          continue;
        }

        const titleNorm = normalizeText(entry.title);
        const categoryNorm = normalizeText(entry.category || '');
        const ancNorm = normalizeText(ancestors.join(' '));
        const headingsRaw = extracted.headings;
        const headingsNorm = headingsRaw.map(normalizeText);
        const infoFieldsRaw = (entry.info?.fields || []).map(f => `${f.label}：${cleanWikiLinks(f.value)}`);
        const infoTitleRaw = cleanWikiLinks(entry.info?.title || '');
        const infoCaptionRaw = cleanWikiLinks(entry.info?.caption || '');
        const infoAllRaw = [infoTitleRaw, infoCaptionRaw, ...infoFieldsRaw].filter(Boolean);
        const infoNorm = infoAllRaw.map(normalizeText);
        const bodyNorm = normalizeText(extracted.body);

        let allMatched = true;
        let score = 0;
        let titleHits = 0;
        let headingFocusHits = 0;
        let infoFocusHits = 0;
        let categoryFocusHits = 0;
        let bodyFocusHits = 0;
        let bestHeading = '';
        let bestInfoField = '';
        const nonTitleTokens = [];

        for (const token of parsed.tokens) {
          const inTitle = titleNorm.includes(token);
          const inCat = categoryNorm.includes(token) || ancNorm.includes(token);
          const hIdx = headingsNorm.findIndex(h => h.includes(token));
          const inHeading = hIdx !== -1;
          const iIdx = infoNorm.findIndex(f => f.includes(token));
          const inInfo = iIdx !== -1;
          const bCount = countOccurrences(bodyNorm, token, 5);
          const inBody = bCount > 0;

          if (!inTitle && !inCat && !inHeading && !inInfo && !inBody) {
            allMatched = false;
            break;
          }
          if (!inTitle) nonTitleTokens.push(token);
          if (inTitle) {
            titleHits++;
            score += 170;
            if (titleNorm.startsWith(token)) score += 45;
          }
          if (inHeading) {
            score += 115;
            if (!inTitle) {
              headingFocusHits++;
              if (!bestHeading) bestHeading = headingsRaw[hIdx];
            }
          }
          if (inCat) {
            score += 90;
            if (!inTitle) categoryFocusHits++;
          }
          if (inInfo) {
            score += 85;
            if (!inTitle) {
              infoFocusHits++;
              if (!bestInfoField) bestInfoField = infoAllRaw[iIdx];
            }
          }
          if (inBody) {
            score += 45 + Math.min(bCount - 1, 4) * 8;
            if (!inTitle) bodyFocusHits++;
          }
        }

        let matchSource = 'body';
        let sourceLabel = '正文';
        let snippet = '';
        const focusTokens = nonTitleTokens.length ? nonTitleTokens : parsed.tokens;
        let jumpTerm = focusTokens[0] || '';

        if (allMatched) {
          if (titleNorm === parsed.normalized) score += 1000;
          else if (titleNorm.startsWith(parsed.normalized)) score += 600;
          else if (titleNorm.includes(parsed.normalized)) score += 400;
          else if (bodyNorm.includes(parsed.normalized)) score += 60;

          if (worldName === currentWorld) score += 15;

          if (titleHits === parsed.tokens.length) {
            matchSource = 'title';
            sourceLabel = '标题';
            snippet = extracted.body ? buildSnippet(extracted.body, focusTokens, 32) : infoFieldsRaw[0] || '';
          } else if (headingFocusHits > 0) {
            matchSource = 'heading';
            sourceLabel = '章节';
            snippet = buildSnippet(bestHeading + (extracted.body ? ' · ' + extracted.body : ''), focusTokens, 32);
            jumpTerm = bestHeading;
          } else if (infoFocusHits > 0) {
            matchSource = 'info';
            sourceLabel = '资讯卡';
            snippet = buildSnippet(bestInfoField, focusTokens, 34);
          } else if (categoryFocusHits > 0 && bodyFocusHits === 0) {
            matchSource = 'category';
            sourceLabel = '标签';
            snippet = (ancestors.length ? ancestors.join(' / ') + ' · ' : '') + (entry.category || '');
          } else {
            matchSource = 'body';
            sourceLabel = '正文';
            snippet = buildSnippet(extracted.body, focusTokens, 34);
          }

          results.push({
            world: worldName,
            entry,
            ancestors,
            score,
            matchSource,
            sourceLabel,
            snippet,
            tokens: parsed.tokens,
            focusTokens,
            jumpTerm,
          });
        } else if (parsed.tokens.length === 1) {
          const compact = parsed.normalized.replace(/\s+/g, '');
          const fuzzy = fuzzySubsequenceScore(titleNorm, compact);
          if (fuzzy > 0) {
            results.push({
              world: worldName,
              entry,
              ancestors,
              score: fuzzy + (worldName === currentWorld ? 5 : 0),
              matchSource: 'fuzzy',
              sourceLabel: '近似匹配',
              snippet: extracted.body.slice(0, 68) + (extracted.body.length > 68 ? '…' : ''),
              tokens: [...compact],
              jumpTerm: '',
            });
          }
        }
      }
    }

    results.sort(
      (a, b) =>
        b.score - a.score ||
        (a.world === currentWorld ? 0 : 1) - (b.world === currentWorld ? 0 : 1) ||
        a.entry.title.localeCompare(b.entry.title, 'zh-CN')
    );

    const total = results.length;
    return {
      query: parsed.raw,
      tokens: parsed.tokens,
      total,
      items: results.slice(0, limit),
    };
  }

  const api = {
    normalizeText,
    htmlToPlainText,
    extractHeadings,
    tokenize,
    buildSnippet,
    highlightSegments,
    search,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.WikiSearch = api;
})(globalThis);
