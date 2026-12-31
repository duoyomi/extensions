// Webtoons.com extension for Duoyomi (JavaScriptCore + SwiftSoup runtime)
// Ported from Keiyoushi's Webtoons extension (https://www.webtoons.com).

const BASE_URL = "https://www.webtoons.com";
const MOBILE_URL = "https://m.webtoons.com";
const LANG_CODE = "en";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const COOKIE_HEADER = "ageGatePass=true; locale=en; needGDPR=false";
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const RANKINGS = ["trending", "popular", "originals", "canvas"];

const EPISODE_NO_REGEX = /(?:^|[^\w])(?:(s(?:eason)?|saison|part|vol(?:ume)?)\s*\.?\s*(\d+).*?)?(.*?\b(mini|bonus|special)\b.*?)?\b(e(?:p(?:isode)?)?|ch(?:apter)?)\s*\.?\s*(\d+(?:\.\d+)?)\b/i;
const DOCUMENT_URL_REGEX = /documentURL\s*:\s*[^'"\n]*['"]([^'"]+)['"]/;
const MOTION_TOON_PATH_REGEX = /jpg\s*:\s*[^'"\n]*['"]([^'"]+)\{/;
const ALLOWED_WEBTOON_HOST_REGEX = /^(?:www\.|m\.)?webtoons\.com$/i;
const ALLOWED_MOTION_CDN_HOST_REGEX = /(?:^|\.)(?:pstatic\.net|webtoons\.com)$/i;
const VALID_DAYS = {
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: true,
    sunday: true,
    complete: true
};

const FALLBACK_GENRES = [
    { name: "Action", originals: "genres/action", canvas: "canvas/list?genreTab=ACTION" },
    { name: "Comedy", originals: "genres/comedy", canvas: "canvas/list?genreTab=COMEDY" },
    { name: "Drama", originals: "genres/drama", canvas: "canvas/list?genreTab=DRAMA" },
    { name: "Fantasy", originals: "genres/fantasy", canvas: "canvas/list?genreTab=FANTASY" },
    { name: "Heartwarming", originals: "genres/heartwarming", canvas: "canvas/list?genreTab=HEARTWARMING" },
    { name: "Historical", originals: "genres/historical", canvas: "canvas/list?genreTab=HISTORICAL" },
    { name: "Horror", originals: "genres/horror", canvas: "canvas/list?genreTab=HORROR" },
    { name: "Mystery", originals: "genres/mystery", canvas: "canvas/list?genreTab=MYSTERY" },
    { name: "Romance", originals: "genres/romance", canvas: "canvas/list?genreTab=ROMANCE" },
    { name: "Sci-fi", originals: "genres/sf", canvas: "canvas/list?genreTab=SF" },
    { name: "Slice of life", originals: "genres/slice_of_life", canvas: "canvas/list?genreTab=SLICE_OF_LIFE" },
    { name: "Sports", originals: "genres/sports", canvas: "canvas/list?genreTab=SPORTS" },
    { name: "Superhero", originals: "genres/super_hero", canvas: "canvas/list?genreTab=SUPER_HERO" },
    { name: "Supernatural", originals: "genres/supernatural", canvas: "canvas/list?genreTab=SUPERNATURAL" },
    { name: "Thriller", originals: "genres/thriller", canvas: "canvas/list?genreTab=THRILLER" }
];

let cachedGenreMap = null;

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

function resolveURL(raw, base) {
    if (!raw) return undefined;
    const trimmed = String(raw).trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.indexOf("//") === 0) return "https:" + trimmed;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
    const origin = base || BASE_URL;
    if (trimmed.charAt(0) === "/") return origin + trimmed;
    return origin + "/" + trimmed;
}

function toRelativePath(rawURL) {
    const absolute = resolveURL(rawURL, BASE_URL);
    if (!absolute) return "";
    return absolute.replace(/^https?:\/\/[^/]+/i, "") || "/";
}

function safeDecodeURIComponent(raw) {
    try {
        return decodeURIComponent(String(raw || ""));
    } catch (_) {
        return String(raw || "");
    }
}

