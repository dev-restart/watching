import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlaybackUrl, buildSourcePagePlaybackUrl } from '../src/lib/server/player-url.ts';

test('adds the player fragment to a validated source page URL', () => {
	assert.equal(
		buildSourcePagePlaybackUrl('https://source.example/episode/1?x=1'),
		'https://source.example/episode/1?x=1#playerArea'
	);
	assert.equal(buildSourcePagePlaybackUrl('javascript:alert(1)'), '');
	assert.equal(buildSourcePagePlaybackUrl('https://user:password@source.example/episode/1'), '');
});

test('keeps the absolute player URL returned by the session API', () => {
	const result = new URL(buildPlaybackUrl(
		'https://current-player.example/v/abc',
		'https://stale-player.example',
		'token',
		'signature'
	));
	assert.equal(result.origin, 'https://current-player.example');
	assert.equal(result.pathname, '/v/abc');
	assert.equal(result.searchParams.get('t'), 'token');
	assert.equal(result.searchParams.get('sig'), 'signature');
});

test('preserves API query parameters and appends credentials before a hash', () => {
	const result = new URL(buildPlaybackUrl(
		'https://player.example/v/abc?quality=hd#controls',
		'',
		'a token',
		'a/signature'
	));
	assert.equal(result.searchParams.get('quality'), 'hd');
	assert.equal(result.searchParams.get('t'), 'a token');
	assert.equal(result.searchParams.get('sig'), 'a/signature');
	assert.equal(result.hash, '#controls');
});

test('uses PLAYER_ORIGIN only to resolve a relative player URL', () => {
	const result = new URL(buildPlaybackUrl(
		'/v/abc?quality=hd',
		'https://player.example',
		'token',
		'signature'
	));
	assert.equal(result.origin, 'https://player.example');
	assert.equal(result.pathname, '/v/abc');
	assert.equal(result.searchParams.get('quality'), 'hd');
});

test('replaces stale credential parameters instead of duplicating them', () => {
	const result = new URL(buildPlaybackUrl(
		'https://player.example/v/abc?t=old&sig=old',
		'',
		'new-token',
		'new-signature'
	));
	assert.equal(result.searchParams.getAll('t').length, 1);
	assert.equal(result.searchParams.get('t'), 'new-token');
	assert.equal(result.searchParams.getAll('sig').length, 1);
	assert.equal(result.searchParams.get('sig'), 'new-signature');
});

test('derives the embed referrer origin from the final player URL', () => {
	// The upstream player 403s when the embed referrer origin is not its own host.
	// strict-origin-when-cross-origin sends "<scheme>//<host>" as the Referer.
	const full = buildPlaybackUrl('https://player.example/v/abc?t=x&sig=y', '', 'token', 'sig');
	const sessionUrl = new URL(full);
	const referrer = `${sessionUrl.protocol}//${sessionUrl.host}`;
	assert.equal(referrer, 'https://player.example');

	const relative = new URL(buildPlaybackUrl('/v/abc', 'https://other-player.example', 'token', 'sig'));
	assert.equal(`${relative.protocol}//${relative.host}`, 'https://other-player.example');
});

test('rejects invalid, non-HTTP and credentialed player URLs', () => {
	for (const value of [
		'not a URL',
		'javascript:alert(1)',
		'file:///tmp/video.mp4',
		'https://user:password@player.example/v/abc'
	]) {
		assert.equal(buildPlaybackUrl(value, '', 'token', 'signature'), '');
	}
	assert.equal(buildPlaybackUrl('/v/abc', '', 'token', 'signature'), '');
});
