// MANGA Plus by SHUEISHA extension for Duoyomi (JavaScriptCore runtime)
// Uses the official binary Protobuf API matching Keiyoushi's MangaPlus implementation:
// - `format=json` returns HTTP 403; endpoints must be decoded from `application/x-protobuf`.
// - API requests include a persistent UUID `SESSION-TOKEN` header.
// - Page fetches use `/api/manga_viewer_v3` and pass `Plus-Vw-Token` on image requests.
// - Page images are XOR-encrypted (`xorKeyHex` -> `ImageTransform.xorDecrypt`).

const API_URL = "https://jumpg-webapi.tokyo-cdn.com/api";
const WEB_BASE = "https://mangaplus.shueisha.co.jp";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LANG_NAME = "eng";
const LANG_CODE = 0; // LANGUAGE_ENGLISH

const SCHEDULE_COMPLETED = 8;
const SCHEDULE_ONE_SHOT = 9;
const SCHEDULE_HIATUS = 10;
const HIATUS_REGEX = /on (a )?hiatus|suspendid|suspendu/i;

const MAGAZINES = {
    1: "Weekly Shounen Jump",
    2: "Jump SQ.",
    3: "V Jump",
    4: "Weekly Young Jump",
    5: "Shounen Jump+",
    8: "MANGA Plus Creators",
    9: "Manga Mee",
    12: "Tonari no Young Jump",
    16: "Saikyou Jump",
    19: "Shounen Jump GIGA",
    20: "Ultra Jump",
    21: "Dash X Comic",
    23: "Bessatsu Margaret",
    24: "Young Jump+"
};

function generateUUIDv4() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(ch) {
        const r = Math.floor(Math.random() * 16);
        const v = ch === "x" ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
    });
}

const SESSION_TOKEN = generateUUIDv4();

// MARK: - Base64 & UTF-8 Helpers (JavaScriptCore-safe, no atob/TextDecoder dependency)

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (function() {
    const table = new Int16Array(128);
    table.fill(-1);
    for (let i = 0; i < BASE64_CHARS.length; i++) {
        table[BASE64_CHARS.charCodeAt(i)] = i;
    }
    return table;
})();

function decodeBase64ToBytes(base64) {
    if (!base64) return new Uint8Array(0);
    const cleaned = String(base64).replace(/[\r\n\s]/g, "");
    const len = cleaned.length;
    if (len === 0) return new Uint8Array(0);

    let padding = 0;
    if (cleaned.charCodeAt(len - 1) === 61) padding++;
    if (len > 1 && cleaned.charCodeAt(len - 2) === 61) padding++;

    const outputLength = Math.floor((len * 3) / 4) - padding;
    const bytes = new Uint8Array(outputLength);
    let outIdx = 0;

    for (let i = 0; i < len; i += 4) {
        const c0 = cleaned.charCodeAt(i);
        const c1 = i + 1 < len ? cleaned.charCodeAt(i + 1) : 61;
        const c2 = i + 2 < len ? cleaned.charCodeAt(i + 2) : 61;
        const c3 = i + 3 < len ? cleaned.charCodeAt(i + 3) : 61;

        const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1;
        const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1;
        const v2 = c2 < 128 && c2 !== 61 ? BASE64_LOOKUP[c2] : 0;
        const v3 = c3 < 128 && c3 !== 61 ? BASE64_LOOKUP[c3] : 0;

        if (v0 < 0 || v1 < 0) continue;

        const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
        if (outIdx < outputLength) bytes[outIdx++] = (triple >> 16) & 0xff;
        if (outIdx < outputLength) bytes[outIdx++] = (triple >> 8) & 0xff;
        if (outIdx < outputLength) bytes[outIdx++] = triple & 0xff;
    }

    return bytes;
}

function decodeUTF8(bytes, start, end) {
    let out = "";
    let i = start;
    while (i < end) {
        const b0 = bytes[i++];
        if (b0 < 0x80) {
            out += String.fromCharCode(b0);
        } else if ((b0 & 0xe0) === 0xc0 && i < end) {
            const b1 = bytes[i++];
            out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
        } else if ((b0 & 0xf0) === 0xe0 && i + 1 < end) {
            const b1 = bytes[i++];
            const b2 = bytes[i++];
            out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
        } else if ((b0 & 0xf8) === 0xf0 && i + 2 < end) {
            const b1 = bytes[i++];
            const b2 = bytes[i++];
            const b3 = bytes[i++];
            let codePoint = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
            codePoint -= 0x10000;
            out += String.fromCharCode(0xd800 + (codePoint >> 10), 0xdc00 + (codePoint & 0x3ff));
        } else {
            out += "\ufffd";
        }
    }
    return out;
}

