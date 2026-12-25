# Duoyomi Extensions

Standalone JavaScript extension repository for [Duoyomi](https://github.com/duoyomi/Duoyomi).

## Add This Repository in Duoyomi

1. Open **Duoyomi → Browse → Extensions**.
2. Tap **+** (**Add Repository**).
3. Enter:

```text
https://raw.githubusercontent.com/duoyomi/extensions/main/index.json
```

4. Pull to refresh if needed, then tap **Install** next to **MangaDex**.

## Included Extensions

- **MangaDex (`mangadex` v1.0.0)** — Official public MangaDex REST API (`https://api.mangadex.org`) with popular/latest/search feeds, localized metadata, chapter-number deduplication (preferring in-app readable releases over external links), and live **Data Saver** support.
- **MANGA Plus (`mangaplus` v1.0.0)** — Official Shueisha MANGA Plus binary Protobuf API (`https://jumpg-webapi.tokyo-cdn.com/api`) with `SESSION-TOKEN` headers, `Plus-Vw-Token` page authorization, XOR image decryption, and live **Data Saver** quality selection.
- **Weeb Central (`weebcentral` v1.0.0)** — HTML scraper for `https://weebcentral.com` ported from Keiyoushi with popular/latest/search feeds, filter parameter support, Official/Unknown scanlator detection, season-based chapter indexing, and full chapter image extraction.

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
      "rateLimitRPS": 4.0
    }
  ]
}
```

Each script runs inside Duoyomi's isolated `JavaScriptCore` runtime with the `host` API (`httpRequest`, `select`, `base64Encode`, `base64Decode`, `parseJSON`, `log`, `isDataSaverEnabled`) and exposes a global `source` object (or `module.exports`) implementing `fetchPopular`, `fetchLatest`, `search`, `fetchMangaDetails`, `fetchChapters`, and `fetchPages`.
