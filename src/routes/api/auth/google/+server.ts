import { googleClient } from '#lib/server/config.ts';

import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => Response.json({ enabled: googleClient() !== undefined });