// MARK: - Minimal Protobuf Wire Reader

function ProtoReader(bytes, start, end) {
    this.bytes = bytes;
    this.pos = start || 0;
    this.end = end !== undefined ? end : bytes.length;
}

ProtoReader.prototype.readVarint = function() {
    let result = 0;
    let multiplier = 1;
    for (let i = 0; i < 10; i++) {
        if (this.pos >= this.end) {
            throw new Error("Truncated varint in MANGA Plus protobuf response.");
        }
        const byte = this.bytes[this.pos++];
        result += (byte & 0x7f) * multiplier;
        if ((byte & 0x80) === 0) {
            return result;
        }
        multiplier *= 128;
    }
    throw new Error("Malformed varint in MANGA Plus protobuf response.");
};

ProtoReader.prototype.readTag = function() {
    if (this.pos >= this.end) return null;
    const tag = this.readVarint();
    return {
        fieldNumber: Math.floor(tag / 8),
        wireType: tag & 0x7
    };
};

ProtoReader.prototype.readSubRange = function() {
    const length = this.readVarint();
    if (length < 0 || this.pos + length > this.end) {
        throw new Error("Truncated length-delimited field in MANGA Plus protobuf response.");
    }
    const start = this.pos;
    const end = this.pos + length;
    this.pos = end;
    return { start: start, end: end };
};

ProtoReader.prototype.readString = function() {
    const range = this.readSubRange();
    return decodeUTF8(this.bytes, range.start, range.end);
};

ProtoReader.prototype.readMessage = function(decoder) {
    const range = this.readSubRange();
    return decoder(new ProtoReader(this.bytes, range.start, range.end));
};

ProtoReader.prototype.skipField = function(wireType) {
    switch (wireType) {
        case 0:
            this.readVarint();
            break;
        case 1:
            this.pos += 8;
            break;
        case 2: {
            const length = this.readVarint();
            this.pos += length;
            break;
        }
        case 5:
            this.pos += 4;
            break;
        default:
            throw new Error("Unsupported protobuf wire type: " + wireType);
    }
    if (this.pos > this.end) {
        throw new Error("Skipped past end of protobuf message.");
    }
};

// MARK: - Protobuf Decoders (field numbers from Keiyoushi Dto.kt)

function decodePopup(reader) {
    const popup = { subject: "", body: "" };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            popup.subject = reader.readString();
        } else if (tag.fieldNumber === 2 && tag.wireType === 2) {
            popup.body = reader.readString();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return popup;
}

function decodeErrorResult(reader) {
    const err = { englishPopup: null, spanishPopup: null };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            err.englishPopup = reader.readMessage(decodePopup);
        } else if (tag.fieldNumber === 3 && tag.wireType === 2) {
            err.spanishPopup = reader.readMessage(decodePopup);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return err;
}

function decodeTitle(reader) {
    const title = {
        titleId: 0,
        name: "",
        author: null,
        portraitImageUrl: "",
        language: LANG_CODE
    };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        switch (tag.fieldNumber) {
            case 1:
                if (tag.wireType === 0) title.titleId = reader.readVarint();
                else reader.skipField(tag.wireType);
                break;
            case 2:
                if (tag.wireType === 2) title.name = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 3:
                if (tag.wireType === 2) title.author = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 4:
                if (tag.wireType === 2) title.portraitImageUrl = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 7:
                if (tag.wireType === 0) title.language = reader.readVarint();
                else reader.skipField(tag.wireType);
                break;
            default:
                reader.skipField(tag.wireType);
        }
    }
    return title;
}

function decodeRankedTitle(reader) {
    const titles = [];
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            titles.push(reader.readMessage(decodeTitle));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return titles;
}

function decodeTitleRankingView(reader) {
    const rankedTitles = [];
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 3 && tag.wireType === 2) {
            rankedTitles.push(reader.readMessage(decodeRankedTitle));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return rankedTitles;
}

function decodeAllTitlesGroup(reader) {
    const titles = [];
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            titles.push(reader.readMessage(decodeTitle));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return titles;
}

function decodeAllTitlesView(reader) {
    const groups = [];
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            groups.push(reader.readMessage(decodeAllTitlesGroup));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return groups;
}