function extractHost(url) {
    const match = /^https:\/\/([^/:?#]+)/i.exec(String(url || ""));
    return match ? match[1].toLowerCase() : "";
}

function assertAllowedHTTPSURL(url, hostRegex, label) {
    const hostName = extractHost(url);
    if (!hostName || !hostRegex.test(hostName)) {
        throw new Error("Disallowed Webtoons " + label + " URL: " + url);
    }
    return url;
}

function extractQueryParam(rawURL, key) {
    const qIdx = String(rawURL || "").indexOf("?");
    if (qIdx === -1) return null;
    const query = String(rawURL).slice(qIdx + 1).split("#")[0];
    const parts = query.split("&");
    for (let i = 0; i < parts.length; i++) {
        const eq = parts[i].indexOf("=");
        if (eq === -1) continue;
        const k = safeDecodeURIComponent(parts[i].slice(0, eq).replace(/\+/g, " "));
        if (k === key) {
            return safeDecodeURIComponent(parts[i].slice(eq + 1).replace(/\+/g, " "));
        }
    }
    return null;
}

function setQueryParam(url, key, value) {
    const hashIdx = url.indexOf("#");
    const hash = hashIdx !== -1 ? url.slice(hashIdx) : "";
    const withoutHash = hashIdx !== -1 ? url.slice(0, hashIdx) : url;
    const qIdx = withoutHash.indexOf("?");
    const base = qIdx !== -1 ? withoutHash.slice(0, qIdx) : withoutHash;
    const rawQuery = qIdx !== -1 ? withoutHash.slice(qIdx + 1) : "";

    const pairs = [];
    let replaced = false;
    if (rawQuery) {
        const parts = rawQuery.split("&");
        for (let i = 0; i < parts.length; i++) {
            if (!parts[i]) continue;
            const eq = parts[i].indexOf("=");
            const k = eq === -1 ? parts[i] : parts[i].slice(0, eq);
            const v = eq === -1 ? "" : parts[i].slice(eq + 1);
            if (safeDecodeURIComponent(k.replace(/\+/g, " ")) === key) {
                if (value !== null && value !== undefined) {
                    pairs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
                }
                replaced = true;
            } else {
                pairs.push(k + "=" + v);
            }
        }
    }
    if (!replaced && value !== null && value !== undefined) {
        pairs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
    }
    return base + (pairs.length > 0 ? "?" + pairs.join("&") : "") + hash;
}

function removeQueryParam(url, key) {
    return setQueryParam(url, key, null);
}

async function fetchHTML(url) {
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "User-Agent": USER_AGENT,
            "Referer": BASE_URL + "/",
            "Cookie": COOKIE_HEADER
        }
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error("Webtoons HTTP " + response.status + " for " + url);
    }
    return {
        body: typeof response.body === "string" ? response.body : "",
        url: response.url || url
    };
}

async function fetchMobileJSON(url) {
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "application/json, text/plain, */*",
            "User-Agent": USER_AGENT,
            "Referer": MOBILE_URL + "/",
            "Cookie": COOKIE_HEADER
        }
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error("Webtoons mobile API HTTP " + response.status + " for " + url);
    }
    const parsed = host.parseJSON(response.body);
    if (!parsed || typeof parsed !== "object") {
        throw new Error("Invalid JSON from Webtoons mobile API.");
    }
    return parsed;
}

function parseMangaCards(html, selector) {
    const nodes = host.select(html, selector);
    const items = [];
    const seen = Object.create(null);

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const href = node.attrs && node.attrs.href;
        if (!href) continue;
        const relId = toRelativePath(href);
        if (!relId || relId === "/" || seen[relId]) continue;

        const inner = node.html || "";
        const titleNodes = host.select(inner, ".title, .subj");
        const title = titleNodes.length > 0 ? String(titleNodes[0].text || "").trim() : String(node.text || "").trim();
        if (!title) continue;

        const imgNodes = host.select(inner, "img");
        const rawCover = imgNodes.length > 0 && imgNodes[0].attrs
            ? (imgNodes[0].attrs.src || imgNodes[0].attrs["data-url"])
            : undefined;

        seen[relId] = true;
        items.push({
            id: relId,
            title: title,
            coverURL: resolveURL(rawCover, BASE_URL),
            status: "unknown"
        });
    }

    return items;
}

