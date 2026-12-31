// Asura Scans extension for Duoyomi (JavaScriptCore + SwiftSoup runtime)
// Ported from Keiyoushi's AsuraScans extension (https://asurascans.com).

const BASE_URL = "https://asurascans.com";
const API_URL = "https://api.asurascans.com/api";
const USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const PER_PAGE_LIMIT = 20;
const RANDOM_SUFFIX_REGEX = /-(?=[0-9a-f]*\d)[0-9a-f]{8}$/i;
const OLD_MANGA_SLUG_REGEX = /^(\d+)-(.+)$/;

const FALLBACK_GENRES = [
    { id: "action", name: "Action" },
    { id: "adventure", name: "Adventure" },
    { id: "comedy", name: "Comedy" },
    { id: "drama", name: "Drama" },
    { id: "fantasy", name: "Fantasy" },
    { id: "martial-arts", name: "Martial Arts" },
    { id: "mystery", name: "Mystery" },
    { id: "psychological", name: "Psychological" },
    { id: "regression", name: "Regression" },
    { id: "reincarnation", name: "Reincarnation" },
    { id: "romance", name: "Romance" },
    { id: "sci-fi", name: "Sci-Fi" },
    { id: "slice-of-life", name: "Slice of Life" },
    { id: "supernatural", name: "Supernatural" },
    { id: "system", name: "System" }
];

const slugToPublicSlug = Object.create(null);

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

