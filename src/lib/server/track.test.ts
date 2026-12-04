import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { WireRecord } from '#lib/sync/protocol.ts';
import { UMAMI_WEBSITE_ID } from '#lib/umami.ts';

import { createUser } from './auth/accounts.ts';
import type { Database } from './db/client.ts';
import { createDatabase } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';
import { syncExchange } from './db/sync.ts';
import { writeRecord } from './mcp/write.ts';
import { track } from './track.ts';

type Sent = {
	url: string;
	init: RequestInit;
	body: { type: string; payload: Record<string, unknown> };
};

let sent: Sent[];
let fetcher: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Response>>;

beforeEach(() => {
	sent = [];
	fetcher = vi.fn((url: string, init: RequestInit) => {
		const text = typeof init.body === 'string' ? init.body : '';

		sent.push({ url, init, body: JSON.parse(text) as Sent['body'] });

		return new Response(null, { status: 200 });
	});
	vi.stubGlobal('fetch', fetcher);
	vi.stubEnv('UMAMI_API_URL', 'https://umami.test/');
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

function names(): string[] {
	return sent.map(({ body }) => String(body.payload.name));
}

describe('track', () => {
	test('posts an anonymous Umami event with the account id in its data', () => {
		track('signup', 'account-1', { method: 'google', client: 'web' });

		expect(sent).toHaveLength(1);
		const [{ url, init, body }] = sent;

		expect(url).toBe('https://umami.test/api/send');
		expect(init.method).toBe('POST');
		expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
		expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/^Mozilla\/5\.0 /u);
		expect(init.signal).toBeInstanceOf(AbortSignal);
		expect(body).toEqual({
			type: 'event',
			payload: {
				website: UMAMI_WEBSITE_ID,
				hostname: 'kilorep.com',
				url: '/app',
				name: 'signup',
				data: { method: 'google', client: 'web', accountId: 'account-1' }
			}
		});
		expect(body.payload).not.toHaveProperty('id');
	});

	test('sends nothing when UMAMI_API_URL is unset', () => {
		vi.stubEnv('UMAMI_API_URL', '');

		track('signup', 'account-1');

		expect(fetcher).not.toHaveBeenCalled();
	});

	test('swallows a failed request', async () => {
		const rejections: unknown[] = [];
		const onRejection = (reason: unknown): void => {
			rejections.push(reason);
		};
		process.on('unhandledRejection', onRejection);
		fetcher.mockImplementation(() => {
			throw new Error('umami is down');
		});

		try {
			expect(() => {
				track('signup', 'account-1');
			}).not.toThrow();
			await setImmediate();
		} finally {
			process.off('unhandledRejection', onRejection);
		}

		expect(fetcher).toHaveBeenCalledOnce();
		expect(rejections).toEqual([]);
	});
});

function record(
	kind: WireRecord['kind'],
	id: string,
	updatedAt: number,
	deletedAt: number | null = null
): WireRecord {
	return { id, kind, updatedAt, deletedAt, payload: { id } };
}

describe('what the server counts', () => {
	let db: Database;
	let userId: string;

	beforeEach(async () => {
		db = createDatabase(':memory:');
		runMigrations(db);
		const user = await createUser(db, 'lifter@example.com', 'a-long-enough-password');
		userId = user.id;
	});

	afterEach(() => {
		db.$client.close();
	});

	function push(...records: WireRecord[]): void {
		syncExchange(db, userId, { watermark: 0, push: records });
	}

	test('a finished workout reaching the server counts once, its re-syncs and edits never', () => {
		push(record('workout', 'w1', 1000));

		expect(names()).toEqual(['workout_logged']);
		expect(sent[0].body.payload.data).toEqual({ accountId: userId });

		push(record('workout', 'w1', 1000));
		push(record('workout', 'w1', 2000));
		push(record('workout', 'w1', 3000, 3000));

		expect(names()).toEqual(['workout_logged']);
	});

	test('a new plan counts, a workout deleted before it ever synced does not', () => {
		push(record('template', 'p1', 1000), record('workout', 'w2', 1000, 1000));
		push(record('bodyweight', 'bodyweight-2026-12-01', 1000));

		expect(names()).toEqual(['plan_created']);
	});

	test('an MCP client logging a workout counts, its edit does not', () => {
		const created = writeRecord(db, userId, {
			id: 'w3',
			kind: 'workout',
			payload: { id: 'w3' },
			expect: 'absent'
		});

		expect(names()).toEqual(['workout_logged']);

		writeRecord(db, userId, {
			id: 'w3',
			kind: 'workout',
			payload: { id: 'w3', edited: true },
			expect: created.ok ? created.updatedAt : expect.unreachable()
		});

		expect(names()).toEqual(['workout_logged']);
	});
});
