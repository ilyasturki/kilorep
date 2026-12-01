import { getStore } from '#lib/store/store.ts';
import { RECORDS_DEP } from '#lib/sync/client.ts';

import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
	depends(RECORDS_DEP);

	const store = await getStore();

	const [entries, range] = await Promise.all([store.listBodyweight(), store.weightRange()]);

	return { store, entries, range };
};
