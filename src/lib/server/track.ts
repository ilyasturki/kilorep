import type { RecordKind, WireRecord } from '#lib/sync/protocol.ts';

import { UMAMI_WEBSITE_ID } from '../umami.ts';
import { envText } from './env.ts';

export type ProductEvent = 'signup' | 'workout_logged' | 'plan_created';

// Umami drops every User-Agent its isbot (^5) matches: "Kilorep/1" and
// "(compatible; …)" both are bots, this one is not.
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) Kilorep';

const HOSTNAME = 'kilorep.com';

async function send(
	name: ProductEvent,
	accountId: string,
	data: Record<string, string>
): Promise<void> {
	const api = envText('UMAMI_API_URL', '');

	if (api === '') {
		return;
	}

	const payload = {
		website: UMAMI_WEBSITE_ID,
		hostname: HOSTNAME,
		url: '/app',
		name,
		data: Object.fromEntries([...Object.entries(data), ['accountId', accountId]])
	};

	try {
		await fetch(`${api.replace(/\/$/u, '')}/api/send`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'User-Agent': USER_AGENT
			},
			body: JSON.stringify({ type: 'event', payload }),
			signal: AbortSignal.timeout(5000)
		});
	} catch {
		// Fire and forget: an unreachable Umami never fails the request that counted.
	}
}

// The account id rides in the event data, never as the payload `id`: that
// would make it an Umami session, i.e. identify. `data` never carries personal
// data.
export function track(
	name: ProductEvent,
	accountId: string,
	data: Record<string, string> = {}
): void {
	void send(name, accountId, data);
}

const CREATION_EVENTS: Partial<Record<RecordKind, ProductEvent>> = {
	workout: 'workout_logged',
	template: 'plan_created'
};

export function trackCreated(accountId: string, created: WireRecord[]): void {
	for (const record of created) {
		const name = CREATION_EVENTS[record.kind];

		if (name !== undefined) {
			track(name, accountId);
		}
	}
}
