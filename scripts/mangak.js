// MangaK (formerly MangaBuddy) extension for Duoyomi (JavaScriptCore + SwiftSoup runtime)
// Ported from Keiyoushi's MangaKSource extension (https://mangak.io).

const BASE_URL = "https://mangak.io";
const API_URL = "https://api.mangak.io";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEFAULT_PAGE_LIMIT = 24;
const QUERY_LENGTH_LIMIT = 50;
const CHAPTER_NUM_REGEX = /\b(?:ch(?:apter)?|ep(?:isode)?)\s*\.?\s*(\d+(?:\.\d+)?)\b/i;
const NEXT_DATA_REGEX = /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i;
const API_ID_REGEX = /^[A-Za-z0-9]{6,16}$/;

const slugToApiId = Object.create(null);

const RESERVED_ROOT_SEGMENTS = Object.freeze({
    "search": true,
    "latest": true,
    "popular": true,
    "newest": true,
    "genres": true,
    "genre": true,
    "tags": true,
    "tag": true,
    "authors": true,
    "author": true,
    "artists": true,
    "artist": true,
    "status": true,
    "types": true,
    "type": true,
    "demographics": true,
    "formats": true,
    "az-list": true,
    "home": true,
    "login": true,
    "register": true,
    "signup": true,
    "signin": true,
    "account": true,
    "profile": true,
    "bookmarks": true,
    "history": true,
    "settings": true,
    "about": true,
    "contact": true,
    "privacy": true,
    "terms": true,
    "dmca": true,
    "api": true,
    "cdn-cgi": true,
    "rss": true,
    "sitemap.xml": true,
    "robots.txt": true
});

function buildQuery(pairs) {
    const parts = [];
    for (let i = 0; i < pairs.length; i++) {
        const key = pairs[i][0];
        const value = pairs[i][1];
        if (value === undefined || value === null || String(value) === "") continue;
        parts.push(encodeURIComponent(String(key)) + "=" + encodeURIComponent(String(value)));
    }
    return parts.join("&");
}

function resolveURL(raw) {
    if (!raw) return undefined;
    const trimmed = String(raw).trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.indexOf("//") === 0) return "https:" + trimmed;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
    if (trimmed.charAt(0) === "/") return BASE_URL + trimmed;
    return BASE_URL + "/" + trimmed;
}

function safeDecodeComponent(raw) {
    try {
        return decodeURIComponent(String(raw || ""));
    } catch (_) {
        return String(raw || "");
    }
}

