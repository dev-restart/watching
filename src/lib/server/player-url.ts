// Let the source page create its playback session in the visitor's browser.
// Server-issued sessions can be rejected when the server and visitor IPs differ.

export function buildSourcePagePlaybackUrl(rawPageUrl: string): string {
	try {
		const url = new URL(rawPageUrl);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';

		// The source page owns session creation and its nested player. This fragment
		// scrolls the embedded document directly to the player instead of its header.
		url.hash = 'playerArea';
		return url.toString();
	} catch {
		return '';
	}
}