function decodeLatestChapter(reader) {
    let title = null;
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            title = reader.readMessage(decodeTitle);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return title;
}

function decodeUpdatedTitle(reader) {
    const entry = { latestChapters: [], updatedAt: 0 };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 3 && tag.wireType === 2) {
            const chapterTitle = reader.readMessage(decodeLatestChapter);
            if (chapterTitle) entry.latestChapters.push(chapterTitle);
        } else if (tag.fieldNumber === 6 && tag.wireType === 0) {
            entry.updatedAt = reader.readVarint();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return entry;
}

function decodeUpdatedTitleGroup(reader) {
    const titles = [];
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            titles.push(reader.readMessage(decodeUpdatedTitle));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return titles;
}

function decodeFeaturedUpdate(reader) {
    let title = null;
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            title = reader.readMessage(decodeUpdatedTitle);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return title;
}

function decodeWebHomeView(reader) {
    const view = { groups: [], featured: null };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            view.groups.push(reader.readMessage(decodeUpdatedTitleGroup));
        } else if (tag.fieldNumber === 7 && tag.wireType === 2) {
            view.featured = reader.readMessage(decodeFeaturedUpdate);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return view;
}

function decodeTagName(reader) {
    let name = "";
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            name = reader.readString();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return name;
}

function decodeTitleLabels(reader) {
    let releaseSchedule = 0;
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 0) {
            releaseSchedule = reader.readVarint();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return releaseSchedule;
}

function decodeLabelV2(reader) {
    let id = -1;
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 0) {
            id = reader.readVarint();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return id;
}

function decodeChapter(reader) {
    const ch = {
        chapterId: 0,
        name: "",
        subTitle: null,
        thumbnailUrl: null,
        startTimeStamp: 0
    };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        switch (tag.fieldNumber) {
            case 2:
                if (tag.wireType === 0) ch.chapterId = reader.readVarint();
                else reader.skipField(tag.wireType);
                break;
            case 3:
                if (tag.wireType === 2) ch.name = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 4:
                if (tag.wireType === 2) ch.subTitle = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 5:
                if (tag.wireType === 2) ch.thumbnailUrl = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 6:
                if (tag.wireType === 0) ch.startTimeStamp = reader.readVarint();
                else reader.skipField(tag.wireType);
                break;
            default:
                reader.skipField(tag.wireType);
        }
    }
    return ch;
}

function decodeChapterListGroup(reader) {
    const group = { firstChapterList: [], lastChapterList: [] };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 2 && tag.wireType === 2) {
            group.firstChapterList.push(reader.readMessage(decodeChapter));
        } else if (tag.fieldNumber === 4 && tag.wireType === 2) {
            group.lastChapterList.push(reader.readMessage(decodeChapter));
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return group;
}

function decodeTitleDetailView(reader) {
    const detail = {
        title: null,
        overview: "",
        viewingPeriodDescription: "",
        nonAppearanceInfo: "",
        chapterListGroup: [],
        genreList: [],
        releaseSchedule: 0,
        labelV2Id: -1
    };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        switch (tag.fieldNumber) {
            case 1:
                if (tag.wireType === 2) detail.title = reader.readMessage(decodeTitle);
                else reader.skipField(tag.wireType);
                break;
            case 3:
                if (tag.wireType === 2) detail.overview = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 7:
                if (tag.wireType === 2) detail.viewingPeriodDescription = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 8:
                if (tag.wireType === 2) detail.nonAppearanceInfo = reader.readString();
                else reader.skipField(tag.wireType);
                break;
            case 28:
                if (tag.wireType === 2) detail.chapterListGroup.push(reader.readMessage(decodeChapterListGroup));
                else reader.skipField(tag.wireType);
                break;
            case 31:
                if (tag.wireType === 2) detail.genreList.push(reader.readMessage(decodeTagName));
                else reader.skipField(tag.wireType);
                break;
            case 32:
                if (tag.wireType === 2) detail.releaseSchedule = reader.readMessage(decodeTitleLabels);
                else reader.skipField(tag.wireType);
                break;
            case 39:
                if (tag.wireType === 2) detail.labelV2Id = reader.readMessage(decodeLabelV2);
                else reader.skipField(tag.wireType);
                break;
            default:
                reader.skipField(tag.wireType);
        }
    }
    return detail;
}

function decodeMangaPage(reader) {
    const page = { imageUrl: "", encryptionKey: null };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            page.imageUrl = reader.readString();
        } else if (tag.fieldNumber === 5 && tag.wireType === 2) {
            page.encryptionKey = reader.readString();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return page;
}

