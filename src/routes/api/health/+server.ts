import { sql } from 'drizzle-orm';

import { getDatabase } from '#lib/server/db/client.ts';
import { appliedMigrationCount } from '#lib/server/db/migrate.ts';

import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	try {
		const db = getDatabase();
		db.get(sql`select 1`);

		return Response.json({
			ok: true,
			version: import.meta.env.APP_VERSION,
			database: { reachable: true },
			migrations: { applied: appliedMigrationCount(db) }
		});
	} catch (error) {
		console.error('health check failed:', error);

		return Response.json({ ok: false, database: { reachable: false } }, { status: 503 });
	}
};
