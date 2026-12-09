// Server-only source catalog client.
// Never imported by the client bundle ($lib/server/* is excluded from the browser).

import { env } from '$env/dynamic/private';
import type {
	Episode,
	EpisodeList,
	SearchResponse,
	SearchResult,
	StreamSession
} from '$lib/types';
import { sealUrl } from '$lib/server/tokens';
import { contentIdForSourcePost, contentIdFromSourceUrl } from '$lib/server/content-id';
import { collectEpisodePages, readEpisodeDocument } from '$lib/server/episode-list';
import { buildPlaybackUrl, buildSourcePagePlaybackUrl, type PlaybackMode } from '$lib/server/player-url';
import { playbackClientHeaders, type PlaybackClient } from '$lib/server/playback-request';

function trimTrailingSlash(v: string | undefined): string {
	return (v || '').replace(/\/+$/, '');
}

// Composed at runtime from env: origin + path => token endpoint.
export const SOURCE_ORIGIN = trimTrailingSlash(env.SOURCE_ORIGIN);
export const TOKEN_PATH = env.TOKEN_PATH || '';
export const TOKEN_ENDPOINT = `${SOURCE_ORIGIN}${TOKEN_PATH}`;
export const PLAYER_ORIGIN = trimTrailingSlash(env.PLAYER_ORIGIN);

function playbackMode(raw: string | undefined): PlaybackMode {
	return raw === 'direct' || raw === 'source' ? raw : 'auto';
}

// `auto` probes the direct player without exposing the source page. If the
// upstream rejects the server-issued URL, the request fails with a clear error.
export const PLAYBACK_MODE = playbackMode(env.PLAYBACK_MODE);

// When true (default), images are served through /api/img so the original host is hidden.
// Set IMG_PROXY=false to load images directly from the source (saves server bandwidth).
export const IMG_PROXY = env.IMG_PROXY !== 'false';

// Search endpoint path under SOURCE_ORIGIN (kept in env so the source route is not hard-coded).
export const SEARCH_PATH = env.SEARCH_PATH || '';

const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
	'AppleWebKit/537.36 (KHTML, like Gecko) ' +
	'Chrome/120.0.0.0 Safari/537.36';

const COMMON_HEADERS = {
	'User-Agent': UA,
	Accept: 'application/json, text/javascript, text/html, */*; q=0.01',
	'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
	'Cache-Control': 'no-cache',
	Pragma: 'no-cache'
};

const AJAX_HEADERS = {
	...COMMON_HEADERS,
	'X-Requested-With': 'XMLHttpRequest',
	'Sec-Fetch-Dest': 'empty',
	'Sec-Fetch-Mode': 'cors',
	'Sec-Fetch-Site': 'same-origin'
};

const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 12_000;
const DIRECT_PLAYER_PROBE_TIMEOUT_MS = 4_000;

export class CatalogError extends Error {}

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

// fetch wrapper with exponential backoff for transient failures / rate limiting.
async function request(url: string, init: RequestInit = {}): Promise<Response> {
	let lastErr: unknown;
	for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
		try {
			const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
			const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
			const res = await fetch(url, { ...init, signal });
			if (res.status === 429) {
				lastErr = new CatalogError('Upstream rate limit reached.');
				await res.body?.cancel();
				if (attempt < MAX_RETRIES - 1) {
					await sleep((2 ** attempt + Math.random()) * 1000);
				}
				continue;
			}
			return res;
		} catch (err) {
			lastErr = err;
			if (init.signal?.aborted) throw err;
			if (attempt < MAX_RETRIES - 1) await sleep(1500 * (attempt + 1));
		}
	}
	throw new CatalogError(`Upstream request failed: ${String(lastErr)}`);
}

export async function fetchPage(
	url: string,
	signal?: AbortSignal,
	client?: PlaybackClient
): Promise<string> {
	const res = await request(url, {
		signal,
		headers: {
			...COMMON_HEADERS,
			...(client ? playbackClientHeaders(client) : {}),
			Referer: `${SOURCE_ORIGIN}/`
		}
	});
	if (!res.ok) throw new CatalogError(`Page request failed (${res.status}).`);
	return res.text();
}

// --- parsing helpers ---

