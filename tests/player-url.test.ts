import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSourcePagePlaybackUrl } from '../src/lib/server/player-url.ts';

test('embeds the source page at its player area without a server-issued token', () => {
	const result = new URL(buildSourcePagePlaybackUrl(
		'https://source.example/board/123/456?lang=ko'
	));
	assert.equal(result.origin, 'https://source.example');
	assert.equal(result.pathname, '/board/123/456');
	assert.equal(result.searchParams.get('lang'), 'ko');
	assert.equal(result.hash, '#playerArea');
	assert.equal(result.searchParams.has('t'), false);
	assert.equal(result.searchParams.has('sig'), false);
});

test('replaces an existing fragment with the player anchor', () => {
	const result = new URL(buildSourcePagePlaybackUrl('https://source.example/watch/1#comments'));
	assert.equal(result.hash, '#playerArea');
});

test('rejects invalid, non-HTTP and credentialed source URLs', () => {
	for (const value of [
		'not a URL',
		'/relative/path',
		'javascript:alert(1)',
		'file:///tmp/video.mp4',
		'https://user:password@source.example/watch/1'
	]) {
		assert.equal(buildSourcePagePlaybackUrl(value), '');
	}
});
