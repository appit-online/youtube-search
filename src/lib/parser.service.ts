export class ParserService {

  /**
   * Walks the whole ytInitialData / InnerTube response and returns every video
   * item (classic `videoRenderer` and new `lockupViewModel` of type VIDEO),
   * independent of where YouTube nests it (shelves, cards, sections, ...).
   * Duplicates are removed by videoId, order of appearance is kept.
   */
  public collectVideos(root: any): any[] {
    const found: any[] = [];
    const seen = new Set<string>();
    const stack: any[] = [root];

    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') { continue; }

      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) { stack.push(node[i]); }
        continue;
      }

      const item = node.videoRenderer
        ? { videoRenderer: node.videoRenderer }
        : node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO'
          ? { lockupViewModel: node.lockupViewModel }
          : null;

      if (item) {
        const id = item.videoRenderer?.videoId ?? item.lockupViewModel?.contentId;
        if (id && !seen.has(id)) {
          seen.add(id);
          found.push(item);
        }
        continue; // do not descend into the video itself
      }

      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) { stack.push(node[keys[i]]); }
    }

    return found;
  }

  public parseVideo(data: any) {
    if (data?.lockupViewModel) { return this.parseLockup(data.lockupViewModel); }
    if (!data?.videoRenderer) { return undefined; }

    try {
      const vr = data.videoRenderer;

      // Titel extrahieren und evtl. Backslashes fixen
      let title = vr.title?.runs?.[0]?.text ?? '';
      title = this.cleanUpName(title);

      // Optional: decodeURIComponent nur, wenn es sinnvoll ist (hier z.B. keine Fehler werfen)
      try {
        title = decodeURIComponent(title);
      } catch {
        // ignore decode errors
      }

      // Thumbnail: letztes Thumbnail-Objekt nutzen (meist größte Auflösung)
      const thumbnails = vr.thumbnail?.thumbnails ?? [];
      const thumbnail = thumbnails.length ? thumbnails[thumbnails.length - 1] : null;

      // Views aus Text extrahieren und in Zahl konvertieren
      const viewsText = vr.viewCountText?.simpleText ?? '';
      const views = Number(viewsText.replace(/\D/g, '')) || 0;

      return {
        id: {
          videoId: vr.videoId
        },
        url: `https://www.youtube.com/watch?v=${vr.videoId}`,
        // tslint:disable-next-line:object-literal-sort-keys
        title,
        description: vr.descriptionSnippet?.runs?.[0]?.text ?? '',
        duration_raw: vr.lengthText?.simpleText ?? null,
        snippet: {
          url: `https://www.youtube.com/watch?v=${vr.videoId}`,
          // tslint:disable-next-line:object-literal-sort-keys
          duration: vr.lengthText?.simpleText ?? null,
          publishedAt: vr.publishedTimeText?.simpleText ?? null,
          thumbnails: thumbnail
            ? {
              id: vr.videoId,
              url: thumbnail.url,
              // tslint:disable-next-line:object-literal-sort-keys
              default: thumbnail,
              high: thumbnail,
              height: thumbnail.height,
              width: thumbnail.width
            }
            : null,
          title
        },
        views
      };
    } catch {
      return undefined;
    }
  }


  private parseLockup(lm: any) {
    try {
      const videoId: string = lm.contentId;
      if (!videoId) { return undefined; }

      const meta = lm.metadata?.lockupMetadataViewModel;
      const title = this.cleanUpName(meta?.title?.content ?? '');

      const sources: any[] = lm.contentImage?.thumbnailViewModel?.image?.sources ?? [];
      const thumbnail = sources.length ? sources[sources.length - 1] : null;

      const overlays: any[] = lm.contentImage?.thumbnailViewModel?.overlays ?? [];
      let duration: string | null = null;
      for (const o of overlays) {
        const badges = o?.thumbnailBottomOverlayViewModel?.badges ?? [];
        for (const b of badges) {
          const t = b?.thumbnailBadgeViewModel?.text;
          if (t && /^\d+(:\d{2})+$/.test(t)) { duration = t; }
        }
      }

      // metadata rows: [channel], [views, published]
      let views = 0;
      let publishedAt: string | null = null;
      let channel = '';
      const rows: any[] = meta?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
      rows.forEach((row, idx) => {
        for (const part of row?.metadataParts ?? []) {
          const text: string = part?.text?.content ?? '';
          const label: string = part?.accessibilityLabel ?? '';
          if (/views?$/i.test(label) || /views?$/i.test(text)) {
            views = this.parseCount(text);
          } else if (/ago$/i.test(label) || /ago$/i.test(text)) {
            publishedAt = text;
          } else if (idx === 0 && !channel) {
            channel = text;
          }
        }
      });

      return {
        id: { videoId },
        url: `https://www.youtube.com/watch?v=${videoId}`,
        // tslint:disable-next-line:object-literal-sort-keys
        title,
        description: '',
        duration_raw: duration,
        snippet: {
          url: `https://www.youtube.com/watch?v=${videoId}`,
          // tslint:disable-next-line:object-literal-sort-keys
          duration,
          publishedAt,
          thumbnails: thumbnail
            ? {
              id: videoId,
              url: thumbnail.url,
              // tslint:disable-next-line:object-literal-sort-keys
              default: thumbnail,
              high: thumbnail,
              height: thumbnail.height,
              width: thumbnail.width
            }
            : null,
          title
        },
        views
      };
    } catch {
      return undefined;
    }
  }

  /** "8.3M" -> 8300000, "12K" -> 12000, "1,234" -> 1234 */
  private parseCount(text: string): number {
    const m = text.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
    if (!m) { return 0; }
    const mult: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };
    return Math.round(parseFloat(m[1]) * (mult[(m[2] || '').toUpperCase()] || 1)) || 0;
  }

  public cleanUpName(name: string): string {
   return  name
      // Unicode-Escape-Sequenzen wie \uXXXX in Zeichen umwandeln
     .replace(/\\u[\dA-Fa-f]{4}/g, (match) =>
       String.fromCharCode(parseInt(match.slice(2), 16))
     )
     .replace(/&amp;/gi, '&')
     .replace(/&quot;/gi, '"')
     .replace(/&lt;/gi, '<')
     .replace(/&gt;/gi, '>')
     .replace(/&apos;/gi, "'")
     .replace(/[^\p{L}\p{N}\s\-_.,!?'":;%&()]/gu, '')
     .replace(/\s+/g, ' ')
     .trim();
  }

}