const SESSION_RE = /data-session1\s*=\s*"([^"]*)"/;

function decodeEntities(s: string): string {
	return s
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&')
		.replace(/&#39;/g, "'")
		.replace(/&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>');
}

export function extractSession(html: string): Record<string, unknown> | null {
	const m = html.match(SESSION_RE);
	if (!m) return null;
	try {
		return JSON.parse(decodeEntities(m[1]));
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: unknown): string {
	return value == null ? '' : String(value);
}

// Best-effort series title from a page <title>.
function guessSeries(rawTitle: string): string {
	let t = rawTitle.split(/\s*[-|]\s*/)[0];
	t = t.replace(/다시보기/g, '').trim();
	t = t.replace(/\s*\d+\s*화\s*$/, '').trim();
	return t;
}

function absUrl(href: string): string {
	if (!href) return '';
	try {
		const url = new URL(href, `${SOURCE_ORIGIN}/`);
		return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
	} catch {
		return '';
	}
}

// Wrap an external image URL into an opaque token so the raw host never reaches the browser.
// Honors IMG_PROXY: when disabled, the raw URL is returned as-is for direct loading.
function sealIf(v: string): string {
	if (!v) return '';
	const url = absUrl(v);
	if (!url) return '';
	return IMG_PROXY ? sealUrl(url, 'image') : url;
}

// --- public API ---

// Initial HTML + bounded AJAX list pages. An explicit offset resumes a larger/partial list.
export async function getEpisodes(pageUrl: string, offset?: number, signal?: AbortSignal): Promise<EpisodeList> {
	const document = offset === undefined ? readEpisodeDocument(await fetchPage(pageUrl, signal), pageUrl) : null;
	const initialOffset = document?.offset ?? offset ?? 0;
	const initialTotal = document?.total ?? null;
	const nextOffset = document && !document.paginated
		? null
		: initialTotal !== null && initialOffset >= initialTotal ? null : initialOffset;

	const result = await collectEpisodePages(pageUrl, {
		items: document?.items ?? [], total: initialTotal, nextOffset
	}, request, { ...AJAX_HEADERS, Referer: pageUrl, Origin: new URL(pageUrl).origin }, signal);

	const episodes: Episode[] = result.items.map((episode) => ({
		index: episode.index,
		no: episode.no,
		title: episode.title,
		playKey: sealUrl(episode.url, 'play'),
		date: episode.date,
		thumbnail: sealIf(episode.thumb)
	}));
	return {
		contentId: contentIdFromSourceUrl(pageUrl),
		series: document ? guessSeries(document.title) : '',
		episodes,
		pagination: result.pagination
	};
}

// Title search via the board ajax endpoint.
export async function searchList(query: string, srows = 500): Promise<SearchResponse> {
	const q = query.trim();
	if (!q) return { query: q, count: 0, results: [] };

	const url =
		`${SOURCE_ORIGIN}${SEARCH_PATH}?sfl=wr_subject` +
		`&stx=${encodeURIComponent(q)}` +
		`&srows=${srows}`;

	const res = await request(url, {
		headers: { ...AJAX_HEADERS, Referer: `${SOURCE_ORIGIN}/`, Origin: SOURCE_ORIGIN }
	});
	if (!res.ok) throw new CatalogError(`Search request failed (${res.status}).`);

	const text = await res.text();
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new CatalogError('Search response is not valid JSON.');
	}

	const raw = isRecord(data) ? data.list : undefined;
	const items: unknown[] = Array.isArray(raw)
		? raw
		: isRecord(raw)
			? Object.values(raw)
			: [];

	const results: SearchResult[] = items.flatMap((value) => {
		if (!isRecord(value)) return [];
		const href = stringValue(value.href);
		const detailUrl = absUrl(href);
		if (!detailUrl) return [];
		const boardId = stringValue(value.bo_table);
		const postId = stringValue(value.wr_id);
		return [
			{
				contentId:
					boardId && /^\d+$/.test(postId)
						? contentIdForSourcePost(boardId, postId)
						: contentIdFromSourceUrl(detailUrl),
				title: stripTags(stringValue(value.wr_subject)),
				description: stripTags(stringValue(value.sub_content ?? value.wr_content)),
				thumbnail: sealIf(stringValue(value.wr_4)),
				detailKey: sealUrl(detailUrl, 'detail'),
				category: stringValue(value.board_name),
				year: stringValue(value.wr_6),
				synopsis: stripTags(stringValue(value.wr_content))
			}
		];
	});

	return { query: q, count: results.length, results };
}

function stripTags(s: string): string {
	return s.replace(/<[^>]*>/g, '').trim();
}

async function probeStatus(
	url: string,
	client: PlaybackClient,
	referrer = ''
): Promise<number> {
	const response = await fetch(url, {
		method: 'GET',
		redirect: 'manual',
		headers: {
			...COMMON_HEADERS,
			...playbackClientHeaders(client),
			Accept: 'text/html,application/xhtml+xml',
			...(referrer ? { Referer: referrer } : {})
		},
		signal: AbortSignal.timeout(DIRECT_PLAYER_PROBE_TIMEOUT_MS)
	});
	const status = response.status;
	await response.body?.cancel();
	return status;
}

async function directPlayerIsRejected(
	url: string,
	client: PlaybackClient,
	referrer = ''
): Promise<boolean> {
	// Probe once with and once without the referrer. The probe comes from this
	// server, though: an embed signed from another network can fail here while
	// the visitor's own browser would be accepted, so only a referrer-carrying
	// rejection with the referrer-less probe also failing proves a real block.
	// A network error counts as proof-free too — a hanging page means nothing.
	let sawRejection = false;
	let sawAcceptance = false;
	for (const probeReferrer of [referrer, '']) {
		try {
			const status = await probeStatus(url, client, probeReferrer);
			if (status === 401 || status === 403) {
				sawRejection = true;
				continue;
			}
			sawAcceptance = true;
		} catch {
			// A timeout/network error does not prove that the browser cannot play it.
		}
	}
	return sawRejection && !sawAcceptance;
}

// Episode page -> token endpoint -> direct player-only embed.
export async function resolveStream(pageUrl: string, client: PlaybackClient): Promise<StreamSession> {
	if (PLAYBACK_MODE === 'source') {
		const full = buildSourcePagePlaybackUrl(pageUrl);
		if (!full) throw new CatalogError('Playback page is unavailable.');
		// The source page mints its own session; let the browser send its natural referrer.
		return { expires: Math.floor(Date.now() / 1000) + 300, full, referrer: '' };
	}

	const clientHeaders = playbackClientHeaders(client);
	const html = await fetchPage(pageUrl, undefined, client);
	const session = extractSession(html);
	if (!session) throw new CatalogError('Unsupported player (session payload missing).');

	const res = await request(TOKEN_ENDPOINT, {
		method: 'POST',
		headers: {
			...AJAX_HEADERS,
			...clientHeaders,
			'Content-Type': 'application/json',
			Origin: SOURCE_ORIGIN,
			Referer: pageUrl
		},
		body: JSON.stringify(session)
	});

	let data: unknown;
	try {
		data = await res.json();
	} catch {
		throw new CatalogError(`Session response parse failed (${res.status}).`);
	}

	if (!res.ok) throw new CatalogError(`Session request failed (${res.status}).`);
	if (!isRecord(data) || data.success !== true) throw new CatalogError('Session creation failed.');

	const expires = Number(data.expires);
	const token = stringValue(data.t);
	const signature = stringValue(data.sig);
	const full = buildPlaybackUrl(stringValue(data.player_url), PLAYER_ORIGIN, token, signature);
	if (!full || !Number.isFinite(expires) || !token || !signature) {
		throw new CatalogError('Session response is incomplete.');
	}

	// The player verifies the referrer host: only sessions created for its own
	// origin's pages are accepted. Embeds therefore report the referrer they
	// will carry, and the iframe must mimic it (strict-origin-when-cross-origin
	// sends the scheme + host only).
	const sessionUrl = new URL(full);
	const referrer = `${sessionUrl.protocol}//${sessionUrl.host}`;

	if (PLAYBACK_MODE === 'auto' && await directPlayerIsRejected(full, client, referrer)) {
		throw new CatalogError('The upstream player rejected this embed.');
	}

	return { expires, full, referrer };
}