function isSafeSegment(segment) {
    const value = String(segment || "").trim();
    if (!value || value === "." || value === "..") return false;
    if (/[/\\?#\s]/.test(value)) return false;
    if (/%(?:2e|2f|5c)/i.test(value)) return false;
    const decoded = safeDecodeComponent(value);
    if (!decoded || decoded === "." || decoded === ".." || /[/\\?#\s]/.test(decoded)) return false;
    return true;
}

function toFilterSlug(raw) {
    return String(raw || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .trim()
        .replace(/\s+/g, "-");
}

function normalizeTitleRef(rawId) {
    let value = String(rawId || "").trim();
    if (!value) return { slug: "", apiId: "" };

    // Strip legacy MangaBuddy "#id" fragments and query strings
    value = value.split("#")[0].split("?")[0];
    if (/^https?:\/\//i.test(value)) {
        value = value.replace(/^https?:\/\/[^/]+/i, "");
    }
    const segments = value.split("/").filter(Boolean);
    if (segments.length === 0) return { slug: "", apiId: "" };

    if (segments[0].toLowerCase() === "titles" && segments.length >= 2) {
        const combined = segments[1];
        const dash = combined.indexOf("-");
        if (dash > 0 && dash < combined.length - 1) {
            const apiId = combined.slice(0, dash);
            const slug = combined.slice(dash + 1);
            if (API_ID_REGEX.test(apiId) && isSafeSegment(slug)) {
                slugToApiId[slug] = apiId;
                return { slug: slug, apiId: apiId };
            }
        }
        return { slug: isSafeSegment(combined) ? combined : "", apiId: "" };
    }

    const first = segments[0];
    if (!isSafeSegment(first)) return { slug: "", apiId: "" };
    return { slug: first, apiId: slugToApiId[first] || "" };
}

function normalizeChapterPath(rawId) {
    let value = String(rawId || "").trim();
    if (!value) return "";

    value = value.split("#")[0].split("?")[0];
    if (/^https?:\/\//i.test(value)) {
        value = value.replace(/^https?:\/\/[^/]+/i, "");
    }
    const segments = value.split("/").filter(Boolean);
    if (segments.length === 0) return "";
    for (let i = 0; i < segments.length; i++) {
        if (!isSafeSegment(segments[i])) return "";
    }
    return "/" + segments.join("/");
}

function mapStatus(raw) {
    switch (String(raw || "").trim().toLowerCase()) {
        case "ongoing":
            return "ongoing";
        case "completed":
            return "completed";
        case "hiatus":
            return "hiatus";
        case "cancelled":
        case "canceled":
            return "cancelled";
        default:
            return "unknown";
    }
}

function mapContentRating(raw) {
    switch (String(raw || "").trim().toLowerCase()) {
        case "safe":
            return "safe";
        case "suggestive":
            return "suggestive";
        case "erotica":
            return "erotica";
        case "pornographic":
            return "pornographic";
        default:
            return undefined;
    }
}

function extractNextData(html) {
    const nodes = host.select(html, "script#__NEXT_DATA__");
    for (let i = 0; i < nodes.length; i++) {
        const raw = nodes[i].html || nodes[i].text || "";
        if (!raw) continue;
        const parsed = host.parseJSON(raw);
        if (parsed && typeof parsed === "object") return parsed;
    }
    const match = NEXT_DATA_REGEX.exec(html);
    if (match && match[1]) {
        const parsed = host.parseJSON(match[1]);
        if (parsed && typeof parsed === "object") return parsed;
    }
    return null;
}

function parseChapterNumber(name, slug, fallbackNumber) {
    const sources = [String(name || ""), String(slug || "").replace(/-/g, " ")];
    for (let i = 0; i < sources.length; i++) {
        const text = sources[i].trim();
        if (!text) continue;
        const match = CHAPTER_NUM_REGEX.exec(text);
        if (match && match[1]) {
            const parsed = parseFloat(match[1]);
            if (isFinite(parsed)) return parsed;
        }
        if (/^prologue$/i.test(text)) return 0;
    }
    if (typeof fallbackNumber === "number" && isFinite(fallbackNumber)) {
        return fallbackNumber;
    }
    return undefined;
}

async function fetchAPIJSON(url) {
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "application/json, text/plain, */*",
            "User-Agent": USER_AGENT,
            "Referer": BASE_URL + "/",
            "Origin": BASE_URL
        }
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error("MangaK API HTTP " + response.status + " for " + url);
    }
    const parsed = host.parseJSON(response.body);
    if (!parsed || typeof parsed !== "object") {
        throw new Error("Invalid JSON from MangaK API: " + url);
    }
    return parsed;
}

async function fetchHTML(url) {
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "User-Agent": USER_AGENT,
            "Referer": BASE_URL + "/"
        }
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error("MangaK HTTP " + response.status + " for " + url);
    }
    return typeof response.body === "string" ? response.body : "";
}

function mapSearchPage(payload, page) {
    const data = (payload && payload.data) || {};
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        if (!item || !item.name || !item.slug) continue;
        const slug = String(item.slug).trim();
        if (!isSafeSegment(slug)) continue;
        if (item.id) {
            slugToApiId[slug] = String(item.id);
        }
        items.push({
            id: slug,
            title: String(item.name).trim(),
            coverURL: resolveURL(item.cover),
            status: mapStatus(item.status)
        });
    }
    const pagination = data.pagination || {};
    return {
        items: items,
        hasNextPage: Boolean(pagination.has_next),
        page: page
    };
}

async function fetchInitialManga(slug) {
    const html = await fetchHTML(BASE_URL + "/" + encodeURIComponent(slug));
    const nextData = extractNextData(html);
    const manga = nextData && nextData.props && nextData.props.pageProps && nextData.props.pageProps.initialManga;
    if (!manga || !manga.id) {
        throw new Error("Could not extract MangaK series metadata for " + slug);
    }
    slugToApiId[slug] = String(manga.id);
    if (manga.slug && isSafeSegment(manga.slug)) {
        slugToApiId[String(manga.slug)] = String(manga.id);
    }
    return manga;
}

