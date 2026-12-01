import { lastDoneByTemplate } from '#lib/domain/rotation.ts';
import { getStore } from '#lib/store/store.ts';
import { RECORDS_DEP } from '#lib/sync/client.ts';

import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
	depends(RECORDS_DEP);

	const store = await getStore();

	// The ledger's TRAINED column and the rotation's own line are the same question asked
	// twice, so the history is read once here and reduced to the one record both want.
	const [templates, workouts] = await Promise.all([store.listTemplates(), store.listWorkouts()]);

	return { store, templates, lastDone: lastDoneByTemplate(workouts) };
};