function decodeMangaPlusPage(reader) {
    let mangaPage = null;
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            mangaPage = reader.readMessage(decodeMangaPage);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return mangaPage;
}

function decodeMangaViewer(reader) {
    const viewer = { pages: [], titleId: null, viewToken: "" };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            const page = reader.readMessage(decodeMangaPlusPage);
            if (page && page.imageUrl) viewer.pages.push(page);
        } else if (tag.fieldNumber === 9 && tag.wireType === 0) {
            viewer.titleId = reader.readVarint();
        } else if (tag.fieldNumber === 19 && tag.wireType === 2) {
            viewer.viewToken = reader.readString();
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return viewer;
}

function decodeSuccessResult(reader) {
    const result = {
        titleDetailView: null,
        mangaViewer: null,
        allTitlesView: null,
        titleRankingView: null,
        webHomeView: null
    };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        switch (tag.fieldNumber) {
            case 8:
                if (tag.wireType === 2) result.titleDetailView = reader.readMessage(decodeTitleDetailView);
                else reader.skipField(tag.wireType);
                break;
            case 10:
                if (tag.wireType === 2) result.mangaViewer = reader.readMessage(decodeMangaViewer);
                else reader.skipField(tag.wireType);
                break;
            case 25:
                if (tag.wireType === 2) result.allTitlesView = reader.readMessage(decodeAllTitlesView);
                else reader.skipField(tag.wireType);
                break;
            case 37:
                if (tag.wireType === 2) result.titleRankingView = reader.readMessage(decodeTitleRankingView);
                else reader.skipField(tag.wireType);
                break;
            case 38:
                if (tag.wireType === 2) result.webHomeView = reader.readMessage(decodeWebHomeView);
                else reader.skipField(tag.wireType);
                break;
            default:
                reader.skipField(tag.wireType);
        }
    }
    return result;
}

function decodeMangaPlusResponse(bytes) {
    const reader = new ProtoReader(bytes, 0, bytes.length);
    const resp = { success: null, error: null };
    let tag;
    while ((tag = reader.readTag()) !== null) {
        if (tag.fieldNumber === 1 && tag.wireType === 2) {
            resp.success = reader.readMessage(decodeSuccessResult);
        } else if (tag.fieldNumber === 2 && tag.wireType === 2) {
            resp.error = reader.readMessage(decodeErrorResult);
        } else {
            reader.skipField(tag.wireType);
        }
    }
    return resp;
}

// MARK: - API Client & Mapping

async function fetchProto(pathAndQuery, allowNotFound) {
    const url = API_URL + pathAndQuery;
    const response = await host.httpRequest({
        url: url,
        method: "GET",
        headers: {
            "Accept": "*/*",
            "Origin": WEB_BASE,
            "Referer": WEB_BASE + "/",
            "SESSION-TOKEN": SESSION_TOKEN,
            "User-Agent": USER_AGENT
        }
    });

    if (allowNotFound && response.status === 404) {
        return null;
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error("MANGA Plus API HTTP " + response.status + " for " + pathAndQuery);
    }

    const bytes = decodeBase64ToBytes(response.bodyBase64);
    if (!bytes.length) {
        throw new Error("Empty binary response from MANGA Plus for " + pathAndQuery);
    }

    const parsed = decodeMangaPlusResponse(bytes);
    if (!parsed.success) {
        const popup = parsed.error ? parsed.error.englishPopup : null;
        if (popup && popup.subject === "Not Found") {
            if (allowNotFound) return null;
            throw new Error("Content is no longer available on MANGA Plus.");
        }
        if (popup && popup.body) {
            throw new Error(popup.body);
        }
        throw new Error("MANGA Plus API returned an unknown error.");
    }
    return parsed.success;
}

function filterAndDedupeTitles(titles) {
    const seen = {};
    const out = [];
    for (let i = 0; i < titles.length; i++) {
        const t = titles[i];
        if (!t || t.titleId === 0 || t.language !== LANG_CODE) continue;
        if (seen[t.titleId]) continue;
        seen[t.titleId] = true;
        out.push(t);
    }
    return out;
}

function mapSummary(t) {
    return {
        id: String(t.titleId),
        title: t.name || "Untitled",
        coverURL: t.portraitImageUrl || undefined,
        status: "unknown"
    };
}