function stripRandomSuffix(slug) {
    return String(slug || "").replace(RANDOM_SUFFIX_REGEX, "");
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

function extractSeriesSlug(raw) {
    if (!raw) return "";
    let value = String(raw).trim();
    if (!value) return "";

    value = value.split(/[?#]/)[0];
    if (/^https?:\/\//i.test(value)) {
        const afterScheme = value.replace(/^https?:\/\/[^/]+/i, "");
        value = afterScheme;
    }

    const lower = value.toLowerCase();
    let slug = "";
    if (lower.indexOf("/comics/") !== -1) {
        slug = value.slice(lower.indexOf("/comics/") + 8).split("/")[0];
    } else if (lower.indexOf("/series/") !== -1) {
        slug = value.slice(lower.indexOf("/series/") + 8).split("/")[0];
    } else if (lower.indexOf("/manga/") !== -1) {
        const rawManga = value.slice(lower.indexOf("/manga/") + 7).split("/")[0];
        const m = OLD_MANGA_SLUG_REGEX.exec(rawManga);
        slug = m ? m[2] : rawManga;
    } else {
        const rawSlug = value.replace(/^\/+/, "").split("/")[0];
        const m = OLD_MANGA_SLUG_REGEX.exec(rawSlug);
        slug = m ? m[2] : rawSlug;
    }

    slug = safeDecodeComponent(slug).trim();
    return isSafeSegment(slug) ? slug : "";
}

function extractPublicSlugFromPath(raw) {
    if (!raw) return "";
    const cleaned = String(raw).trim().split(/[?#]/)[0];
    const marker = "/comics/";
    const idx = cleaned.toLowerCase().indexOf(marker);
    if (idx === -1) return "";
    const seg = safeDecodeComponent(cleaned.slice(idx + marker.length).split("/")[0]).trim();
    return isSafeSegment(seg) ? seg : "";
}

function parseChapterId(raw) {
    const value = String(raw || "").trim().split(/[?#]/)[0];
    if (!value) return null;

    let normalized = value;
    if (/^https?:\/\//i.test(normalized)) {
        normalized = normalized.replace(/^https?:\/\/[^/]+/i, "");
    }
    normalized = normalized.replace(/^\/+/, "");
    normalized = normalized.replace(/^(series|comics|manga)\//i, "");

    const chMarker = "/chapter/";
    const idx = normalized.toLowerCase().indexOf(chMarker);
    if (idx === -1) return null;

    const rawSeries = normalized.slice(0, idx).split("/")[0].trim();
    const rawNum = normalized.slice(idx + chMarker.length).split("/")[0].trim();
    if (!isSafeSegment(rawSeries) || !isSafeSegment(rawNum)) return null;

    return {
        seriesSlug: rawSeries,
        chapterNumber: rawNum
    };
}

function mapStatus(raw) {
    switch (String(raw || "").trim().toLowerCase()) {
        case "ongoing":
            return "ongoing";
        case "completed":
            return "completed";
        case "hiatus":
        case "on_hiatus":
            return "hiatus";
        case "dropped":
        case "axed":
        case "cancelled":
            return "cancelled";
        default:
            return "unknown";
    }
}

function unwrapAstro(value) {
    if (Array.isArray(value)) {
        if (value.length === 0) return [];
        if (value.length === 1 && value[0] === 0) return null;
        if (value.length === 2) {
            const tag = value[0];
            if (tag === 0) {
                return unwrapAstro(value[1]);
            }
            if (tag === 1 && Array.isArray(value[1])) {
                const mapped = [];
                for (let i = 0; i < value[1].length; i++) {
                    mapped.push(unwrapAstro(value[1][i]));
                }
                return mapped;
            }
        }
        const out = [];
        for (let i = 0; i < value.length; i++) {
            out.push(unwrapAstro(value[i]));
        }
        return out;
    }
    if (value && typeof value === "object") {
        const mapped = {};
        const keys = Object.keys(value);
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            mapped[k] = unwrapAstro(value[k]);
        }
        return mapped;
    }
    return value;
}

function extractAstroProp(html, requiredKeys) {
    const nodes = host.select(html, "[props]");
    for (let i = 0; i < nodes.length; i++) {
        const propsStr = nodes[i].attrs && nodes[i].attrs.props;
        if (!propsStr || typeof propsStr !== "string") continue;

        let allPresent = true;
        for (let k = 0; k < requiredKeys.length; k++) {
            if (propsStr.indexOf('"' + requiredKeys[k] + '"') === -1) {
                allPresent = false;
                break;
            }
        }
        if (!allPresent) continue;

        const parsed = host.parseJSON(propsStr);
        if (parsed === null || parsed === undefined) continue;
        const unwrapped = unwrapAstro(parsed);
        if (!unwrapped || typeof unwrapped !== "object") continue;

        let valid = true;
        for (let k = 0; k < requiredKeys.length; k++) {
            if (!(requiredKeys[k] in unwrapped)) {
                valid = false;
                break;
            }
        }
        if (valid) return unwrapped;
    }
    return null;
}

function stripHTML(raw) {
    if (!raw) return undefined;
    const str = String(raw).trim();
    if (!str) return undefined;
    if (str.indexOf("<") === -1) return str;
    const nodes = host.select("<div>" + str + "</div>", "div");
    if (nodes.length > 0 && nodes[0].text) {
        const text = String(nodes[0].text).trim();
        if (text) return text;
    }
    const stripped = str.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return stripped || undefined;
}

function splitList(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        const out = [];
        for (let i = 0; i < raw.length; i++) {
            const val = String(raw[i] || "").trim();
            if (val) out.push(val);
        }
        return out;
    }
    const str = String(raw).trim();
    if (!str) return [];
    return str.split(/\s*,\s*/).map(function(s) { return s.trim(); }).filter(Boolean);
}

function splitAltTitles(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return splitList(raw);
    const str = String(raw).trim();
    if (!str) return [];
    const sep = str.indexOf("\u2022") !== -1 ? "\u2022" : ",";
    return str.split(sep).map(function(s) { return s.trim(); }).filter(Boolean);
}

async function fetchJSON(url) {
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
        throw new Error("Asura Scans API HTTP " + response.status + " for " + url);
    }
    const parsed = host.parseJSON(response.body);
    if (!parsed || typeof parsed !== "object") {
        throw new Error("Invalid JSON from Asura Scans API: " + url);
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
    return {
        status: response.status,
        url: response.url || url,
        body: typeof response.body === "string" ? response.body : ""
    };
}

function cachePublicSlug(seriesSlug, publicUrlOrSlug) {
    const baseKey = stripRandomSuffix(seriesSlug);
    if (!baseKey) return;
    let pub = extractPublicSlugFromPath(publicUrlOrSlug);
    if (!pub && isSafeSegment(publicUrlOrSlug)) {
        pub = String(publicUrlOrSlug).trim();
    }
    if (pub) {
        slugToPublicSlug[seriesSlug] = pub;
        slugToPublicSlug[baseKey] = pub;
    }
}

async function fetchSeriesHTML(rawId) {
    const slug = extractSeriesSlug(rawId);
    if (!slug) {
        throw new Error("Invalid Asura Scans series identifier: " + rawId);
    }
    const baseSlug = stripRandomSuffix(slug);
    const cached = slugToPublicSlug[slug] || slugToPublicSlug[baseSlug];
    const primarySlug = cached || slug;

    let res = await fetchHTML(BASE_URL + "/comics/" + encodeURIComponent(primarySlug));
    if (res.status < 200 || res.status >= 300) {
        const retrySlug = baseSlug || slug;
        if (retrySlug !== primarySlug) {
            res = await fetchHTML(BASE_URL + "/comics/" + encodeURIComponent(retrySlug));
        } else if (!RANDOM_SUFFIX_REGEX.test(primarySlug)) {
            throw new Error("Asura Scans HTTP " + res.status + " for " + primarySlug);
        } else {
            res = await fetchHTML(BASE_URL + "/comics/" + encodeURIComponent(baseSlug));
        }
    }

    if (res.status < 200 || res.status >= 300) {
        throw new Error("Asura Scans HTTP " + res.status + " for series " + slug);
    }

    const fromFinalURL = extractPublicSlugFromPath(res.url);
    if (fromFinalURL) {
        cachePublicSlug(baseSlug, fromFinalURL);
    }
    return {
        body: res.body,
        url: res.url,
        baseSlug: baseSlug,
        publicSlug: fromFinalURL || primarySlug
    };
}

function formatChapterNumber(num) {
    const n = Number(num);
    if (!isFinite(n)) return String(num);
    return String(n).replace(/\.0+$/, "");
}

function mapSeriesList(payload, page) {
    const list = Array.isArray(payload.data) ? payload.data : [];
    const items = [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || !item.title || !item.slug) continue;
        const cleanSlug = stripRandomSuffix(String(item.slug).trim()) || String(item.slug).trim();
        if (!isSafeSegment(cleanSlug)) continue;
        if (item.public_url) {
            cachePublicSlug(cleanSlug, item.public_url);
        }
        items.push({
            id: cleanSlug,
            title: String(item.title).trim(),
            coverURL: resolveURL(item.cover || item.coverUrl || item.cover_url),
            status: mapStatus(item.status)
        });
    }
    const meta = payload.meta || {};
    return {
        items: items,
        hasNextPage: Boolean(meta.has_more),
        page: page
    };
}

async function querySeries(query, filters, page, defaultSort) {
    const currentPage = Math.max(1, Number(page) || 1);
    const pairs = [
        ["offset", (currentPage - 1) * PER_PAGE_LIMIT],
        ["limit", PER_PAGE_LIMIT]
    ];

    const trimmedQuery = String(query || "").trim();
    if (trimmedQuery) {
        pairs.push(["search", trimmedQuery]);
    }

    let hasSort = false;
    let hasOrder = false;
    const filterList = Array.isArray(filters) ? filters : [];
    for (let i = 0; i < filterList.length; i++) {
        const f = filterList[i];
        if (!f || !f.id) continue;
        if (f.id === "sort" && f.value) {
            pairs.push(["sort", f.value]);
            hasSort = true;
        } else if (f.id === "order" && f.value) {
            pairs.push(["order", f.value]);
            hasOrder = true;
        } else if (f.id === "status" && f.value) {
            pairs.push(["status", f.value]);
        } else if (f.id === "type" && f.value) {
            pairs.push(["type", f.value]);
        } else if (f.id === "genres" && Array.isArray(f.value) && f.value.length > 0) {
            pairs.push(["genres", f.value.join(",")]);
        } else if (f.id === "min_chapters" && f.value !== undefined && String(f.value).trim() !== "") {
            pairs.push(["min_chapters", String(f.value).trim()]);
        }
    }

    if (!hasSort && defaultSort) {
        pairs.push(["sort", defaultSort]);
    }
    if (!hasOrder && (hasSort || defaultSort)) {
        pairs.push(["order", "desc"]);
    }

    const url = API_URL + "/series?" + buildQuery(pairs);
    const payload = await fetchJSON(url);
    return mapSeriesList(payload, currentPage);
}

var source = {
    baseURL: BASE_URL,
    imageHeaders: {
        "Referer": BASE_URL + "/"
    },

    fetchPopular: async function(page) {
        return querySeries("", [], page, "popular");
    },

    fetchLatest: async function(page) {
        return querySeries("", [], page, "latest");
    },

    fetchFilters: async function() {
        let genreOptions = FALLBACK_GENRES;
        try {
            const res = await fetchHTML(BASE_URL + "/browse");
            if (res.status >= 200 && res.status < 300) {
                const prop = extractAstroProp(res.body, ["availableGenres"]);
                if (prop && Array.isArray(prop.availableGenres) && prop.availableGenres.length > 0) {
                    const parsed = [];
                    for (let i = 0; i < prop.availableGenres.length; i++) {
                        const g = prop.availableGenres[i];
                        if (g && g.slug && g.name) {
                            parsed.push({ id: String(g.slug), name: String(g.name) });
                        }
                    }
                    if (parsed.length > 0) genreOptions = parsed;
                }
            }
        } catch (err) {
            host.log("Failed to fetch Asura genres, using fallback: " + err);
        }

        return [
            {
                id: "sort",
                name: "Sort By",
                type: "select",
                defaultValue: "popular",
                options: [
                    { id: "latest", name: "Latest Update" },
                    { id: "popular", name: "Popular" },
                    { id: "rating", name: "Rating" },
                    { id: "title", name: "A-Z" },
                    { id: "update", name: "Newest" }
                ]
            },
            {
                id: "order",
                name: "Order",
                type: "select",
                defaultValue: "desc",
                options: [
                    { id: "desc", name: "Descending" },
                    { id: "asc", name: "Ascending" }
                ]
            },
            {
                id: "status",
                name: "Status",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "All" },
                    { id: "ongoing", name: "Ongoing" },
                    { id: "completed", name: "Completed" },
                    { id: "hiatus", name: "Hiatus" },
                    { id: "dropped", name: "Dropped" },
                    { id: "axed", name: "Axed" }
                ]
            },
            {
                id: "type",
                name: "Type",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "All" },
                    { id: "manhwa", name: "Manhwa" },
                    { id: "manhua", name: "Manhua" },
                    { id: "manga", name: "Manga" }
                ]
            },
            {
                id: "genres",
                name: "Genres",
                type: "multiSelect",
                options: genreOptions
            },
            {
                id: "min_chapters",
                name: "Min Chapters",
                type: "text",
                placeholder: "e.g. 20"
            }
        ];
    },

    search: async function(query, filters, page) {
        return querySeries(query, filters, page, "");
    },

    fetchMangaDetails: async function(id) {
        const fetched = await fetchSeriesHTML(id);
        const details = extractAstroProp(fetched.body, ["title", "description"]);
        if (!details || !details.title) {
            throw new Error("Could not extract Asura Scans manga details for " + id);
        }

        const urlProp = extractAstroProp(fetched.body, ["publicUrl"]);
        const seriesSlug = (urlProp && urlProp.seriesSlug) ? stripRandomSuffix(urlProp.seriesSlug) : fetched.baseSlug;
        const publicUrl = (urlProp && urlProp.publicUrl) ? String(urlProp.publicUrl) : ("/comics/" + fetched.publicSlug);
        cachePublicSlug(seriesSlug, publicUrl);

        const genres = [];
        if (details.type) {
            const typeStr = String(details.type).trim();
            if (typeStr) {
                genres.push(typeStr.charAt(0).toUpperCase() + typeStr.slice(1));
            }
        }
        if (Array.isArray(details.genres)) {
            for (let i = 0; i < details.genres.length; i++) {
                const g = details.genres[i];
                const gName = (g && typeof g === "object") ? g.name : g;
                if (gName && String(gName).trim()) {
                    genres.push(String(gName).trim());
                }
            }
        }

        return {
            id: seriesSlug,
            title: String(details.title).trim(),
            alternativeTitles: splitAltTitles(details.alternativeTitles),
            synopsis: stripHTML(details.description),
            authors: splitList(details.author),
            artists: splitList(details.artist),
            genres: genres,
            status: mapStatus(details.status),
            coverURL: resolveURL(details.coverUrl || details.cover_url),
            webURL: resolveURL(publicUrl)
        };
    },

    fetchChapters: async function(mangaId) {
        const fetched = await fetchSeriesHTML(mangaId);
        const urlProp = extractAstroProp(fetched.body, ["publicUrl"]);
        const seriesSlug = (urlProp && urlProp.seriesSlug) ? stripRandomSuffix(urlProp.seriesSlug) : fetched.baseSlug;
        const publicSlug = (urlProp && urlProp.publicUrl)
            ? (extractPublicSlugFromPath(urlProp.publicUrl) || fetched.publicSlug)
            : fetched.publicSlug;
        cachePublicSlug(seriesSlug, publicSlug);

        const chapterProp = extractAstroProp(fetched.body, ["chapters"]);
        const rawChapters = (chapterProp && Array.isArray(chapterProp.chapters)) ? chapterProp.chapters : [];
        const nowMs = Date.now();
        const chapters = [];

        for (let i = 0; i < rawChapters.length; i++) {
            const ch = rawChapters[i];
            if (!ch || ch.number === undefined || ch.number === null) continue;

            const num = Number(ch.number);
            if (!isFinite(num)) continue;
            const numStr = formatChapterNumber(num);
            if (!isSafeSegment(numStr)) continue;
            const rawChSeriesSlug = ch.series_slug ? String(ch.series_slug).trim() : seriesSlug;
            const chSeriesSlug = isSafeSegment(rawChSeriesSlug) ? rawChSeriesSlug : seriesSlug;
            if (!isSafeSegment(chSeriesSlug)) continue;
            const titleText = ch.title ? String(ch.title).trim() : "";
            const fullTitle = titleText ? ("Chapter " + numStr + " - " + titleText) : ("Chapter " + numStr);

            let isLocked = Boolean(ch.is_premium || ch.is_locked);
            if (!isLocked && ch.early_access_until) {
                const untilMs = Date.parse(String(ch.early_access_until));
                if (!isNaN(untilMs) && untilMs > nowMs) {
                    isLocked = true;
                }
            }

            const entry = {
                id: chSeriesSlug + "/chapter/" + numStr,
                title: fullTitle,
                chapterNumber: num,
                scanlator: "Asura Scans",
                language: "en",
                pageCount: typeof ch.page_count === "number" ? ch.page_count : undefined,
                uploadedAt: ch.created_at || ch.published_at || undefined
            };

            if (isLocked) {
                entry.availability = "locked";
                entry.externalURL = BASE_URL + "/comics/" + encodeURIComponent(publicSlug) + "/chapter/" + encodeURIComponent(numStr);
            }

            chapters.push(entry);
        }

        return chapters;
    },

    fetchPages: async function(chapterId) {
        const parsed = parseChapterId(chapterId);
        if (!parsed) {
            throw new Error("Invalid Asura Scans chapter identifier: " + chapterId);
        }

        const baseSlug = stripRandomSuffix(parsed.seriesSlug);
        let publicSlug = slugToPublicSlug[parsed.seriesSlug] || slugToPublicSlug[baseSlug];
        if (!publicSlug) {
            const seriesInfo = await fetchSeriesHTML(parsed.seriesSlug);
            publicSlug = seriesInfo.publicSlug;
        }

        const chapterURL = BASE_URL + "/comics/" + encodeURIComponent(publicSlug) + "/chapter/" + encodeURIComponent(parsed.chapterNumber);
        const res = await fetchHTML(chapterURL);
        if (res.status < 200 || res.status >= 300) {
            throw new Error("Asura Scans HTTP " + res.status + " for chapter " + chapterId);
        }

        const pageProp = extractAstroProp(res.body, ["pages"]);
        const rawPages = (pageProp && Array.isArray(pageProp.pages)) ? pageProp.pages : [];
        if (rawPages.length === 0) {
            throw new Error("No readable pages found (chapter may require login or premium access).");
        }

        const pages = [];
        for (let i = 0; i < rawPages.length; i++) {
            const p = rawPages[i];
            if (!p || !p.url) continue;
            const imageURL = resolveURL(p.url);
            if (!imageURL) continue;

            const descriptor = {
                index: i,
                imageURL: imageURL,
                headers: {
                    "Referer": BASE_URL + "/"
                }
            };

            if (Array.isArray(p.tiles) && p.tiles.length > 0) {
                descriptor.tileUnscramble = {
                    cols: Number(p.tile_cols) || 4,
                    rows: Number(p.tile_rows) || 5,
                    tiles: p.tiles
                };
            }

            pages.push(descriptor);
        }

        return pages;
    },

    resolveURL: function(url) {
        const cleaned = String(url || "").trim().split(/[?#]/)[0];
        if (!cleaned) return null;
        const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(cleaned);
        let path;
        if (hostMatch) {
            if (!/^(?:www\.)?(?:asurascans\.com|asuracomic\.net)$/i.test(hostMatch[1].toLowerCase())) {
                return null;
            }
            path = cleaned.replace(/^https?:\/\/[^/]+/i, "") || "/";
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) {
            return null;
        } else {
            path = cleaned.charAt(0) === "/" ? cleaned : "/" + cleaned;
        }

        const match = /^\/(series|comics|manga)\/([^/]+)(?:\/chapter\/([^/]+))?(?:\/|$)/i.exec(path);
        if (!match) return null;

        const section = match[1].toLowerCase();
        const rawSeries = safeDecodeComponent(match[2]).trim();
        if (!isSafeSegment(rawSeries)) return null;

        let slug = rawSeries;
        if (section === "manga") {
            const oldMatch = OLD_MANGA_SLUG_REGEX.exec(rawSeries);
            if (oldMatch) slug = oldMatch[2];
        }
        const baseSlug = stripRandomSuffix(slug) || slug;
        if (!isSafeSegment(baseSlug)) return null;

        if (match[3] !== undefined) {
            const rawChapter = safeDecodeComponent(match[3]).trim();
            if (!isSafeSegment(rawChapter)) return null;
            const chapterNum = /^\d+(?:\.\d+)?$/.test(rawChapter)
                ? formatChapterNumber(Number(rawChapter))
                : rawChapter;
            return {
                seriesId: baseSlug,
                chapterId: baseSlug + "/chapter/" + chapterNum
            };
        }

        return { seriesId: baseSlug };
    }
};

if (typeof module !== "undefined" && module.exports) {
    module.exports = source;
}
