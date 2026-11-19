import { isIP } from 'node:net';

export interface PlaybackClient {
	address: string;
	userAgent: string;
}

/** Forward the real visitor context when the app acts as a playback-session proxy. */
export function playbackClientHeaders(client: PlaybackClient): Record<string, string> {
	const headers: Record<string, string> = {};
	const address = client.address.trim();
	const ipVersion = isIP(address);
	if (ipVersion) {
		headers['X-Forwarded-For'] = address;
		headers['X-Real-IP'] = address;
		headers.Forwarded = ipVersion === 6 ? `for="[${address}]"` : `for=${address}`;
	}

	const userAgent = client.userAgent.trim();
	if (userAgent && userAgent.length <= 300 && !/[\r\n\0]/.test(userAgent)) {
		headers['User-Agent'] = userAgent;
	}
	return headers;
}
