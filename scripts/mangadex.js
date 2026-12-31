// MangaDex extension for Duoyomi (JavaScriptCore runtime)
// Uses the official public MangaDex REST API (https://api.mangadex.org).

const API_BASE = "https://api.mangadex.org";
const UPLOADS_BASE = "https://uploads.mangadex.org";
const USER_AGENT = "Duoyomi-MangaDex-Extension/1.0";
const PAGE_LIMIT = 24;
const CHAPTER_FEED_LIMIT = 100;
const MAX_CHAPTER_PAGES = 5; // Up to 500 chapters per title
const PREFERRED_LANGUAGE = "en";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_HOST_REGEX = /^(?:www\.)?mangadex\.org$/i;

function extractURLPath(rawURL) {
    const trimmed = String(rawURL || "").trim().split(/[?#]/)[0];
    if (!trimmed) return "";
    const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(trimmed);
    if (hostMatch) {
        if (!ALLOWED_HOST_REGEX.test(hostMatch[1].toLowerCase())) return "";
        return trimmed.replace(/^https?:\/\/[^/]+/i, "") || "/";
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "";
    return trimmed.charAt(0) === "/" ? trimmed : "/" + trimmed;
}

function buildQuery(params) {
    const parts = [];
    for (const key of Object.keys(params)) {
        const value = params[key];
        if (value === undefined || value === null || value === "") continue;
        if (Array.isArray(value)) {
            for (const item of value) {
                if (item !== undefined && item !== null && item !== "") {
                    parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(item)));
                }
            }
        } else {
            parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
        }
    }
    return parts.join("&");
}

async function fetchJSON(path, params) {
    const query = params ? buildQuery(params) : "";
    const url = API_BASE + path + (query ? "?" + query : "");
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "application/json",
            "User-Agent": USER_AGENT
        }
    });

    if (response.status < 200 || response.status >= 300) {
        throw new Error("MangaDex API HTTP " + response.status + " for " + path);
    }

    const parsed = host.parseJSON(response.body);
    if (!parsed || typeof parsed !== "object") {
        throw new Error("Invalid JSON response from MangaDex for " + path);
    }
    if (parsed.result && parsed.result !== "ok") {
        throw new Error("MangaDex API returned result '" + parsed.result + "'");
    }
    return parsed;
}

function pickLocalized(map, fallback) {
    if (!map || typeof map !== "object") return fallback || "";
    if (map[PREFERRED_LANGUAGE]) return map[PREFERRED_LANGUAGE];
    if (map.en) return map.en;
    if (map["ja-ro"]) return map["ja-ro"];
    if (map.ja) return map.ja;
    const keys = Object.keys(map);
    if (keys.length > 0 && map[keys[0]]) return map[keys[0]];
    return fallback || "";
}

function mapStatus(raw) {
    switch (String(raw || "").toLowerCase()) {
        case "ongoing": return "ongoing";
        case "completed": return "completed";
        case "hiatus": return "hiatus";
        case "cancelled": return "cancelled";
        default: return "unknown";
    }
}

function extractCoverURL(mangaId, relationships, suffix) {
    if (!Array.isArray(relationships)) return undefined;
    for (const rel of relationships) {
        if (rel && rel.type === "cover_art" && rel.attributes && rel.attributes.fileName) {
            const fileName = rel.attributes.fileName;
            return UPLOADS_BASE + "/covers/" + mangaId + "/" + fileName + (suffix || ".256.jpg");
        }
    }
    return undefined;
}

function extractRelationshipNames(relationships, type) {
    const names = [];
    if (!Array.isArray(relationships)) return names;
    for (const rel of relationships) {
        if (rel && rel.type === type && rel.attributes && rel.attributes.name) {
            const name = String(rel.attributes.name).trim();
            if (name && names.indexOf(name) === -1) {
                names.push(name);
            }
        }
    }
    return names;
}

function mapMangaSummary(entity) {
    const attrs = entity.attributes || {};
    return {
        id: entity.id,
        title: pickLocalized(attrs.title, "Untitled"),
        coverURL: extractCoverURL(entity.id, entity.relationships, ".256.jpg"),
        status: mapStatus(attrs.status)
    };
}

function mapMangaListResponse(response, page) {
    const data = Array.isArray(response.data) ? response.data : [];
    const total = typeof response.total === "number" ? response.total : data.length;
    const offset = typeof response.offset === "number" ? response.offset : 0;
    const limit = typeof response.limit === "number" ? response.limit : PAGE_LIMIT;

    return {
        items: data.map(mapMangaSummary),
        hasNextPage: offset + limit < total,
        page: page
    };
}

function parseOptionalNumber(raw) {
    if (raw === undefined || raw === null || raw === "") return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? num : undefined;
}

