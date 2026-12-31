// Weeb Central extension for Duoyomi (JavaScriptCore + SwiftSoup runtime)
// Ported from Keiyoushi's WeebCentral extension (https://weebcentral.com).

const BASE_URL = "https://weebcentral.com";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FETCH_LIMIT = 32;
const EXCLUDED_SEARCH_CHARS = /[!#:(),-]/g;
const SEASON_REGEX = /(?:^|[^'\u2019a-z0-9])(?:season|s)\s*\d+/i;

function buildQuery(pairs) {
    const parts = [];
    for (let i = 0; i < pairs.length; i++) {
        const key = pairs[i][0];
        const value = pairs[i][1];
        if (value === undefined || value === null) continue;
        parts.push(encodeURIComponent(String(key)) + "=" + encodeURIComponent(String(value)));
    }
    return parts.join("&");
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
        throw new Error("Weeb Central HTTP " + response.status + " for " + url);
    }

    return {
        body: typeof response.body === "string" ? response.body : "",
        url: response.url || url
    };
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

function extractPathId(raw, marker) {
    if (!raw) return "";
    let value = String(raw).trim();
    if (!value) return "";

    const lowerValue = value.toLowerCase();
    const lowerMarker = marker.toLowerCase();
    const markerIndex = lowerValue.indexOf(lowerMarker);
    if (markerIndex !== -1) {
        value = value.slice(markerIndex + marker.length);
    } else if (/[/:?#\s]/.test(value)) {
        return "";
    }

    const segment = value.split(/[/?#]/)[0];
    const cleaned = segment ? segment.trim() : "";
    if (!cleaned || cleaned === "." || cleaned === "..") return "";
    if (/[/\\?#\s]/.test(cleaned) || /%(?:2e|2f|5c)/i.test(cleaned)) return "";
    try {
        const decoded = decodeURIComponent(cleaned);
        if (!decoded || decoded === "." || decoded === ".." || /[/\\?#\s]/.test(decoded)) return "";
    } catch (_) {
        // Keep raw if malformed percent-encoding fails decoding
    }
    return cleaned;
}

function extractSeriesId(raw) {
    return extractPathId(raw, "/series/");
}

function extractChapterId(raw) {
    return extractPathId(raw, "/chapters/");
}

function normalizeCoverURL(raw) {
    if (!raw) return undefined;
    let normalized = String(raw).trim();
    if (!normalized) return undefined;
    if (normalized.indexOf("/cover/small/") !== -1) {
        normalized = normalized.replace("/cover/small/", "/cover/normal/");
    } else if (normalized.indexOf("/small/") !== -1) {
        normalized = normalized.replace("/small/", "/normal/");
    }
    return resolveURL(normalized);
}

function extractCoverURL(html) {
    const sources = host.select(html, "source");
    for (let i = 0; i < sources.length; i++) {
        const attrs = sources[i].attrs || {};
        const srcset = attrs.srcset ? String(attrs.srcset).trim() : "";
        if (!srcset) continue;
        const firstToken = srcset.split(/\s+/)[0].replace(/,+$/, "");
        if (!firstToken) continue;
        const resolved = normalizeCoverURL(firstToken);
        if (resolved) return resolved;
    }

    const images = host.select(html, "img");
    for (let i = 0; i < images.length; i++) {
        const attrs = images[i].attrs || {};
        const src = attrs.src ? String(attrs.src).trim() : "";
        if (!src) continue;
        const resolved = normalizeCoverURL(src);
        if (resolved) return resolved;
    }

    return undefined;
}

function mapStatus(raw) {
    switch (String(raw || "").trim().toLowerCase()) {
        case "ongoing":
            return "ongoing";
        case "complete":
        case "completed":
            return "completed";
        case "hiatus":
            return "hiatus";
        case "canceled":
        case "cancelled":
            return "cancelled";
        default:
            return "unknown";
    }
}

function parseVolumeNumber(title) {
    if (!title) return undefined;
    const match = String(title).match(/\b(?:vol\.?|volume)\s*(\d+(?:\.\d+)?)/i);
    if (!match) return undefined;
    const num = Number(match[1]);
    return Number.isFinite(num) ? num : undefined;
}

function parseChapterNumber(title) {
    if (!title) return undefined;
    const text = String(title);
    const direct = text.match(/(?:\b(?:chapter|ch\.?|episode|ep\.?|part|pt\.?)|#)\s*(\d+(?:\.\d+)?)/i);
    if (direct) {
        const directNum = Number(direct[1]);
        if (Number.isFinite(directNum)) return directNum;
    }
    const withoutVolume = text.replace(/\b(?:vol\.?|volume|v\.?)\s*\d+(?:\.\d+)?/gi, " ");
    const fallback = withoutVolume.match(/\b(\d+(?:\.\d+)?)\b/);
    if (fallback) {
        const fallbackNum = Number(fallback[1]);
        if (Number.isFinite(fallbackNum)) return fallbackNum;
    }
    return undefined;
}

function uniqueNonEmpty(values) {
    const out = [];
    for (let i = 0; i < values.length; i++) {
        const trimmed = String(values[i] || "").trim();
        if (trimmed && out.indexOf(trimmed) === -1) {
            out.push(trimmed);
        }
    }
    return out;
}

function firstNonEmptyText(elements) {
    for (let i = 0; i < elements.length; i++) {
        const text = String(elements[i].text || "").trim();
        if (text) return text;
    }
    return "";
}

function appendUnique(target, values) {
    if (!Array.isArray(values)) return;
    for (let i = 0; i < values.length; i++) {
        const trimmed = String(values[i] || "").trim();
        if (trimmed && target.indexOf(trimmed) === -1) {
            target.push(trimmed);
        }
    }
}

function stringFromFilterValue(filter) {
    if (typeof filter.value === "string") {
        return filter.value.trim();
    }
    return "";
}

function buildSearchParams(query, filters, page, defaultSort) {
    const sanitizedQuery = String(query || "")
        .replace(EXCLUDED_SEARCH_CHARS, " ")
        .replace(/\s+/g, " ")
        .trim();

    let sort = defaultSort;
    let order = "Descending";
    let official = "Any";
    let anime = "Any";
    let adult = "Any";
    let author = "";
    const includedStatus = [];
    const includedType = [];
    const includedTags = [];
    const excludedTags = [];

    if (Array.isArray(filters)) {
        for (let i = 0; i < filters.length; i++) {
            const filter = filters[i];
            if (!filter || typeof filter !== "object") continue;
            const id = String(filter.id || "").trim().toLowerCase();
            const type = String(filter.type || "").trim().toLowerCase();

            switch (id) {
                case "sort": {
                    const value = stringFromFilterValue(filter);
                    if (value) sort = value;
                    break;
                }
                case "order": {
                    const value = stringFromFilterValue(filter);
                    if (value) order = value;
                    break;
                }
                case "official": {
                    const value = stringFromFilterValue(filter);
                    if (value) official = value;
                    break;
                }
                case "anime": {
                    const value = stringFromFilterValue(filter);
                    if (value) anime = value;
                    break;
                }
                case "adult": {
                    const value = stringFromFilterValue(filter);
                    if (value) adult = value;
                    break;
                }
                case "author": {
                    const value = stringFromFilterValue(filter);
                    if (value) author = value;
                    break;
                }
                case "included_status":
                case "status": {
                    if (type === "multiselect" && Array.isArray(filter.value)) {
                        appendUnique(includedStatus, filter.value);
                    } else {
                        const value = stringFromFilterValue(filter);
                        if (value) appendUnique(includedStatus, [value]);
                    }
                    break;
                }
                case "included_type":
                case "type": {
                    if (type === "multiselect" && Array.isArray(filter.value)) {
                        appendUnique(includedType, filter.value);
                    } else {
                        const value = stringFromFilterValue(filter);
                        if (value) appendUnique(includedType, [value]);
                    }
                    break;
                }
                case "tags":
                case "tag": {
                    if (type === "tristate") {
                        appendUnique(includedTags, filter.included);
                        appendUnique(excludedTags, filter.excluded);
                    } else if (type === "multiselect" && Array.isArray(filter.value)) {
                        appendUnique(includedTags, filter.value);
                    }
                    break;
                }
                case "included_tag": {
                    if (type === "tristate") {
                        appendUnique(includedTags, filter.included);
                        appendUnique(excludedTags, filter.excluded);
                    } else if (type === "multiselect" && Array.isArray(filter.value)) {
                        appendUnique(includedTags, filter.value);
                    }
                    break;
                }
                case "excluded_tag": {
                    if (type === "multiselect" && Array.isArray(filter.value)) {
                        appendUnique(excludedTags, filter.value);
                    }
                    break;
                }
                default:
                    break;
            }
        }
    }

    const pairs = [
        ["text", sanitizedQuery],
        ["sort", sort],
        ["order", order],
        ["official", official],
        ["anime", anime],
        ["adult", adult]
    ];

    if (author) {
        pairs.push(["author", author]);
    }
    for (let i = 0; i < includedStatus.length; i++) {
        pairs.push(["included_status", includedStatus[i]]);
    }
    for (let i = 0; i < includedType.length; i++) {
        pairs.push(["included_type", includedType[i]]);
    }
    for (let i = 0; i < includedTags.length; i++) {
        pairs.push(["included_tag", includedTags[i]]);
    }
    for (let i = 0; i < excludedTags.length; i++) {
        pairs.push(["excluded_tag", excludedTags[i]]);
    }

    pairs.push(["limit", String(FETCH_LIMIT)]);
    pairs.push(["offset", String((page - 1) * FETCH_LIMIT)]);
    pairs.push(["display_mode", "Full Display"]);

    return pairs;
}

function parseSearchTitle(cardHtml, anchorHtml) {
    const desktopTitle = firstNonEmptyText(
        host.select(cardHtml, "body > section:nth-of-type(2) a[href*='/series/']")
    );
    if (desktopTitle) return desktopTitle;

    const mobileOverlayTitle = firstNonEmptyText(
        host.select(anchorHtml, "div.truncate, div.text-ellipsis")
    );
    if (mobileOverlayTitle) return mobileOverlayTitle;

    const fallbackDivTitle = firstNonEmptyText(
        host.select(anchorHtml, "div:not([class]):last-child")
    );
    if (fallbackDivTitle) return fallbackDivTitle;

    const imgs = host.select(anchorHtml, "img");
    for (let i = 0; i < imgs.length; i++) {
        const alt = imgs[i].attrs && imgs[i].attrs.alt ? String(imgs[i].attrs.alt).trim() : "";
        if (!alt) continue;
        const cleaned = alt.replace(/\s+cover$/i, "").trim();
        if (cleaned) return cleaned;
    }

    return "";
}

async function fetchSearchPage(query, filters, page, defaultSort) {
    const safePage = Math.max(1, page || 1);
    const pairs = buildSearchParams(query, filters, safePage, defaultSort);
    const url = BASE_URL + "/search/data?" + buildQuery(pairs);
    const response = await fetchHTML(url);
    const html = response.body;

    let cards = host.select(html, "body > article");
    if (cards.length === 0) {
        cards = host.select(html, "article.bg-base-300");
    }

    const items = [];
    const seenIds = {};

    for (let i = 0; i < cards.length; i++) {
        const cardHtml = cards[i].html || "";
        const anchors = host.select(cardHtml, "section > a[href]");
        let anchor = null;
        for (let j = 0; j < anchors.length; j++) {
            const href = anchors[j].attrs && anchors[j].attrs.href ? String(anchors[j].attrs.href) : "";
            if (href.indexOf("/series/") !== -1) {
                anchor = anchors[j];
                break;
            }
        }
        if (!anchor) continue;

        const seriesId = extractSeriesId(anchor.attrs.href);
        if (!seriesId || seenIds[seriesId]) continue;

        const anchorHtml = anchor.html || "";
        const title = parseSearchTitle(cardHtml, anchorHtml);
        if (!title) continue;

        seenIds[seriesId] = true;
        const coverURL = extractCoverURL(anchorHtml);
        const statusText = firstNonEmptyText(
            host.select(cardHtml, "div:has(strong:contains(Status)) > span")
        );

        items.push({
            id: seriesId,
            title: title,
            coverURL: coverURL,
            status: mapStatus(statusText)
        });
    }

    const hasNextPage =
        host.select(html, "button[hx-get*='/search/data']").length > 0 ||
        host.select(html, "body > button").length > 0;

    return {
        items: items,
        hasNextPage: hasNextPage,
        page: safePage
    };
}

var source = {
    async fetchPopular(page) {
        return fetchSearchPage("", [], page, "Popularity");
    },

    async fetchLatest(page) {
        return fetchSearchPage("", [], page, "Latest Updates");
    },

    async search(query, filters, page) {
        return fetchSearchPage(query, filters, page, "Best Match");
    },

    async fetchMangaDetails(id) {
        const seriesId = extractSeriesId(id);
        if (!seriesId) {
            throw new Error("Invalid Weeb Central series identifier: " + String(id || ""));
        }

        const response = await fetchHTML(BASE_URL + "/series/" + encodeURIComponent(seriesId));
        const html = response.body;
        const sections = host.select(html, "section[x-data] > section");
        const leftHtml = sections.length > 0 ? (sections[0].html || html) : html;
        const rightHtml = sections.length > 1 ? (sections[1].html || html) : html;

        const title =
            firstNonEmptyText(host.select(rightHtml, "h1")) ||
            firstNonEmptyText(host.select(leftHtml, "h1")) ||
            firstNonEmptyText(host.select(html, "h1"));
        if (!title) {
            throw new Error("Weeb Central returned details without a title for " + seriesId);
        }

        const coverURL = extractCoverURL(leftHtml) || extractCoverURL(html);

        const authors = uniqueNonEmpty(
            host.select(leftHtml, "ul > li:has(strong:contains(Author)) a").map(function(el) {
                return el.text;
            })
        );

        const genres = uniqueNonEmpty(
            host.select(leftHtml, "ul > li:has(strong:contains(Tag), strong:contains(Type)) a").map(function(el) {
                return el.text;
            })
        );

        const statusRaw = firstNonEmptyText(
            host.select(leftHtml, "ul > li:has(strong:contains(Status)) a, ul > li:has(strong:contains(Status)) span")
        );

        const adultRaw = firstNonEmptyText(
            host.select(leftHtml, "ul > li:has(strong:contains(Adult Content)) a, ul > li:has(strong:contains(Adult Content)) span")
        ).toLowerCase();
        let contentRating;
        if (adultRaw === "yes") {
            contentRating = "nsfw";
        } else if (adultRaw === "no") {
            contentRating = "safe";
        }

        const descriptionRaw = firstNonEmptyText(
            host.select(rightHtml, "li:has(strong:contains(Description)) > p")
        );
        const synopsis = descriptionRaw
            ? descriptionRaw.replace(/NOTE: /g, "\n\nNOTE: ").trim()
            : undefined;

        const alternativeTitles = uniqueNonEmpty(
            host.select(rightHtml, "li:has(strong:contains(Associated Name)) li").map(function(el) {
                return el.text;
            })
        );

        return {
            id: seriesId,
            title: title,
            alternativeTitles: alternativeTitles,
            synopsis: synopsis || undefined,
            authors: authors,
            artists: [],
            genres: genres,
            status: mapStatus(statusRaw),
            coverURL: coverURL,
            contentRating: contentRating,
            webURL: response.url || (BASE_URL + "/series/" + seriesId)
        };
    },

    async fetchChapters(mangaId) {
        const seriesId = extractSeriesId(mangaId);
        if (!seriesId) {
            throw new Error("Invalid Weeb Central series identifier: " + String(mangaId || ""));
        }

        const response = await fetchHTML(
            BASE_URL + "/series/" + encodeURIComponent(seriesId) + "/full-chapter-list"
        );
        const html = response.body;

        let anchors = host.select(html, "div[x-data] > a");
        if (anchors.length === 0) {
            anchors = host.select(html, "a[href*='/chapters/']");
        }

        const rawChapters = [];
        const seenIds = {};

        for (let i = 0; i < anchors.length; i++) {
            const anchor = anchors[i];
            const href = anchor.attrs && anchor.attrs.href ? String(anchor.attrs.href) : "";
            if (href.toLowerCase().indexOf("/chapters/") === -1) continue;
            const chapterId = extractChapterId(href);
            if (!chapterId || seenIds[chapterId]) continue;
            seenIds[chapterId] = true;

            const anchorHtml = anchor.html || "";
            const title =
                firstNonEmptyText(host.select(anchorHtml, "span.grow.flex > span")) ||
                firstNonEmptyText(host.select(anchorHtml, "span.flex > span"));

            const times = host.select(anchorHtml, "time[datetime]");
            const uploadedAt =
                times.length > 0 && times[0].attrs && times[0].attrs.datetime
                    ? String(times[0].attrs.datetime).trim() || undefined
                    : undefined;

            const isOfficial = host.select(anchorHtml, "img").some(function(img) {
                const src = img.attrs && img.attrs.src ? String(img.attrs.src).toLowerCase() : "";
                return src.indexOf("official") !== -1;
            });

            rawChapters.push({
                id: chapterId,
                title: title,
                uploadedAt: uploadedAt,
                scanlator: isOfficial ? "Official" : "Unknown"
            });
        }

        const useIndexing = rawChapters.some(function(ch) {
            return SEASON_REGEX.test(ch.title);
        });

        const total = rawChapters.length;
        return rawChapters.map(function(ch, index) {
            return {
                id: ch.id,
                title: ch.title || ("Chapter " + (total - index)),
                volumeNumber: parseVolumeNumber(ch.title),
                chapterNumber: useIndexing ? (total - index) : parseChapterNumber(ch.title),
                scanlator: ch.scanlator,
                language: "en",
                uploadedAt: ch.uploadedAt,
                availability: "free"
            };
        });
    },

    async fetchPages(chapterId) {
        const chId = extractChapterId(chapterId);
        if (!chId) {
            throw new Error("Invalid Weeb Central chapter identifier: " + String(chapterId || ""));
        }

        const url =
            BASE_URL +
            "/chapters/" +
            encodeURIComponent(chId) +
            "/images?is_prev=False&reading_style=long_strip";
        const response = await fetchHTML(url);
        const html = response.body;

        let images = host.select(html, "section#chapter-images > img");
        if (images.length === 0) {
            images = host.select(html, "section[x-data~=scroll] > img");
        }
        if (images.length === 0) {
            images = host.select(html, "section > img");
        }

        const pageURLs = [];
        for (let i = 0; i < images.length; i++) {
            const src = images[i].attrs && images[i].attrs.src ? String(images[i].attrs.src).trim() : "";
            if (!src) continue;
            if (src.toLowerCase().indexOf("/static/images/broken_image") !== -1) continue;
            const resolved = resolveURL(src);
            if (resolved) pageURLs.push(resolved);
        }

        if (pageURLs.length === 0) {
            throw new Error("Weeb Central returned no pages for chapter " + chId);
        }

        return pageURLs.map(function(imageURL, index) {
            return {
                index: index,
                imageURL: imageURL,
                headers: {
                    "User-Agent": USER_AGENT,
                    "Referer": BASE_URL + "/"
                }
            };
        });
    },

    resolveURL: async function(url) {
        const trimmed = String(url || "").trim().split(/[?#]/)[0];
        if (!trimmed) return null;
        const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(trimmed);
        let path;
        if (hostMatch) {
            if (!/^(?:www\.)?weebcentral\.com$/i.test(hostMatch[1].toLowerCase())) {
                return null;
            }
            path = trimmed.replace(/^https?:\/\/[^/]+/i, "") || "/";
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
            return null;
        } else {
            path = trimmed.charAt(0) === "/" ? trimmed : "/" + trimmed;
        }

        if (/^\/series\/[^/]+(?:\/|$)/i.test(path)) {
            const seriesId = extractSeriesId(path);
            return seriesId ? { seriesId: seriesId } : null;
        }

        if (!/^\/chapters\/[^/]+(?:\/|$)/i.test(path)) {
            return null;
        }
        const chapterId = extractChapterId(path);
        if (!chapterId) return null;

        const response = await host.httpRequest({
            url: BASE_URL + "/chapters/" + encodeURIComponent(chapterId),
            method: "GET",
            headers: {
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "User-Agent": USER_AGENT,
                "Referer": BASE_URL + "/"
            }
        });
        if (response.status === 404) {
            return null;
        }
        if (response.status < 200 || response.status >= 300) {
            throw new Error("Weeb Central HTTP " + response.status + " for chapter " + chapterId);
        }

        const html = typeof response.body === "string" ? response.body : "";
        const anchors = host.select(html, "a[href*='/series/']");
        for (let i = 0; i < anchors.length; i++) {
            const href = anchors[i].attrs && anchors[i].attrs.href ? String(anchors[i].attrs.href) : "";
            const seriesId = extractSeriesId(href);
            if (seriesId) {
                return { seriesId: seriesId, chapterId: chapterId };
            }
        }
        return null;
    }
};
