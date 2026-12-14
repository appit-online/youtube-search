import got from 'got';
import { ParserService } from './parser.service.js';

const YOUTUBE_URL = 'https://www.youtube.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// SOCS=CAI skips the EU consent page
const HEADERS = {
  'accept-language': 'en-US,en;q=0.9',
  cookie: 'SOCS=CAI; CONSENT=YES+',
  'user-agent': USER_AGENT,
};
const DEFAULT_CLIENT_VERSION = '2.20250101.00.00';

const durationMap: Record<string, string> = {
  under: 'EgQQARgB',     // unter 4 Minuten
  // tslint:disable-next-line:object-literal-sort-keys
  between: 'EgQQARgD',   // 4–20 Minuten
  over: 'EgQQARgC'       // über 20 Minuten
};

const rfc3986EncodeURIComponent = (str: string) => encodeURIComponent(str).replace(/[!'()*]/g, escape);

let cachedClientVersion: string | undefined;

/** Primary path: scrape ytInitialData from the search result page. */
async function searchViaHtml(query: string, sp: string): Promise<any | null> {
  const res = await got.get(
    `${YOUTUBE_URL}/results?q=${rfc3986EncodeURIComponent(query)}&hl=en${sp ? '&sp=' + sp : ''}`,
    { headers: HEADERS }
  );
  const html: string = res.body;

  const version = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/)?.[1];
  if (version) { cachedClientVersion = version; }

  try {
    const jsonStr = html.split('var ytInitialData = ')[1].split(';</script>')[0];
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/** Fallback: InnerTube search endpoint (plain JSON, no API key needed). */
async function searchViaInnerTube(query: string, sp: string): Promise<any | null> {
  const res = await got.post(`${YOUTUBE_URL}/youtubei/v1/search?prettyPrint=false`, {
    headers: { ...HEADERS, 'content-type': 'application/json' },
    json: {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: cachedClientVersion || DEFAULT_CLIENT_VERSION,
          gl: 'US',
          hl: 'en',
        },
      },
      query,
      ...(sp ? { params: sp } : {}),
    },
    responseType: 'json',
  });
  return res.body;
}

export async function searchVideo(searchQuery: string, opts?: { duration?: 'under' | 'between' | 'over' | string }) {
  const query = searchQuery.trim();
  if (!query) { return []; }

  let sp = '';
  if (opts?.duration) {
    sp = durationMap[opts.duration] || opts.duration; // fallback falls direkter sp-Code übergeben wird
  }

  const parserService = new ParserService();
  const parse = (data: any) =>
    data
      ? parserService.collectVideos(data).map(item => parserService.parseVideo(item)).filter(Boolean)
      : [];

  let results: any[] = [];
  let htmlError: unknown;
  try {
    results = parse(await searchViaHtml(query, sp));
  } catch (e) {
    htmlError = e;
  }
  if (results.length) { return results; }

  // HTML liefert nichts (Layout-Änderung, Consent, Blocking) -> InnerTube
  try {
    return parse(await searchViaInnerTube(query, sp));
  } catch (e) {
    throw htmlError ?? e;
  }
}
