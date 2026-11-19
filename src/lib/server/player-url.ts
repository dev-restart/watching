// Build the embed URL from the session API without rewriting its authoritative host.
// PLAYER_ORIGIN is only a fallback for relative URLs and a health-check target.

export function buildPlaybackUrl(
	rawPlayerUrl: string,
	playerOrigin: string,
	token: string,
	signature: string
): string {
	try {
		const base = playerOrigin ? new URL(playerOrigin).origin : undefined;
		const url = base ? new URL(rawPlayerUrl, base) : new URL(rawPlayerUrl);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';

		// Preserve path and query parameters supplied by the session API. In particular,
		// do not replace its host: signed sessions can be valid only on the returned host.
		url.searchParams.set('t', token);
		url.searchParams.set('sig', signature);
		return url.toString();
	} catch {
		return '';
	}
}
