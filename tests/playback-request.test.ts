import assert from 'node:assert/strict';
import test from 'node:test';
import { playbackClientHeaders } from '../src/lib/server/playback-request.ts';

test('forwards the real IPv4 address and browser User-Agent', () => {
	assert.deepEqual(playbackClientHeaders({
		address: '203.0.113.10',
		userAgent: 'Mozilla/5.0 TestBrowser'
	}), {
		'X-Forwarded-For': '203.0.113.10',
		'X-Real-IP': '203.0.113.10',
		Forwarded: 'for=203.0.113.10',
		'User-Agent': 'Mozilla/5.0 TestBrowser'
	});
});

test('formats IPv6 forwarding and rejects invalid header values', () => {
	assert.deepEqual(playbackClientHeaders({ address: '2001:db8::1', userAgent: '' }), {
		'X-Forwarded-For': '2001:db8::1',
		'X-Real-IP': '2001:db8::1',
		Forwarded: 'for="[2001:db8::1]"'
	});
	assert.deepEqual(playbackClientHeaders({
		address: '203.0.113.10, 192.0.2.1',
		userAgent: 'Bad\r\nX-Injected: value'
	}), {});
});