function collectEntityNames(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        const name = (entry && typeof entry === "object") ? entry.name : entry;
        if (name && String(name).trim()) {
            out.push(String(name).trim());
        }
    }
    return out;
}

var source = {
    baseURL: BASE_URL,
    imageHeaders: {
        "Referer": BASE_URL + "/"
    },

    fetchPopular: async function(page) {
        const pageNum = Math.max(1, Number(page) || 1);
        const url = API_URL + "/titles/search?" + buildQuery([
            ["sort", "views_today"],
            ["page", pageNum],
            ["limit", DEFAULT_PAGE_LIMIT]
        ]);
        const payload = await fetchAPIJSON(url);
        return mapSearchPage(payload, pageNum);
    },

    fetchLatest: async function(page) {
        const pageNum = Math.max(1, Number(page) || 1);
        const url = API_URL + "/titles/search?" + buildQuery([
            ["sort", "latest"],
            ["page", pageNum],
            ["limit", DEFAULT_PAGE_LIMIT]
        ]);
        const payload = await fetchAPIJSON(url);
        return mapSearchPage(payload, pageNum);
    },

    fetchFilters: async function() {
        const genreOptions = [];
        try {
            const payload = await fetchAPIJSON(API_URL + "/genres");
            const items = payload && payload.data && Array.isArray(payload.data.items) ? payload.data.items : [];
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (item && item.slug && item.name) {
                    genreOptions.push({ id: String(item.slug), name: String(item.name) });
                }
            }
        } catch (err) {
            host.log("Failed to fetch MangaK genres: " + err);
        }

        const filters = [
            {
                id: "sort",
                name: "Sort By",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Best Match" },
                    { id: "popular", name: "Most Followed" },
                    { id: "latest", name: "Latest Updated" },
                    { id: "newest", name: "Recently Added" },
                    { id: "rating", name: "Highest Rating" },
                    { id: "views_today", name: "Most Viewed: Today" },
                    { id: "views_7days", name: "Most Viewed: 7 Days" },
                    { id: "views_30days", name: "Most Viewed: 30 Days" },
                    { id: "views", name: "Most Viewed: All Time" },
                    { id: "bookmarks", name: "Most Bookmarks" },
                    { id: "comments", name: "Most Discussed" },
                    { id: "reviews", name: "Most Reviews" },
                    { id: "chapters", name: "Most Chapters" }
                ]
            },
            {
                id: "content_rating",
                name: "Content Rating",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "safe", name: "Safe" },
                    { id: "suggestive", name: "Suggestive" },
                    { id: "erotica", name: "Erotica" },
                    { id: "pornographic", name: "Pornographic" }
                ]
            },
            {
                id: "status",
                name: "Status",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "ongoing", name: "Ongoing" },
                    { id: "completed", name: "Completed" }
                ]
            },
            {
                id: "type",
                name: "Type",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "manga", name: "Manga" },
                    { id: "manhwa", name: "Manhwa" },
                    { id: "manhua", name: "Manhua" }
                ]
            },
            {
                id: "demographic",
                name: "Demographic",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "shounen,seinen", name: "Boy (Shounen + Seinen)" },
                    { id: "shoujo,josei", name: "Girl (Shoujo + Josei)" },
                    { id: "shounen", name: "Shounen" },
                    { id: "shoujo", name: "Shoujo" },
                    { id: "seinen", name: "Seinen" },
                    { id: "josei", name: "Josei" }
                ]
            },
            {
                id: "format",
                name: "Format",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "oneshot", name: "Oneshot" },
                    { id: "adaptation", name: "Adaptation" }
                ]
            },
            {
                id: "author",
                name: "Author",
                type: "text",
                placeholder: "e.g. Oda"
            },
            {
                id: "tag",
                name: "Tag",
                type: "text",
                placeholder: "e.g. regression"
            },
            {
                id: "min_ch",
                name: "Min Chapters",
                type: "text",
                placeholder: "e.g. 10"
            },
            {
                id: "max_ch",
                name: "Max Chapters",
                type: "text",
                placeholder: "e.g. 200"
            }
        ];

        if (genreOptions.length > 0) {
            filters.push({
                id: "genres",
                name: "Genres",
                type: "triState",
                options: genreOptions
            });
        }

        return filters;
    },

    search: async function(query, filters, page) {
        const pageNum = Math.max(1, Number(page) || 1);
        const pairs = [
            ["page", pageNum],
            ["limit", DEFAULT_PAGE_LIMIT]
        ];

        const trimmedQuery = String(query || "").trim();
        if (trimmedQuery) {
            pairs.push(["q", trimmedQuery.slice(0, QUERY_LENGTH_LIMIT)]);
        }

        const includedGenres = [];
        const excludedGenres = [];
        const filterList = Array.isArray(filters) ? filters : [];
        for (let i = 0; i < filterList.length; i++) {
            const f = filterList[i];
            if (!f || !f.id) continue;
            if (f.id === "genres" && f.type === "triState") {
                if (Array.isArray(f.included)) {
                    for (let j = 0; j < f.included.length; j++) includedGenres.push(f.included[j]);
                }
                if (Array.isArray(f.excluded)) {
                    for (let j = 0; j < f.excluded.length; j++) excludedGenres.push(f.excluded[j]);
                }
            } else if (f.id === "author" && f.value) {
                const slug = toFilterSlug(f.value);
                if (slug) pairs.push(["author", slug]);
            } else if (f.id === "tag" && f.value) {
                const slug = toFilterSlug(f.value);
                if (slug) pairs.push(["tag", slug]);
            } else if ((f.id === "sort" || f.id === "content_rating" || f.id === "status" || f.id === "type" || f.id === "demographic" || f.id === "format" || f.id === "min_ch" || f.id === "max_ch") && f.value) {
                pairs.push([f.id, String(f.value).trim()]);
            }
        }

        if (includedGenres.length > 0) pairs.push(["genres", includedGenres.join(",")]);
        if (excludedGenres.length > 0) pairs.push(["exclude", excludedGenres.join(",")]);

        const url = API_URL + "/titles/search?" + buildQuery(pairs);
        const payload = await fetchAPIJSON(url);
        return mapSearchPage(payload, pageNum);
    },

    fetchMangaDetails: async function(id) {
        const ref = normalizeTitleRef(id);
        if (!ref.slug) {
            throw new Error("Invalid MangaK series identifier: " + id);
        }
        const manga = await fetchInitialManga(ref.slug);
        const slug = (manga.slug && isSafeSegment(manga.slug)) ? String(manga.slug) : ref.slug;
        const title = String(manga.name || "").trim();

        const genres = [];
        const seenLower = Object.create(null);
        function addGenre(name) {
            const cleaned = String(name || "").trim();
            if (!cleaned) return;
            const lower = cleaned.toLowerCase();
            if (seenLower[lower]) return;
            seenLower[lower] = true;
            genres.push(cleaned);
        }

        if (manga.type && manga.type.name && String(manga.type.name).toLowerCase() !== "other") {
            const t = String(manga.type.name).trim();
            addGenre(t.charAt(0).toUpperCase() + t.slice(1));
        }
        const merged = []
            .concat(collectEntityNames(manga.demographics))
            .concat(collectEntityNames(manga.formats))
            .concat(collectEntityNames(manga.genres));
        for (let i = 0; i < merged.length; i++) addGenre(merged[i]);

        const altTitles = collectEntityNames(manga.altNames).filter(function(n) { return n !== title; });

        return {
            id: slug,
            title: title,
            alternativeTitles: altTitles,
            synopsis: manga.summary ? String(manga.summary).trim() : undefined,
            authors: collectEntityNames(manga.authors),
            artists: collectEntityNames(manga.artists),
            genres: genres,
            status: mapStatus(manga.status),
            coverURL: resolveURL(manga.cover),
            contentRating: mapContentRating(manga.contentRating),
            webURL: BASE_URL + "/" + slug
        };
    },

    fetchChapters: async function(mangaId) {
        const ref = normalizeTitleRef(mangaId);
        if (!ref.slug) {
            throw new Error("Invalid MangaK series identifier: " + mangaId);
        }
        let apiId = ref.apiId;
        let slug = ref.slug;
        if (!apiId) {
            const manga = await fetchInitialManga(ref.slug);
            apiId = String(manga.id);
            if (manga.slug && isSafeSegment(manga.slug)) {
                slug = String(manga.slug);
            }
        }

        const url = API_URL + "/titles/" + encodeURIComponent(apiId) + "/chapters?cv=" + Date.now();
        const payload = await fetchAPIJSON(url);
        const list = (payload.data && Array.isArray(payload.data.chapters)) ? payload.data.chapters : [];

        const chapters = [];
        for (let i = 0; i < list.length; i++) {
            const ch = list[i];
            if (!ch || !ch.slug) continue;
            const chSlug = String(ch.slug).trim();
            if (!isSafeSegment(chSlug)) continue;
            const chName = String(ch.name || chSlug).trim();
            chapters.push({
                id: slug + "/" + chSlug,
                title: chName,
                chapterNumber: parseChapterNumber(chName, chSlug, ch.number),
                language: "en",
                uploadedAt: ch.updated_at || ch.created_at || undefined
            });
        }
        return chapters;
    },

    fetchPages: async function(chapterId) {
        const path = normalizeChapterPath(chapterId);
        if (!path) {
            throw new Error("Invalid MangaK chapter identifier: " + chapterId);
        }

        const html = await fetchHTML(BASE_URL + path);
        const nextData = extractNextData(html);
        const initialChapter = nextData && nextData.props && nextData.props.pageProps && nextData.props.pageProps.initialChapter;
        if (!initialChapter) {
            throw new Error("Could not extract MangaK chapter data for " + chapterId);
        }

        let rawImages = [];
        if (Array.isArray(initialChapter.images) && initialChapter.images.length > 0) {
            for (let i = 0; i < initialChapter.images.length; i++) {
                const entry = initialChapter.images[i];
                if (typeof entry === "string") {
                    rawImages.push(entry);
                } else if (entry && typeof entry === "object" && typeof entry.url === "string") {
                    rawImages.push(entry.url);
                }
            }
        } else if (Array.isArray(initialChapter.pages) && initialChapter.pages.length > 0) {
            for (let i = 0; i < initialChapter.pages.length; i++) {
                const p = initialChapter.pages[i];
                if (p && typeof p.url === "string") rawImages.push(p.url);
            }
        }

        if (rawImages.length === 0) {
            throw new Error("No pages found for MangaK chapter " + chapterId);
        }

        const pages = [];
        for (let i = 0; i < rawImages.length; i++) {
            const imgURL = resolveURL(rawImages[i]);
            if (!imgURL) continue;
            pages.push({
                index: pages.length,
                imageURL: imgURL,
                headers: {
                    "Referer": BASE_URL + "/"
                }
            });
        }
        return pages;
    },

    resolveURL: function(url) {
        const cleaned = String(url || "").trim().split("#")[0].split("?")[0];
        if (!cleaned) return null;
        const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(cleaned);
        let path;
        if (hostMatch) {
            if (!/^(?:www\.)?(?:mangak\.io|mangabuddy\.com)$/i.test(hostMatch[1].toLowerCase())) {
                return null;
            }
            path = cleaned.replace(/^https?:\/\/[^/]+/i, "") || "/";
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) {
            return null;
        } else {
            path = cleaned;
        }
        const segments = path.split("/").filter(Boolean);
        if (segments.length === 0) return null;

        if (segments[0].toLowerCase() === "titles" && segments.length >= 2) {
            const combined = segments[1];
            let seriesSlug = "";
            const dash = combined.indexOf("-");
            if (dash > 0 && dash < combined.length - 1) {
                const maybeApiId = combined.slice(0, dash);
                const maybeSlug = combined.slice(dash + 1);
                if (API_ID_REGEX.test(maybeApiId) && isSafeSegment(maybeSlug)) {
                    seriesSlug = maybeSlug;
                }
            }
            if (!seriesSlug && isSafeSegment(combined)) {
                seriesSlug = combined;
            }
            if (!seriesSlug) return null;
            if (segments.length >= 3) {
                if (!isSafeSegment(segments[2])) return null;
                return {
                    seriesId: seriesSlug,
                    chapterId: seriesSlug + "/" + segments[2]
                };
            }
            return { seriesId: seriesSlug };
        }

        const first = segments[0];
        if (RESERVED_ROOT_SEGMENTS[first.toLowerCase()] || !isSafeSegment(first)) {
            return null;
        }
        if (segments.length >= 2) {
            if (!isSafeSegment(segments[1])) return null;
            return {
                seriesId: first,
                chapterId: first + "/" + segments[1]
            };
        }
        return { seriesId: first };
    }
};

if (typeof module !== "undefined" && module.exports) {
    module.exports = source;
}