function mapChapter(entity) {
    const attrs = entity.attributes || {};
    const externalURL = attrs.externalUrl || undefined;
    const pageCount = typeof attrs.pages === "number" ? attrs.pages : undefined;
    const isExternal = Boolean(externalURL && (!pageCount || pageCount === 0));
    const groups = extractRelationshipNames(entity.relationships, "scanlation_group");
    const scanlator = groups.length > 0 ? groups.join(", ") : undefined;

    return {
        id: entity.id,
        title: attrs.title || "",
        volumeNumber: parseOptionalNumber(attrs.volume),
        chapterNumber: parseOptionalNumber(attrs.chapter),
        scanlator: scanlator,
        language: attrs.translatedLanguage || PREFERRED_LANGUAGE,
        externalURL: externalURL,
        pageCount: pageCount,
        uploadedAt: attrs.publishAt || attrs.readableAt || attrs.createdAt || undefined,
        availability: isExternal ? "external" : "free"
    };
}

function deduplicateChapters(chapters) {
    const byKey = {};
    const order = [];

    for (const chapter of chapters) {
        const key = chapter.chapterNumber !== undefined
            ? "ch:" + String(chapter.chapterNumber)
            : "id:" + chapter.id;

        if (!(key in byKey)) {
            byKey[key] = chapter;
            order.push(key);
            continue;
        }

        const existing = byKey[key];
        const existingReadable = existing.availability === "free";
        const candidateReadable = chapter.availability === "free";

        // Prefer in-app readable chapters over external-only links.
        if (candidateReadable && !existingReadable) {
            byKey[key] = chapter;
            continue;
        }
        if (existingReadable && !candidateReadable) {
            continue;
        }

        // Otherwise keep the newer upload.
        const existingTime = existing.uploadedAt ? Date.parse(existing.uploadedAt) : 0;
        const candidateTime = chapter.uploadedAt ? Date.parse(chapter.uploadedAt) : 0;
        if (candidateTime > existingTime) {
            byKey[key] = chapter;
        }
    }

    const result = order.map(function(k) { return byKey[k]; });
    result.sort(function(a, b) {
        const hasA = a.chapterNumber !== undefined;
        const hasB = b.chapterNumber !== undefined;
        if (hasA && hasB && a.chapterNumber !== b.chapterNumber) {
            return b.chapterNumber - a.chapterNumber;
        }
        if (hasA && !hasB) return -1;
        if (!hasA && hasB) return 1;
        const timeA = a.uploadedAt ? Date.parse(a.uploadedAt) : 0;
        const timeB = b.uploadedAt ? Date.parse(b.uploadedAt) : 0;
        return timeB - timeA;
    });
    return result;
}