function parseAuthors(raw) {
    if (!raw) return [];
    const parts = String(raw).split(" / ");
    const out = [];
    for (let i = 0; i < parts.length; i++) {
        const trimmed = parts[i].trim();
        if (trimmed && out.indexOf(trimmed) === -1) {
            out.push(trimmed);
        }
    }
    return out;
}

function mapDetailStatus(detail) {
    if (detail.releaseSchedule === SCHEDULE_COMPLETED || detail.releaseSchedule === SCHEDULE_ONE_SHOT) {
        return "completed";
    }
    if (detail.releaseSchedule === SCHEDULE_HIATUS) {
        return "hiatus";
    }
    if (detail.nonAppearanceInfo && HIATUS_REGEX.test(detail.nonAppearanceInfo)) {
        return "hiatus";
    }
    return "ongoing";
}

function parseChapterNumber(name) {
    const str = String(name || "");
    const hashIdx = str.indexOf("#");
    if (hashIdx === -1) return undefined;
    const raw = str.substring(hashIdx + 1).trim();
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
}

async function fetchTitleDetail(titleId) {
    const encodedId = encodeURIComponent(String(titleId).trim());
    const success = await fetchProto("/title_detailV3?title_id=" + encodedId + "&clang=" + LANG_NAME);
    const detail = success.titleDetailView;
    if (!detail || !detail.title) {
        throw new Error("MANGA Plus returned empty title details for " + titleId);
    }
    if (detail.title.language !== LANG_CODE) {
        throw new Error("This title is not available in English on MANGA Plus.");
    }
    return detail;
}

