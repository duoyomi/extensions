# Duoyomi Extensions

Standalone JavaScript extension repository for [Duoyomi](https://github.com/duoyomi/Duoyomi).

## Add This Repository in Duoyomi

1. Open **Duoyomi → Browse → Extensions**.
2. Tap **+** (**Add Repository**).
3. Enter:

```text
https://raw.githubusercontent.com/duoyomi/extensions/main/index.json
```

4. Pull to refresh if needed, then tap **Install** next to the extension you want.

## Included Extensions

- **MangaDex (`mangadex` v1.0.2)** — Official public MangaDex REST API (`https://api.mangadex.org`) with popular/latest/search feeds, localized metadata, chapter-number deduplication (preferring in-app readable releases over external links), live **Data Saver** support, `resolveURL` deep link resolution, and declarative `backup` mapping metadata.
- **MANGA Plus (`mangaplus` v1.0.2)** — Official Shueisha MANGA Plus binary Protobuf API (`https://jumpg-webapi.tokyo-cdn.com/api`) with `SESSION-TOKEN` headers, `Plus-Vw-Token` page authorization, XOR image decryption, live **Data Saver** quality selection, `resolveURL` deep link resolution, and declarative `backup` mapping metadata.
- **Weeb Central (`weebcentral` v1.0.1)** — HTML scraper for `https://weebcentral.com` ported from Keiyoushi with popular/latest/search feeds, filter parameter support, Official/Unknown scanlator detection, season-based chapter indexing, full chapter image extraction, `resolveURL` deep link resolution, and declarative `backup` mapping metadata.
- **Asura Scans (`asurascans` v1.0.1)** — Hybrid REST API + Astro HTML extractor for `https://asurascans.com` with popular/latest/search feeds, dynamic genre filters, locked early-access chapter detection, `imageHeaders` (`Referer`), tile-unscramble page descriptors (`tileUnscramble`), `resolveURL` deep link resolution, and declarative `backup` mapping metadata.
- **Webtoons.com (`webtoons` v1.0.1)** — Official Originals and Canvas extension for `https://www.webtoons.com` with mobile API episode listing, season-aware numbering, MotionToon fallback, live **Data Saver** quality selection, `imageHeaders` (`Referer`), `resolveURL` deep link resolution, and declarative `backup` mapping metadata.
- **MangaK (`mangak` v1.0.1)** — Next.js + JSON API extension for `https://mangak.io` (successor to MangaBuddy) with popular/latest/search feeds, tri-state genre filtering, `imageHeaders` (`Referer`), `resolveURL` deep link resolution, and declarative `backup` mapping metadata.

## Repository Format

`index.json` follows Duoyomi's `ExtensionRepositoryIndex` schema:

```json
{
  "name": "Duoyomi Extensions",
  "description": "JavaScript extensions for Duoyomi.",
  "extensions": [
    {
      "id": "example",
      "name": "Example",
      "version": "1.0.0",
      "languages": ["en"],
      "runtime": "javascript",
      "scriptURL": "scripts/example.js",
      "capabilities": ["popular", "latest", "search"],
      "rateLimitRPS": 4.0,
      "imageHeaders": {
        "Referer": "https://example.com/"
      },
      "backup": {
        "sourceIds": ["1234567890123456789"],
        "sourceNames": ["Example"],
        "mangaURLTemplate": "/series/{id}",
        "chapterURLTemplate": "/chapters/{id}",
        "mangaURLMarkers": ["/series/"],
        "chapterURLMarkers": ["/chapters/"],
        "hosts": ["example.com"]
      }
    }
  ]
}
```

The optional `imageHeaders` map provides default HTTP headers (such as `Referer`) for cover artwork and image requests; script-exported `source.imageHeaders` are overlaid by manifest `imageHeaders`. Pages may also return `tileUnscramble: { cols, rows, tiles }` for grid-scrambled images (handled natively in Duoyomi's `ImagePixelTransformer`).

The optional `backup` object keeps the Duoyomi host app completely extension-agnostic when importing or exporting backups. `sourceIds` accepts stringified 64-bit integers so IDs exceeding JavaScript's `Number.MAX_SAFE_INTEGER` stay exact.

Each script runs inside Duoyomi's isolated `JavaScriptCore` runtime with the `host` API (`httpRequest`, `select`, `base64Encode`, `base64Decode`, `parseJSON`, `log`, `isDataSaverEnabled`) and exposes a global `source` object (or `module.exports`) implementing `fetchPopular`, `fetchLatest`, `search`, `fetchMangaDetails`, `fetchChapters`, `fetchPages`, and optional `resolveURL(url)`.