function genreKeyForEntry(g) {
    if (g.key) return String(g.key).toLowerCase();
    if (g.originals) {
        const origSlug = String(g.originals).replace(/^genres\//i, "").split(/[?#]/)[0];
        if (origSlug) return origSlug.toLowerCase();
    }
    if (g.canvas) {
        const tab = extractQueryParam(g.canvas, "genreTab");
        if (tab) return tab.toLowerCase();
    }
    return String(g.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function buildGenreMap(list) {
    const map = Object.create(null);
    for (let i = 0; i < list.length; i++) {
        const g = list[i];
        const key = genreKeyForEntry(g);
        if (key) {
            map[key] = g;
        }
    }
    return map;
}

function getEffectiveGenreMap() {
    if (cachedGenreMap) return cachedGenreMap;
    cachedGenreMap = buildGenreMap(FALLBACK_GENRES);
    return cachedGenreMap;
}

function formatNumber(n) {
    const rounded = Math.round(n * 100) / 100;
    return String(rounded).replace(/\.0+$/, "");
}

function unescapeBasicEntities(text) {
    return String(text || "")
        .replace(/&#x([0-9a-f]+);/gi, function(_, hex) {
            const code = parseInt(hex, 16);
            return (isFinite(code) && code > 0 && code <= 0x10FFFF) ? String.fromCodePoint(code) : _;
        })
        .replace(/&#(\d+);/g, function(_, dec) {
            const code = parseInt(dec, 10);
            return (isFinite(code) && code > 0 && code <= 0x10FFFF) ? String.fromCodePoint(code) : _;
        })
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&");
}

function normalizeViewerURL(rawId) {
    const resolved = resolveURL(rawId, BASE_URL);
    if (!resolved) {
        throw new Error("Invalid Webtoons episode URL: " + rawId);
    }
    return assertAllowedHTTPSURL(resolved, ALLOWED_WEBTOON_HOST_REGEX, "episode");
}

function normalizeMangaURL(rawId) {
    const resolved = resolveURL(rawId, BASE_URL);
    if (!resolved) {
        throw new Error("Invalid Webtoons series URL: " + rawId);
    }
    return assertAllowedHTTPSURL(resolved, ALLOWED_WEBTOON_HOST_REGEX, "series");
}

async function browseByPath(path, sortOrder, page) {
    let url = BASE_URL + "/" + LANG_CODE + "/" + path;
    if (sortOrder) {
        url = setQueryParam(url, "sortOrder", sortOrder);
    }
    const pageNum = Math.max(1, Number(page) || 1);
    if (pageNum > 1) {
        url = setQueryParam(url, "page", pageNum);
    }
    const res = await fetchHTML(url);
    const items = parseMangaCards(res.body, ".webtoon_list li a, .challenge_lst li a");
    const hasNext = host.select(res.body, ".paginate a[aria-current=true] + a").length > 0;
    return {
        items: items,
        hasNextPage: hasNext,
        page: pageNum
    };
}

async function fetchMotionToonPages(html) {
    const docMatch = DOCUMENT_URL_REGEX.exec(html);
    const pathMatch = MOTION_TOON_PATH_REGEX.exec(html);
    if (!docMatch || !pathMatch) return [];

    const docURL = resolveURL(docMatch[1], BASE_URL);
    const motionPath = resolveURL(pathMatch[1], BASE_URL);
    if (!docURL || !motionPath) return [];
    assertAllowedHTTPSURL(docURL, ALLOWED_MOTION_CDN_HOST_REGEX, "motiontoon doc");
    assertAllowedHTTPSURL(motionPath, ALLOWED_MOTION_CDN_HOST_REGEX, "motiontoon asset");

    const res = await host.httpRequest({
        url: docURL,
        method: "GET",
        headers: {
            "Accept": "application/json, text/plain, */*",
            "User-Agent": USER_AGENT,
            "Referer": BASE_URL + "/"
        }
    });
    if (res.status < 200 || res.status >= 300) return [];
    const data = host.parseJSON(res.body);
    const images = data && data.assets && data.assets.images;
    if (!images || typeof images !== "object") return [];

    const pages = [];
    const keys = Object.keys(images);
    for (let i = 0; i < keys.length; i++) {
        if (keys[i].indexOf("layer") === -1) continue;
        const imgURL = resolveURL(motionPath + images[keys[i]], BASE_URL);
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
}

var source = {
    baseURL: BASE_URL,
    imageHeaders: {
        "Referer": BASE_URL + "/"
    },

    fetchPopular: async function(page) {
        const pageNum = Math.max(1, Number(page) || 1);
        if (pageNum > RANKINGS.length) {
            return { items: [], hasNextPage: false, page: pageNum };
        }
        const ranking = RANKINGS[pageNum - 1];
        const res = await fetchHTML(BASE_URL + "/" + LANG_CODE + "/ranking/" + ranking);
        const items = parseMangaCards(res.body, ".webtoon_list li a");
        return {
            items: items,
            hasNextPage: pageNum < RANKINGS.length,
            page: pageNum
        };
    },

    fetchLatest: async function(page) {
        const day = WEEKDAYS[new Date().getDay()];
        const res = await fetchHTML(BASE_URL + "/" + LANG_CODE + "/originals/" + day + "?sortOrder=UPDATE");
        const items = parseMangaCards(res.body, ".webtoon_list li a");
        return {
            items: items,
            hasNextPage: false,
            page: 1
        };
    },

    fetchFilters: async function() {
        const merged = Object.create(null);
        try {
            const origRes = await fetchHTML(BASE_URL + "/" + LANG_CODE + "/genres");
            const origLinks = host.select(origRes.body, "a[data-genre][href*=/genres/]");
            for (let i = 0; i < origLinks.length; i++) {
                const href = origLinks[i].attrs && origLinks[i].attrs.href;
                const name = String(origLinks[i].text || "").trim();
                if (!href || !name) continue;
                const pathPart = href.split(/[?#]/)[0].split("/").filter(Boolean).pop();
                if (!pathPart) continue;
                const key = pathPart.toLowerCase();
                if (!merged[key]) merged[key] = { name: name, originals: null, canvas: null };
                merged[key].name = name;
                merged[key].originals = "genres/" + pathPart;
            }

            const canvasRes = await fetchHTML(BASE_URL + "/" + LANG_CODE + "/canvas/list?genreTab=ALL");
            const canvasLinks = host.select(canvasRes.body, "a[href*=genreTab]");
            for (let i = 0; i < canvasLinks.length; i++) {
                const link = canvasLinks[i];
                const className = (link.attrs && link.attrs.class) || "";
                if (className.indexOf("pg_page") !== -1 || className.indexOf("pg_next") !== -1 || className.indexOf("pg_prev") !== -1) {
                    continue;
                }
                const href = link.attrs && link.attrs.href;
                const name = String(link.text || "").trim();
                const tab = extractQueryParam(href, "genreTab");
                if (!tab || tab === "ALL" || !name) continue;
                const key = tab.toLowerCase();
                if (!merged[key]) merged[key] = { name: name, originals: null, canvas: null };
                merged[key].canvas = "canvas/list?genreTab=" + encodeURIComponent(tab);
            }
        } catch (err) {
            host.log("Failed to fetch Webtoons genres, using fallback: " + err);
        }

        const genreList = Object.keys(merged).map(function(k) { return merged[k]; });
        const effectiveList = genreList.length > 0 ? genreList : FALLBACK_GENRES;
        effectiveList.sort(function(a, b) {
            return a.name.localeCompare(b.name);
        });
        cachedGenreMap = buildGenreMap(effectiveList);

        const genreOptions = [{ id: "", name: "Any" }];
        const keys = Object.keys(cachedGenreMap);
        keys.sort(function(a, b) {
            return cachedGenreMap[a].name.localeCompare(cachedGenreMap[b].name);
        });
        for (let i = 0; i < keys.length; i++) {
            const g = cachedGenreMap[keys[i]];
            let label = g.name;
            if (!g.originals) label += " (Canvas only)";
            else if (!g.canvas) label += " (Originals only)";
            genreOptions.push({ id: keys[i], name: label });
        }

        return [
            {
                id: "type",
                name: "Type",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "All" },
                    { id: "originals", name: "Originals" },
                    { id: "canvas", name: "Canvas" }
                ]
            },
            {
                id: "day",
                name: "Update Day (Originals)",
                type: "select",
                defaultValue: "",
                options: [
                    { id: "", name: "Any" },
                    { id: "monday", name: "Monday" },
                    { id: "tuesday", name: "Tuesday" },
                    { id: "wednesday", name: "Wednesday" },
                    { id: "thursday", name: "Thursday" },
                    { id: "friday", name: "Friday" },
                    { id: "saturday", name: "Saturday" },
                    { id: "sunday", name: "Sunday" },
                    { id: "complete", name: "Completed" }
                ]
            },
            {
                id: "genre",
                name: "Genre",
                type: "select",
                defaultValue: "",
                options: genreOptions
            },
            {
                id: "sort",
                name: "Sort",
                type: "select",
                defaultValue: "MANA",
                options: [
                    { id: "MANA", name: "Popularity" },
                    { id: "LIKEIT", name: "Likes" },
                    { id: "UPDATE", name: "Date updated" }
                ]
            }
        ];
    },

    search: async function(query, filters, page) {
        const pageNum = Math.max(1, Number(page) || 1);
        const trimmedQuery = String(query || "").trim();
        let type = "";
        let day = "";
        let genreKey = "";
        let sort = "MANA";

        const filterList = Array.isArray(filters) ? filters : [];
        for (let i = 0; i < filterList.length; i++) {
            const f = filterList[i];
            if (!f || !f.id) continue;
            if (f.id === "type" && f.value) type = String(f.value);
            else if (f.id === "day" && f.value) day = String(f.value);
            else if (f.id === "genre" && f.value) genreKey = String(f.value);
            else if (f.id === "sort" && f.value) sort = String(f.value);
        }

        if (!trimmedQuery) {
            const genreMap = getEffectiveGenreMap();
            const genre = genreKey ? genreMap[genreKey] : null;
            let path = "";
            if (day && VALID_DAYS[day.toLowerCase()]) {
                path = "originals/" + day.toLowerCase();
            } else if (genre) {
                path = (type === "canvas" ? genre.canvas : null) || genre.originals || genre.canvas;
            } else if (type === "canvas") {
                path = "canvas/list?genreTab=ALL";
            } else if (type === "originals") {
                path = "ranking/originals";
            } else {
                return source.fetchPopular(pageNum);
            }
            return browseByPath(path, sort, pageNum);
        }

        let searchURL = BASE_URL + "/" + LANG_CODE + "/search";
        if (type === "originals" || type === "canvas") {
            searchURL += "/" + type;
        }
        const pairs = [["keyword", trimmedQuery]];
        if (pageNum > 1 && (type === "originals" || type === "canvas")) {
            pairs.push(["page", pageNum]);
        }
        const res = await fetchHTML(searchURL + "?" + buildQuery(pairs));
        const items = parseMangaCards(res.body, ".webtoon_list li a");
        // Webtoons only paginates typed searches (/en/search/originals and /en/search/canvas).
        const hasNext = (type === "originals" || type === "canvas") &&
            host.select(res.body, "a.pagination[aria-current=true] + a").length > 0;
        return {
            items: items,
            hasNextPage: hasNext,
            page: pageNum
        };
    },

    fetchMangaDetails: async function(id) {
        const targetURL = normalizeMangaURL(id);
        const res = await fetchHTML(targetURL);
        const html = res.body;

        const titleNodes = host.select(html, "h1.subj, h3.subj");
        const title = titleNodes.length > 0 ? String(titleNodes[0].text || "").trim() : "";
        if (!title) {
            throw new Error("Could not extract Webtoons title for " + id);
        }

        const authors = [];
        let authorNodes = host.select(html, ".detail_header .info .author_area .author");
        if (authorNodes.length === 0) {
            authorNodes = host.select(html, ".detail_header .info .author_area");
        }
        for (let i = 0; i < authorNodes.length; i++) {
            const rawText = String(authorNodes[i].text || "").replace(/\bauthor info\b/gi, "").trim();
            if (rawText && authors.indexOf(rawText) === -1) {
                authors.push(rawText);
            }
            if (authors.length >= 2) break;
        }

        const genreNodes = host.select(html, ".detail_header .info .genre");
        const genres = [];
        for (let i = 0; i < genreNodes.length; i++) {
            const g = String(genreNodes[i].text || "").trim();
            if (g && genres.indexOf(g) === -1) genres.push(g);
        }

        const summaryNodes = host.select(html, "#_asideDetail p.summary");
        const synopsis = summaryNodes.length > 0 ? String(summaryNodes[0].text || "").trim() : undefined;

        const dayNodes = host.select(html, "#_asideDetail p.day_info");
        const dayInfo = dayNodes.length > 0 ? String(dayNodes[0].text || "").toUpperCase() : "";
        let status = "unknown";
        if (dayInfo.indexOf("UP") !== -1 || dayInfo.indexOf("EVERY") !== -1) {
            status = "ongoing";
        } else if (dayInfo.indexOf("END") !== -1 || dayInfo.indexOf("COMPLETED") !== -1) {
            status = "completed";
        }

        const ogNodes = host.select(html, 'head meta[property="og:image"]');
        const ogCover = ogNodes.length > 0 && ogNodes[0].attrs ? ogNodes[0].attrs.content : undefined;
        const relId = toRelativePath(res.url || targetURL);

        return {
            id: relId,
            title: title,
            synopsis: synopsis || undefined,
            authors: authors,
            artists: authors.slice(),
            genres: genres,
            status: status,
            coverURL: resolveURL(ogCover, BASE_URL),
            webURL: resolveURL(relId, BASE_URL)
        };
    },

    fetchChapters: async function(mangaId) {
        const targetURL = normalizeMangaURL(mangaId);
        const titleNo = extractQueryParam(targetURL, "title_no") || extractQueryParam(targetURL, "titleNo");
        if (!titleNo) {
            throw new Error("Missing title_no in Webtoons URL: " + mangaId);
        }

        const pathOnly = targetURL.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].toLowerCase();
        const isCanvas = pathOnly.indexOf("/canvas/") !== -1 || pathOnly.indexOf("/challenge/") !== -1;
        const apiType = isCanvas ? "canvas" : "webtoon";

        const queryPairs = [["pageSize", "99999"]];
        if (isCanvas) {
            queryPairs.push(["readingLanguageCode", LANG_CODE]);
        }
        const apiURL = MOBILE_URL + "/api/v1/" + apiType + "/" + encodeURIComponent(titleNo) + "/episodes?" + buildQuery(queryPairs);
        const payload = await fetchMobileJSON(apiURL);
        const list = (payload.result && Array.isArray(payload.result.episodeList)) ? payload.result.episodeList : [];

        let recognized = 0;
        let unrecognized = 0;
        const parsed = [];

        for (let i = 0; i < list.length; i++) {
            const ep = list[i];
            if (!ep || !ep.viewerLink) continue;
            const rawTitle = String(ep.episodeTitle || "");
            const match = EPISODE_NO_REGEX.exec(rawTitle);
            let chNum = -1;
            let seasonNum = 1;
            if (match && !match[3]) {
                chNum = parseFloat(match[6]);
                if (isNaN(chNum)) chNum = -1;
                if (match[2]) {
                    const s = parseInt(match[2], 10);
                    if (!isNaN(s) && s > 0) seasonNum = s;
                }
            }
            if (chNum === -1) unrecognized++;
            else recognized++;

            parsed.push({
                raw: ep,
                title: unescapeBasicEntities(rawTitle),
                chapterNumber: chNum,
                seasonNumber: seasonNum
            });
        }

        if (unrecognized > recognized) {
            for (let i = 0; i < parsed.length; i++) {
                parsed[i].chapterNumber = i + 1;
            }
        } else {
            let maxChapter = 0;
            let currentSeason = 1;
            let seasonOffset = 0;
            for (let i = 0; i < parsed.length; i++) {
                const item = parsed[i];
                if (item.chapterNumber !== -1) {
                    const original = item.chapterNumber;
                    if (item.seasonNumber > currentSeason) {
                        currentSeason = item.seasonNumber;
                        if (original <= maxChapter) {
                            seasonOffset = maxChapter;
                        }
                    }
                    item.chapterNumber = seasonOffset + original;
                    if (item.chapterNumber > maxChapter) {
                        maxChapter = item.chapterNumber;
                    }
                } else {
                    const prev = i > 0 ? parsed[i - 1].chapterNumber : -0.01;
                    item.chapterNumber = Math.round((prev + 0.01) * 100) / 100;
                }
            }
        }

        const chapters = [];
        for (let i = parsed.length - 1; i >= 0; i--) {
            const item = parsed[i];
            const ep = item.raw;
            chapters.push({
                id: toRelativePath(ep.viewerLink),
                title: item.title + " (ch. " + formatNumber(item.chapterNumber) + ")",
                chapterNumber: item.chapterNumber,
                language: LANG_CODE,
                uploadedAt: typeof ep.exposureDateMillis === "number" ? ep.exposureDateMillis : undefined
            });
        }

        return chapters;
    },

    fetchPages: async function(chapterId) {
        const viewerURL = normalizeViewerURL(chapterId);
        const res = await fetchHTML(viewerURL);
        const imgNodes = host.select(res.body, "div#_imageList > img");
        const dataSaver = host.isDataSaverEnabled();
        const pages = [];

        for (let i = 0; i < imgNodes.length; i++) {
            const rawURL = imgNodes[i].attrs && imgNodes[i].attrs["data-url"];
            if (!rawURL) continue;
            let pageURL = resolveURL(rawURL, BASE_URL);
            if (!pageURL) continue;

            if (!dataSaver && extractQueryParam(pageURL, "type") === "q90") {
                pageURL = removeQueryParam(pageURL, "type");
            }

            pages.push({
                index: pages.length,
                imageURL: pageURL,
                headers: {
                    "Referer": BASE_URL + "/"
                }
            });
        }

        if (pages.length === 0) {
            return fetchMotionToonPages(res.body);
        }

        return pages;
    },

    resolveURL: function(url) {
        const raw = String(url || "").trim();
        if (!raw) return null;
        const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(raw);
        const hostName = hostMatch ? hostMatch[1].toLowerCase() : "";
        if (!hostName || !ALLOWED_WEBTOON_HOST_REGEX.test(hostName)) {
            return null;
        }

        const titleNo = extractQueryParam(raw, "title_no") || extractQueryParam(raw, "titleNo");
        if (!titleNo || !/^\d+$/.test(titleNo)) {
            return null;
        }

        const pathOnly = raw.split("#")[0].split("?")[0].replace(/^https?:\/\/[^/]+/i, "");
        const segments = pathOnly.split("/").filter(Boolean);
        if (segments.length < 3) return null;
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (!seg || seg === "." || seg === "..") return null;
            if (/[/\\?#\s]/.test(seg) || /%(?:2e|2f|5c)/i.test(seg)) return null;
            const decoded = safeDecodeURIComponent(seg);
            if (!decoded || decoded === "." || decoded === ".." || /[/\\?#\s]/.test(decoded)) return null;
        }

        const last = segments[segments.length - 1].toLowerCase();
        if (last === "list") {
            return {
                seriesId: "/" + segments.join("/") + "?title_no=" + encodeURIComponent(titleNo)
            };
        }

        if (last === "viewer" && segments.length >= 4) {
            const seriesSegments = segments.slice(0, segments.length - 2);
            seriesSegments.push("list");
            const seriesId = "/" + seriesSegments.join("/") + "?title_no=" + encodeURIComponent(titleNo);
            const episodeNo = extractQueryParam(raw, "episode_no") || extractQueryParam(raw, "episodeNo");
            if (episodeNo && /^\d+$/.test(episodeNo)) {
                return {
                    seriesId: seriesId,
                    chapterId: "/" + segments.join("/") + "?title_no=" + encodeURIComponent(titleNo) + "&episode_no=" + encodeURIComponent(episodeNo)
                };
            }
            return { seriesId: seriesId };
        }

        return null;
    }
};

if (typeof module !== "undefined" && module.exports) {
    module.exports = source;
}
