import { error } from '@sveltejs/kit';

import { issueToken } from '#lib/server/auth/accounts.ts';
import { claimCode } from '#lib/server/auth/device-codes.ts';
import { getDatabase } from '#lib/server/db/client.ts';
import { readJsonBody, requiredString } from '#lib/server/http/body.ts';
import { requireGoogleClient } from '#lib/server/http/guards.ts';
import { publicToken } from '#lib/server/http/shapes.ts';

import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	requireGoogleClient();

	const body = await readJsonBody(request);
	const code = requiredString(body, 'code');
	const verifier = requiredString(body, 'verifier');
	const label = requiredString(body, 'label');

	const db = getDatabase();
	const userId = claimCode(db, code, verifier);

	if (userId === null) {
		error(401, 'that sign-in expired, try again');
	}

	const { token, record } = issueToken(db, userId, label, 'device');

	return Response.json({ token, credential: publicToken(record, false) }, { status: 201 });
};
