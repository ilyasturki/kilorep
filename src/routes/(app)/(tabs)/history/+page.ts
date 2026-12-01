import { getStore } from '#lib/store/store.ts';
import { RECORDS_DEP } from '#lib/sync/client.ts';

import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
	depends(RECORDS_DEP);

	const store = await getStore();

	const [workouts, templates] = await Promise.all([store.listWorkouts(), store.listTemplates()]);

	return { store, workouts, templates };
};
