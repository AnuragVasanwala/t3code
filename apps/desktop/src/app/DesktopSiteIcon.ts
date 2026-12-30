import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/**
 * Finds a website's icon for a project or thread icon. Runs in the main process because a page
 * cannot read another site's HTML. Sends no cookies; the renderer rasterizes what comes back.
 */
const MAX_PAGE_BYTES = 512_000;
const MAX_ICON_BYTES = 256_000;
const MAX_CANDIDATES = 6;
const TIMEOUT = "10 seconds";
const REQUEST_HEADERS = {
  accept: "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8",
  "user-agent": "Mozilla/5.0 (compatible; T3Code)",
};
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Accepts a bare host such as `github.com`; only http and https. */
export function siteUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*2f;|&#0*47;/gi, "/")
    .replace(/&amp;/g, "&");
}

function tagAttributes(tag: string): ReadonlyMap<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tag.replace(/^<[a-z]+/i, "").matchAll(pattern)) {
    const name = match[1]!.toLowerCase();
    if (!attributes.has(name)) {
      attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
    }
  }
  return attributes;
}

function iconScore(attributes: ReadonlyMap<string, string>): number | null {
  const rels = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
  const touch = rels.includes("apple-touch-icon") || rels.includes("apple-touch-icon-precomposed");
  // `mask-icon` is a one-color Safari pin icon, so it is left out.
  if (!touch && !rels.includes("icon")) return null;
  const href = attributes.get("href") ?? "";
  const sizes = (attributes.get("sizes") ?? "").toLowerCase();
  if (attributes.get("type")?.toLowerCase() === "image/svg+xml" || /\.svg(?:$|[?#])/i.test(href)) {
    return 1_000;
  }
  const largest = Math.max(0, ...sizes.split(/\s+/).map((size) => Number(size.split("x")[0]) || 0));
  if (largest >= 48) return 500 + Math.min(largest, 256);
  return largest > 0 ? largest : touch ? 400 : 16;
}

/** Icon URLs from a page's `<link>` tags, best first, then the site's `/favicon.ico`. */
export function siteIconCandidates(html: string, pageUrl: string): ReadonlyArray<string> {
  const baseHref = /<base\b[^>]*>/i.exec(html);
  let base = pageUrl;
  try {
    const href = baseHref ? tagAttributes(baseHref[0]).get("href") : undefined;
    if (href) base = new URL(href, pageUrl).href;
  } catch {
    base = pageUrl;
  }
  const scored: Array<{ readonly url: string; readonly score: number }> = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = tagAttributes(match[0]);
    const score = iconScore(attributes);
    const href = attributes.get("href")?.trim();
    if (score === null || !href) continue;
    try {
      const url = new URL(href, base);
      if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "data:") {
        scored.push({ url: url.href, score });
      }
    } catch {
      continue;
    }
  }
  const ordered = scored.toSorted((a, b) => b.score - a.score).map((entry) => entry.url);
  try {
    ordered.push(new URL("/favicon.ico", pageUrl).href);
  } catch {
    // An unparsable page URL has no fallback icon.
  }
  return [...new Set(ordered)].slice(0, MAX_CANDIDATES);
}

/** The image type from the bytes, since servers often label icons as octet streams. */
export function iconMimeType(bytes: Buffer, declared: string | null): string | null {
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x0001_0000) return "image/x-icon";
  if (
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  if (/<svg[\s>]/i.test(bytes.subarray(0, 4_096).toString("utf8"))) return "image/svg+xml";
  const type = declared?.split(";", 1)[0]?.trim().toLowerCase();
  return type?.startsWith("image/") && type !== "image/svg+xml" ? type : null;
}

const readCapped = (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
  keepHead: boolean,
) =>
  Effect.suspend(() => {
    const chunks: Uint8Array[] = [];
    let length = 0;
    return response.stream.pipe(
      Stream.takeWhile((chunk) => {
        if (length > maxBytes) return false;
        chunks.push(chunk);
        length += chunk.byteLength;
        return true;
      }),
      Stream.runDrain,
      Effect.map(() => {
        const bytes = Buffer.concat(chunks, length);
        if (length <= maxBytes) return bytes;
        // A page's icon links sit in its head, so a long page is read only that far.
        return keepHead ? bytes.subarray(0, maxBytes) : null;
      }),
    );
  });

const iconFromResponse = (response: HttpClientResponse.HttpClientResponse) =>
  readCapped(response, MAX_ICON_BYTES, false).pipe(
    Effect.map((bytes) => {
      if (!bytes || bytes.length === 0) return null;
      const mime = iconMimeType(bytes, response.headers["content-type"] ?? null);
      return mime ? `data:${mime};base64,${bytes.toString("base64")}` : null;
    }),
  );

const get = Effect.fnUntraced(function* (url: string) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.followRedirects(5),
    HttpClient.filterStatusOk,
  );
  return yield* client.get(url, { headers: REQUEST_HEADERS });
});

const fetchIcon = (url: string) => {
  if (url.startsWith("data:")) {
    return Effect.succeed(
      /^data:image\//i.test(url) && url.length <= MAX_ICON_BYTES * 2 ? url : null,
    );
  }
  return get(url).pipe(
    Effect.flatMap(iconFromResponse),
    Effect.orElseSucceed(() => null),
  );
};

/** A data URL of the site's icon, or null when the site has none that loads. */
export const fetchSiteIcon = Effect.fn("DesktopSiteIcon.fetchSiteIcon")(function* (input: string) {
  const url = siteUrl(input);
  if (!url) return null;
  const found = yield* Effect.gen(function* () {
    const page = yield* get(url.href).pipe(Effect.option);
    let html = "";
    let pageUrl = url.href;
    if (Option.isSome(page)) {
      pageUrl = page.value.request.url;
      if (page.value.headers["content-type"]?.toLowerCase().startsWith("image/")) {
        return yield* iconFromResponse(page.value).pipe(Effect.orElseSucceed(() => null));
      }
      const bytes = yield* readCapped(page.value, MAX_PAGE_BYTES, true).pipe(
        Effect.orElseSucceed(() => null),
      );
      html = bytes?.toString("utf8") ?? "";
    }
    for (const candidate of siteIconCandidates(html, pageUrl)) {
      const icon = yield* fetchIcon(candidate);
      if (icon) return icon;
    }
    return null;
  }).pipe(Effect.timeoutOption(TIMEOUT));
  return Option.getOrNull(found);
});
