import { error } from '@sveltejs/kit';

import { issueToken, listTokens, revokeOtherTokens } from '#lib/server/auth/accounts.ts';
import { getDatabase } from '#lib/server/db/client.ts';
import { readJsonBody, requiredString } from '#lib/server/http/body.ts';
import { requireCredential } from '#lib/server/http/guards.ts';
import { publicToken } from '#lib/server/http/shapes.ts';

import type { RequestHandler } from './$types';

function isMintableKind(value: unknown): value is 'device' | 'api' {
	return value === 'device' || value === 'api';
}

export const GET: RequestHandler = ({ locals }) => {
	const { user, token } = requireCredential(locals);

	return Response.json(
		listTokens(getDatabase(), user.id).map((record) => publicToken(record, record.id === token.id))
	);
};

export const POST: RequestHandler = async ({ request, locals }) => {
	const { user } = requireCredential(locals);

	const body = await readJsonBody(request);
	const label = requiredString(body, 'label');

	const kind = body.kind ?? 'api';
	if (!isMintableKind(kind)) {
		error(400, 'kind must be one of: device, api');
	}

	const { token, record } = issueToken(getDatabase(), user.id, label, kind);

	return Response.json({ token, credential: publicToken(record, false) }, { status: 201 });
};

export const DELETE: RequestHandler = ({ locals }) => {
	const { user, token } = requireCredential(locals);

	return Response.json({ revoked: revokeOtherTokens(getDatabase(), user.id, token.id) });
};
