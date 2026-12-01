import { defineParams } from '@sveltejs/kit/params';

// The server's own namespaces keep their real 404s rather than the app shell's.
const matchAddress = (rest: string): boolean => !/^(?:api|_app)(?:\/|$)/u.test(rest);

export const params = defineParams({
	address: (param) => (matchAddress(param) ? param : undefined)
});
