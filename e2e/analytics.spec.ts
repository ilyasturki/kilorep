import { UMAMI_WEBSITE_ID } from '../src/lib/umami.ts';

import { UMAMI_URL } from './env.ts';
import { expect, test } from './fixtures.ts';
import { finish, logSet, startPlan, syncNow, waitForSync } from './helpers.ts';

type Collected = {
	userAgent: string;
	body: { type: string; payload: { website: string; name: string; data: { accountId: string } } };
};

async function eventsOf(accountId: string): Promise<Collected[]> {
	const response = await fetch(`${UMAMI_URL}/events`);
	const all = (await response.json()) as Collected[];

	return all.filter(({ body }) => body.payload.data.accountId === accountId);
}

test.use({ seeded: true });

test('a finished workout reaches Umami once, under the account id alone', async ({
	page,
	account
}) => {
	await page.goto('/train');
	await startPlan(page, 'Push Day');
	await logSet(page, { kg: 80, reps: 5 });
	await finish(page);
	await waitForSync(page);

	await expect
		.poll(async () => {
			const events = await eventsOf(account.id);

			return events.length;
		})
		.toBe(1);

	await syncNow(page);
	await page.reload();
	await waitForSync(page);

	const events = await eventsOf(account.id);

	expect(events).toHaveLength(1);

	const [event] = events;
	expect(event.userAgent).toMatch(/^Mozilla\/5\.0 /u);
	expect(event.body).toEqual({
		type: 'event',
		payload: {
			website: UMAMI_WEBSITE_ID,
			hostname: 'kilorep.com',
			url: '/app',
			name: 'workout_logged',
			data: { accountId: account.id }
		}
	});
});
