import type {
  DeviceApiKeys,
  HttpRequestFn,
  ImageCandidate,
  VisualConceptSuggestion,
  VisualPluginSettings,
} from "./types";

const WIKIMEDIA_HEADERS = {
  "Api-User-Agent": "VisualNoteIllustrator/1.0 (Obsidian Plugin)",
};

const BLOCKED_FILENAME_PATTERNS = [
  /commons-logo/i,
  /wiki-?logo/i,
  /ambox/i,
  /question_book/i,
  /padlock/i,
  /disambig/i,
  /portal-puzzle/i,
  /crystal_clear/i,
  /symbol_.*svg/i,
  /edit-clear/i,
];

function isAcceptableImageUrl(url: string, mime?: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  for (const pat of BLOCKED_FILENAME_PATTERNS) {
    if (pat.test(url)) return false;
  }
  const lower = url.split("?")[0].toLowerCase();
  if (lower.endsWith(".tif") || lower.endsWith(".tiff") || lower.endsWith(".pdf") || lower.endsWith(".webm") || lower.endsWith(".ogg") || lower.endsWith(".ogv")) {
    return false;
  }
  if (mime && !mime.startsWith("image/")) {
    return false;
  }
  return true;
}

export async function searchWikipediaImages(
  query: string,
  http: HttpRequestFn
): Promise<ImageCandidate[]> {
  const url =
    "https://en.wikipedia.org/w/api.php?" +
    new URLSearchParams({
      action: "query",
      format: "json",
      origin: "*",
      generator: "search",
      gsrsearch: query,
      gsrlimit: "5",
      prop: "pageimages|info",
      piprop: "thumbnail|original",
      pithumbsize: "900",
    }).toString();

  try {
    const res = await http({ url, method: "GET", headers: WIKIMEDIA_HEADERS });
    if (res.status < 200 || res.status >= 300 || !res.json) return [];

    const pagesObj = (
      res.json as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              index?: number;
              thumbnail?: { source: string; width: number; height: number };
              original?: { source: string; width: number; height: number };
            }
          >;
        };
      }
    ).query?.pages;

    if (!pagesObj) return [];

    const pages = Object.values(pagesObj).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );

    const results: ImageCandidate[] = [];
    for (const p of pages) {
      const thumb = p.thumbnail;
      const orig = p.original;
      if (!thumb && !orig) continue;

      const isSvg = orig?.source?.toLowerCase().endsWith(".svg");
      // Prefer thumbnail URL for huge originals/SVGs so mobile downloads stay fast
      const downloadUrl =
        isSvg || (orig && orig.width > 1800)
          ? thumb?.source ?? orig!.source
          : orig?.source ?? thumb!.source;

      const w = thumb?.width ?? orig?.width ?? 0;
      const h = thumb?.height ?? orig?.height ?? 0;
      if (w > 0 && w < 180) continue;
      if (!isAcceptableImageUrl(downloadUrl)) continue;

      results.push({
        url: downloadUrl,
        thumbnailUrl: thumb?.source ?? downloadUrl,
        title: p.title ?? query,
        source: "Wikipedia",
        width: w,
        height: h,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function searchWikimediaCommons(
  query: string,
  http: HttpRequestFn
): Promise<ImageCandidate[]> {
  const url =
    "https://commons.wikimedia.org/w/api.php?" +
    new URLSearchParams({
      action: "query",
      format: "json",
      origin: "*",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${query} filetype:bitmap|drawing`,
      gsrlimit: "6",
      prop: "imageinfo",
      iiprop: "url|size|mime",
      iiurlwidth: "900",
    }).toString();

  try {
    const res = await http({ url, method: "GET", headers: WIKIMEDIA_HEADERS });
    if (res.status < 200 || res.status >= 300 || !res.json) return [];

    const pagesObj = (
      res.json as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              index?: number;
              imageinfo?: Array<{
                url: string;
                thumburl?: string;
                width: number;
                height: number;
                thumbwidth?: number;
                thumbheight?: number;
                mime?: string;
              }>;
            }
          >;
        };
      }
    ).query?.pages;

    if (!pagesObj) return [];
    const pages = Object.values(pagesObj).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );

    const results: ImageCandidate[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const useThumb =
        info.mime === "image/svg+xml" || info.width > 1600;
      const downloadUrl = useThumb && info.thumburl ? info.thumburl : info.url;
      const w = info.thumbwidth ?? info.width;
      const h = info.thumbheight ?? info.height;

      if (w < 220 || h < 150) continue;
      if (!isAcceptableImageUrl(downloadUrl, info.mime)) continue;

      const cleanTitle = (p.title ?? query)
        .replace(/^File:/i, "")
        .replace(/\.[a-z0-9]+$/i, "")
        .replace(/_/g, " ");

      results.push({
        url: downloadUrl,
        thumbnailUrl: info.thumburl ?? downloadUrl,
        title: cleanTitle,
        source: "Wikimedia",
        width: w,
        height: h,
        mime: info.mime,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function searchOpenverse(
  query: string,
  http: HttpRequestFn
): Promise<ImageCandidate[]> {
  const url =
    "https://api.openverse.org/v1/images/?" +
    new URLSearchParams({
      q: query,
      page_size: "6",
      mature: "false",
    }).toString();

  try {
    const res = await http({
      url,
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (res.status < 200 || res.status >= 300 || !res.json) return [];

    const items = (
      res.json as {
        results?: Array<{
          url: string;
          thumbnail?: string;
          title?: string;
          width?: number;
          height?: number;
          attribution?: string;
        }>;
      }
    ).results;

    if (!Array.isArray(items)) return [];

    const results: ImageCandidate[] = [];
    for (const item of items) {
      if (!isAcceptableImageUrl(item.url)) continue;
      const w = item.width ?? 0;
      const h = item.height ?? 0;
      if (w > 0 && w < 220) continue;

      results.push({
        url: item.url,
        thumbnailUrl: item.thumbnail || item.url,
        title: item.title || query,
        source: "Openverse",
        width: w,
        height: h,
        attribution: item.attribution,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function searchBraveImages(
  query: string,
  braveApiKey: string,
  http: HttpRequestFn
): Promise<ImageCandidate[]> {
  if (!braveApiKey.trim()) return [];
  const url =
    "https://api.search.brave.com/res/v1/images/search?" +
    new URLSearchParams({
      q: query,
      count: "6",
      safesearch: "moderate",
    }).toString();

  try {
    const res = await http({
      url,
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": braveApiKey.trim(),
      },
    });
    if (res.status < 200 || res.status >= 300 || !res.json) return [];

    const items = (
      res.json as {
        results?: Array<{
          title?: string;
          properties?: { url?: string; width?: number; height?: number };
          thumbnail?: { src?: string };
        }>;
      }
    ).results;

    if (!Array.isArray(items)) return [];

    const results: ImageCandidate[] = [];
    for (const item of items) {
      const imgUrl = item.properties?.url;
      if (!imgUrl || !isAcceptableImageUrl(imgUrl)) continue;
      results.push({
        url: imgUrl,
        thumbnailUrl: item.thumbnail?.src || imgUrl,
        title: item.title || query,
        source: "Brave",
        width: item.properties?.width ?? 0,
        height: item.properties?.height ?? 0,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function findCandidatesForSuggestion(
  suggestion: VisualConceptSuggestion,
  settings: VisualPluginSettings,
  keys: DeviceApiKeys,
  http: HttpRequestFn
): Promise<ImageCandidate[]> {
  const seenUrls = new Set<string>();
  const collected: ImageCandidate[] = [];

  const pushUnique = (list: ImageCandidate[]) => {
    for (const item of list) {
      const key = item.url.split("?")[0];
      if (!seenUrls.has(key)) {
        seenUrls.add(key);
        collected.push(item);
      }
    }
  };

  for (const query of suggestion.searchQueries) {
    const tasks: Array<Promise<ImageCandidate[]>> = [];
    if (settings.enableBrave && keys.braveApiKey.trim()) {
      tasks.push(searchBraveImages(query, keys.braveApiKey, http));
    }
    if (settings.enableWikipedia) {
      tasks.push(searchWikipediaImages(query, http));
    }
    if (settings.enableWikimedia) {
      tasks.push(searchWikimediaCommons(query, http));
    }
    if (settings.enableOpenverse) {
      tasks.push(searchOpenverse(query, http));
    }

    const batches = await Promise.all(tasks);
    for (const batch of batches) {
      pushUnique(batch);
    }

    if (collected.length >= 6) {
      break;
    }
  }

  return collected.slice(0, 8);
}
