import { error, json } from '@sveltejs/kit';
import { CatalogError, resolveStream } from '$lib/server/catalog';
import { openUrl } from '$lib/server/tokens';
import { assertSourceUrl } from '$lib/server/url-policy';
import { readJsonObject, requireString } from '$lib/server/api-request';
import { ApiRateLimitError, enforceApiRateLimit } from '$lib/server/api-rate-limit';
import type { RequestHandler } from './$types';

/** POST { key } -> StreamSession { full, expires } */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	try {
		await enforceApiRateLimit('playback', getClientAddress);
	} catch (cause) {
		if (cause instanceof ApiRateLimitError) throw error(429, 'Too many playback requests. Try again shortly.');
		throw cause;
	}

	const body = await readJsonObject(request);
	const key = requireString(body, 'key', { maxLength: 4096, label: 'Key' });

	let targetUrl = '';
	try {
		targetUrl = assertSourceUrl(openUrl(key, 'play'));
	} catch {
		throw error(400, 'Invalid playback request.');
	}

	if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
		throw error(400, 'Invalid playback request.');
	}

	try {
		const session = await resolveStream(targetUrl, {
			address: getClientAddress(),
			userAgent: request.headers.get('user-agent') || ''
		});
		return json(session);
	} catch (err) {
		console.error('[api/session] request failed', err);
		if (err instanceof CatalogError && err.message === 'The upstream player rejected this embed.') {
			throw error(502, 'The video player does not allow playback from this domain.');
		}
		throw error(502, 'Playback is temporarily unavailable.');
	}
};