var source = {
    async fetchPopular(page) {
        const success = await fetchProto("/title_list/rankingV2?lang=" + LANG_NAME + "&type=hottest&clang=" + LANG_NAME);
        const groups = success.titleRankingView || [];
        const flat = [];
        for (let i = 0; i < groups.length; i++) {
            const list = groups[i];
            for (let j = 0; j < list.length; j++) {
                flat.push(list[j]);
            }
        }
        return {
            items: filterAndDedupeTitles(flat).map(mapSummary),
            hasNextPage: false,
            page: Math.max(1, page || 1)
        };
    },

    async fetchLatest(page) {
        const success = await fetchProto("/web/web_homeV4?lang=" + LANG_NAME + "&clang=" + LANG_NAME);
        const view = success.webHomeView;
        const entries = [];
        if (view) {
            for (let i = 0; i < view.groups.length; i++) {
                const group = view.groups[i];
                for (let j = 0; j < group.length; j++) {
                    entries.push(group[j]);
                }
            }
            if (view.featured) {
                entries.push(view.featured);
            }
        }
        entries.sort(function(a, b) {
            return b.updatedAt - a.updatedAt;
        });

        const flat = [];
        for (let i = 0; i < entries.length; i++) {
            const chTitles = entries[i].latestChapters;
            for (let j = 0; j < chTitles.length; j++) {
                flat.push(chTitles[j]);
            }
        }
        return {
            items: filterAndDedupeTitles(flat).map(mapSummary),
            hasNextPage: false,
            page: Math.max(1, page || 1)
        };
    },

    async search(query, filters, page) {
        const needle = String(query || "").trim().toLowerCase();
        const success = await fetchProto("/title_list/allV2");
        const groups = success.allTitlesView || [];
        const flat = [];
        for (let i = 0; i < groups.length; i++) {
            const list = groups[i];
            for (let j = 0; j < list.length; j++) {
                flat.push(list[j]);
            }
        }
        const titles = filterAndDedupeTitles(flat).filter(function(t) {
            if (!needle) return true;
            const nameMatch = String(t.name || "").toLowerCase().indexOf(needle) !== -1;
            const authorMatch = String(t.author || "").toLowerCase().indexOf(needle) !== -1;
            return nameMatch || authorMatch;
        });
        return {
            items: titles.map(mapSummary),
            hasNextPage: false,
            page: Math.max(1, page || 1)
        };
    },

    async fetchMangaDetails(id) {
        const detail = await fetchTitleDetail(id);
        const title = detail.title;
        const authors = parseAuthors(title.author);

        const descParts = [];
        if (detail.overview) descParts.push(detail.overview);
        if (detail.viewingPeriodDescription) descParts.push(detail.viewingPeriodDescription);

        const genres = [];
        for (let i = 0; i < detail.genreList.length; i++) {
            const g = String(detail.genreList[i] || "").trim();
            if (g && genres.indexOf(g) === -1) genres.push(g);
        }
        const magazine = MAGAZINES[detail.labelV2Id];
        if (magazine && genres.indexOf(magazine) === -1) {
            genres.push(magazine);
        }

        return {
            id: String(title.titleId),
            title: title.name || "Untitled",
            alternativeTitles: [],
            synopsis: descParts.length > 0 ? descParts.join("\n\n") : undefined,
            authors: authors,
            artists: authors,
            genres: genres,
            status: mapDetailStatus(detail),
            coverURL: title.portraitImageUrl || undefined,
            webURL: WEB_BASE + "/titles/" + title.titleId
        };
    },

    async fetchChapters(mangaId) {
        const detail = await fetchTitleDetail(mangaId);
        const chapters = [];
        for (let i = 0; i < detail.chapterListGroup.length; i++) {
            const group = detail.chapterListGroup[i];
            const combined = group.firstChapterList.concat(group.lastChapterList);
            for (let j = 0; j < combined.length; j++) {
                const ch = combined[j];
                if (ch.subTitle === null || ch.chapterId === 0) continue; // Expired chapter
                chapters.push({
                    id: String(ch.chapterId),
                    title: ch.name + " - " + ch.subTitle,
                    chapterNumber: parseChapterNumber(ch.name),
                    scanlator: "MANGA Plus",
                    language: "en",
                    uploadedAt: ch.startTimeStamp > 0 ? ch.startTimeStamp : undefined,
                    availability: "free"
                });
            }
        }
        chapters.reverse();
        return chapters;
    },

    async fetchPages(chapterId) {
        const encodedId = encodeURIComponent(String(chapterId).trim());
        const quality = host.isDataSaverEnabled() ? "low" : "super_high";
        const success = await fetchProto(
            "/manga_viewer_v3?chapter_id=" + encodedId + "&split=no&img_quality=" + quality + "&clang=" + LANG_NAME
        );
        const viewer = success.mangaViewer;
        if (!viewer || !viewer.pages.length) {
            throw new Error("MANGA Plus returned no pages for chapter " + chapterId);
        }

        const headers = {
            "User-Agent": USER_AGENT,
            "Origin": WEB_BASE,
            "Referer": WEB_BASE + "/"
        };
        if (viewer.viewToken) {
            headers["Plus-Vw-Token"] = viewer.viewToken;
        }

        return viewer.pages.map(function(page, index) {
            const descriptor = {
                index: index,
                imageURL: page.imageUrl,
                headers: headers
            };
            if (page.encryptionKey) {
                descriptor.xorKeyHex = page.encryptionKey;
            }
            return descriptor;
        });
    },

    resolveURL: async function(url) {
        const raw = String(url || "").trim();
        if (!raw) return null;

        const hostMatch = /^https?:\/\/([^/:?#]+)/i.exec(raw);
        if (hostMatch) {
            if (!/^(?:www\.)?mangaplus\.shueisha\.co\.jp$/i.test(hostMatch[1].toLowerCase())) {
                return null;
            }
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
            return null;
        }

        const hashIdx = raw.indexOf("#");
        const candidates = [];
        if (hashIdx !== -1) {
            candidates.push(raw.slice(hashIdx + 1).split("?")[0]);
        }
        const withoutHash = hashIdx !== -1 ? raw.slice(0, hashIdx) : raw;
        const pathOnly = withoutHash.split("?")[0].replace(/^https?:\/\/[^/]+/i, "");
        if (pathOnly) {
            candidates.push(pathOnly);
        }

        for (let i = 0; i < candidates.length; i++) {
            const titleMatch = /^\/?titles\/(\d+)(?:\/|$)/i.exec(candidates[i]);
            if (titleMatch) {
                return { seriesId: titleMatch[1] };
            }
        }

        let chapterId = "";
        for (let i = 0; i < candidates.length; i++) {
            const viewerMatch = /^\/?viewer\/(\d+)(?:\/|$)/i.exec(candidates[i]);
            if (viewerMatch) {
                chapterId = viewerMatch[1];
                break;
            }
        }
        if (!chapterId) {
            return null;
        }

        const success = await fetchProto(
            "/manga_viewer_v3?chapter_id=" + encodeURIComponent(chapterId) + "&split=no&img_quality=low&clang=" + LANG_NAME,
            true
        );
        if (!success || !success.mangaViewer || !success.mangaViewer.titleId) {
            return null;
        }
        return {
            seriesId: String(success.mangaViewer.titleId),
            chapterId: chapterId
        };
    }
};
