// Build playback URLs without rewriting the host returned by the source.
// PLAYER_ORIGIN is only a fallback for relative direct-player URLs and a health-check target.

export type PlaybackMode = 'auto' | 'direct' | 'source';

export function buildSourcePagePlaybackUrl(rawPageUrl: string): string {
	try {
		const url = new URL(rawPageUrl);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
		url.hash = 'playerArea';
		return url.toString();
	} catch {
		return '';
	}
}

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
