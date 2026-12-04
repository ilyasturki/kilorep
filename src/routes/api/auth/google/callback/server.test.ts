import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { HANDSHAKE_COOKIE } from '#lib/server/auth/handshake.ts';
import type { Database } from '#lib/server/db/client.ts';
import { createDatabase } from '#lib/server/db/client.ts';
import { runMigrations } from '#lib/server/db/migrate.ts';
import { findUserByEmail } from '#lib/server/auth/accounts.ts';

import { GET as returnFromGoogle } from './+server.ts';

const current = vi.hoisted(() => ({ db: null as Database | null }));

// Outside a request, SvelteKit cannot tell a same-origin absolute redirect from an external one.
const kit = vi.hoisted(() => ({
	redirect: (status: number, location: string): never => {
		throw Object.assign(new Error(`redirect to ${location}`), { status, location });
	}
}));

vi.mock('@sveltejs/kit', async (importOriginal) => {
	const actual = await importOriginal<object>();

	return Object.fromEntries([...Object.entries(actual), ['redirect', kit.redirect]]);
});

vi.mock('#lib/server/db/client.ts', async (importOriginal) => {
	const actual = await importOriginal<{ createDatabase: typeof createDatabase }>();

	return { createDatabase: actual.createDatabase, getDatabase: (): Database | null => current.db };
});

const CLIENT_ID = 'client.apps.googleusercontent.com';
const UMAMI = 'https://umami.test';

let db: Database;
let events: { name: string; data: Record<string, string> }[];

function idToken(subject: string, email: string): string {
	const claims = {
		iss: 'https://accounts.google.com',
		aud: CLIENT_ID,
		exp: Math.floor(Date.now() / 1000) + 600,
		sub: subject,
		email,
		email_verified: true
	};

	return `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
}

let googleAnswers: string;

beforeEach(() => {
	db = createDatabase(':memory:');
	runMigrations(db);
	current.db = db;
	events = [];

	vi.stubEnv('GOOGLE_CLIENT_ID', CLIENT_ID);
	vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
	vi.stubEnv('ALLOW_REGISTRATION', '1');
	vi.stubEnv('UMAMI_API_URL', UMAMI);

	vi.stubGlobal(
		'fetch',
		vi.fn((url: string, init: RequestInit) => {
			if (url.startsWith(UMAMI)) {
				const text = typeof init.body === 'string' ? init.body : '';
				const { payload } = JSON.parse(text) as { payload: (typeof events)[number] };

				events.push(payload);

				return new Response(null);
			}

			return Response.json({ id_token: googleAnswers });
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	current.db = null;
	db.$client.close();
});

async function signInWithGoogle(subject: string, email: string, challenge?: string): Promise<void> {
	googleAnswers = idToken(subject, email);
	const handshake = { state: 's', verifier: 'v', redirectTo: '/train', challenge };
	const event = {
		url: new URL('http://localhost/api/auth/google/callback?code=c&state=s'),
		cookies: {
			get: (name: string) => (name === HANDSHAKE_COOKIE ? JSON.stringify(handshake) : undefined),
			delete: vi.fn(),
			set: vi.fn()
		},
		locals: { credential: null }
	} as unknown as Parameters<typeof returnFromGoogle>[0];

	await expect(returnFromGoogle(event)).rejects.toMatchObject({ status: 303 });
}

describe('signing up with Google', () => {
	test('from the web counts one signup under the new account id, and no email', async () => {
		await signInWithGoogle('sub-1', 'lifter@example.com');

		const account = findUserByEmail(db, 'lifter@example.com')!;

		expect(events).toEqual([
			expect.objectContaining({
				name: 'signup',
				data: { method: 'google', client: 'web', accountId: account.id }
			})
		]);
		expect(JSON.stringify(events)).not.toContain('lifter@example.com');
	});

	test('from the app counts the app as its client', async () => {
		await signInWithGoogle('sub-2', 'phone@example.com', 'a-pkce-challenge');

		expect(events.map(({ data }) => data.client)).toEqual(['app']);
	});

	test('signing in again counts nothing', async () => {
		await signInWithGoogle('sub-3', 'back@example.com');
		await signInWithGoogle('sub-3', 'back@example.com');

		expect(events.map(({ name }) => name)).toEqual(['signup']);
	});
});