var source = {
    async fetchPopular(page) {
        const safePage = Math.max(1, page || 1);
        const offset = (safePage - 1) * PAGE_LIMIT;
        const response = await fetchJSON("/manga", {
            "limit": PAGE_LIMIT,
            "offset": offset,
            "includes[]": ["cover_art"],
            "contentRating[]": ["safe", "suggestive"],
            "availableTranslatedLanguage[]": [PREFERRED_LANGUAGE],
            "hasAvailableChapters": "true",
            "order[followedCount]": "desc"
        });
        return mapMangaListResponse(response, safePage);
    },

    async fetchLatest(page) {
        const safePage = Math.max(1, page || 1);
        const offset = (safePage - 1) * PAGE_LIMIT;
        const response = await fetchJSON("/manga", {
            "limit": PAGE_LIMIT,
            "offset": offset,
            "includes[]": ["cover_art"],
            "contentRating[]": ["safe", "suggestive"],
            "availableTranslatedLanguage[]": [PREFERRED_LANGUAGE],
            "hasAvailableChapters": "true",
            "order[latestUploadedChapter]": "desc"
        });
        return mapMangaListResponse(response, safePage);
    },

    async search(query, filters, page) {
        const safePage = Math.max(1, page || 1);
        const offset = (safePage - 1) * PAGE_LIMIT;
        const trimmed = String(query || "").trim();
        const params = {
            "limit": PAGE_LIMIT,
            "offset": offset,
            "includes[]": ["cover_art"],
            "contentRating[]": ["safe", "suggestive"]
        };
        if (trimmed) {
            params.title = trimmed;
            params["order[relevance]"] = "desc";
        } else {
            params["order[followedCount]"] = "desc";
        }
        const response = await fetchJSON("/manga", params);
        return mapMangaListResponse(response, safePage);
    },

    async fetchMangaDetails(id) {
        const response = await fetchJSON("/manga/" + encodeURIComponent(id), {
            "includes[]": ["cover_art", "author", "artist"]
        });
        const entity = response.data;
        if (!entity) {
            throw new Error("MangaDex returned empty details for " + id);
        }
        const attrs = entity.attributes || {};
        const altTitles = [];
        if (Array.isArray(attrs.altTitles)) {
            for (const entry of attrs.altTitles) {
                const value = pickLocalized(entry, "");
                if (value && altTitles.indexOf(value) === -1) {
                    altTitles.push(value);
                }
            }
        }
        const genres = [];
        if (Array.isArray(attrs.tags)) {
            for (const tag of attrs.tags) {
                const name = tag && tag.attributes ? pickLocalized(tag.attributes.name, "") : "";
                if (name && genres.indexOf(name) === -1) {
                    genres.push(name);
                }
            }
        }

        return {
            id: entity.id,
            title: pickLocalized(attrs.title, "Untitled"),
            alternativeTitles: altTitles,
            synopsis: pickLocalized(attrs.description, "") || undefined,
            authors: extractRelationshipNames(entity.relationships, "author"),
            artists: extractRelationshipNames(entity.relationships, "artist"),
            genres: genres,
            status: mapStatus(attrs.status),
            coverURL: extractCoverURL(entity.id, entity.relationships, ".512.jpg"),
            contentRating: attrs.contentRating || undefined,
            webURL: "https://mangadex.org/title/" + entity.id
        };
    },

    async fetchChapters(mangaId) {
        const allChapters = [];
        let offset = 0;

        for (let iteration = 0; iteration < MAX_CHAPTER_PAGES; iteration++) {
            const response = await fetchJSON("/manga/" + encodeURIComponent(mangaId) + "/feed", {
                "limit": CHAPTER_FEED_LIMIT,
                "offset": offset,
                "translatedLanguage[]": [PREFERRED_LANGUAGE],
                "includes[]": ["scanlation_group"],
                "contentRating[]": ["safe", "suggestive", "erotica"],
                "order[chapter]": "desc"
            });

            const batch = Array.isArray(response.data) ? response.data : [];
            for (const item of batch) {
                allChapters.push(mapChapter(item));
            }

            const total = typeof response.total === "number" ? response.total : batch.length;
            offset += CHAPTER_FEED_LIMIT;
            if (batch.length < CHAPTER_FEED_LIMIT || offset >= total) {
                break;
            }
        }

        return deduplicateChapters(allChapters);
    },

    async fetchPages(chapterId) {
        const response = await fetchJSON("/at-home/server/" + encodeURIComponent(chapterId));
        const baseUrl = response.baseUrl;
        const chapter = response.chapter;
        if (!baseUrl || !chapter || !chapter.hash) {
            throw new Error("MangaDex At-Home response missing chapter payload.");
        }

        const preferDataSaver = host.isDataSaverEnabled();
        const dataSaverFiles = Array.isArray(chapter.dataSaver) ? chapter.dataSaver : [];
        const fullFiles = Array.isArray(chapter.data) ? chapter.data : [];

        const useDataSaver = preferDataSaver && dataSaverFiles.length > 0;
        const files = useDataSaver ? dataSaverFiles : fullFiles;
        const qualitySegment = useDataSaver ? "data-saver" : "data";

        return files.map(function(fileName, index) {
            return {
                index: index,
                imageURL: baseUrl + "/" + qualitySegment + "/" + chapter.hash + "/" + fileName,
                headers: {
                    "User-Agent": USER_AGENT
                }
            };
        });
    },

    resolveURL: async function(url) {
        const path = extractURLPath(url);
        const seriesMatch = /^\/(?:title|manga)\/([^/]+)(?:\/|$)/i.exec(path);
        if (seriesMatch && UUID_REGEX.test(seriesMatch[1])) {
            return { seriesId: seriesMatch[1].toLowerCase() };
        }

        const chapterMatch = /^\/chapter\/([^/]+)(?:\/|$)/i.exec(path);
        if (!chapterMatch || !UUID_REGEX.test(chapterMatch[1])) {
            return null;
        }

        const chapterId = chapterMatch[1].toLowerCase();
        const response = await host.httpRequest({
            url: API_BASE + "/chapter/" + encodeURIComponent(chapterId),
            method: "GET",
            headers: {
                "Accept": "application/json",
                "User-Agent": USER_AGENT
            }
        });

        if (response.status === 404) {
            return null;
        }
        if (response.status < 200 || response.status >= 300) {
            throw new Error("MangaDex API HTTP " + response.status + " for /chapter/" + chapterId);
        }

        const parsed = host.parseJSON(response.body);
        if (!parsed || typeof parsed !== "object") {
            throw new Error("Invalid JSON response from MangaDex for /chapter/" + chapterId);
        }
        if (parsed.result && parsed.result !== "ok") {
            throw new Error("MangaDex API returned result '" + parsed.result + "'");
        }

        const relationships = parsed.data && Array.isArray(parsed.data.relationships)
            ? parsed.data.relationships
            : [];
        for (let i = 0; i < relationships.length; i++) {
            const rel = relationships[i];
            if (rel && rel.type === "manga" && rel.id) {
                return { seriesId: String(rel.id), chapterId: chapterId };
            }
        }
        return null;
    }
};
