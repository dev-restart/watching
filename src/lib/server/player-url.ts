// Build the direct player embed URL without rewriting its authoritative host.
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

		url.searchParams.set('t', token);
		url.searchParams.set('sig', signature);
		return url.toString();
	} catch {
		return '';
	}
}
