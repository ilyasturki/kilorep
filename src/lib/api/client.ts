export class ApiError extends Error {
	public readonly status: number;

	public constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

export const OFFLINE = 0;

export const NO_SERVER = -1;

let configured: string | null = null;

let credential: string | null = null;

// localStorage, not the IndexedDB store: these must be readable synchronously,
// before the boot's first request.
const SERVER_KEY = 'kilorep.server';

const TOKEN_KEY = 'kilorep.token';

const LAST_SERVER_KEY = 'kilorep.lastServer';

let previous: string | null = null;

// A default for the Server form only, never a fallback for `apiBase`.
export const DEFAULT_SERVER = import.meta.env.DEFAULT_SERVER;

let restored = false;

// kilorep.com is not renewed: installs that saved it must follow before it lapses on 2027-06-10.
export function movedServer(base: string | null): string | null {
	return base === 'https://kilorep.com' ? 'https://kilorep.ilyasturki.com' : base;
}

// Deferred to call time: the marketing page prerenders under Node, where
// `localStorage` does not exist.
function restore(): void {
	if (import.meta.env.APP_BUILD && !restored) {
		restored = true;
		configured = movedServer(localStorage.getItem(SERVER_KEY));
		credential = localStorage.getItem(TOKEN_KEY);
		previous = movedServer(localStorage.getItem(LAST_SERVER_KEY));
	}
}

function persist(key: string, value: string | null): void {
	restored = true;

	if (!import.meta.env.APP_BUILD) {
		return;
	}

	if (value === null) {
		localStorage.removeItem(key);
	} else {
		localStorage.setItem(key, value);
	}
}

export function apiBase(): string | null {
	restore();

	if (configured !== null) {
		return configured;
	}

	return import.meta.env.APP_BUILD ? null : location.origin;
}

export function setApiBase(base: string | null): void {
	configured = base;
	persist(SERVER_KEY, base);
}

export function lastServer(): string | null {
	restore();

	return previous;
}

export function setLastServer(base: string | null): void {
	previous = base;
	persist(LAST_SERVER_KEY, base);
}

export function deviceToken(): string | null {
	restore();

	return credential;
}

export function setDeviceToken(token: string | null): void {
	credential = token;
	persist(TOKEN_KEY, token);
}

export async function checkServer(base: string): Promise<void> {
	let response: Response;
	try {
		response = await fetch(new URL('/api/health', base));
	} catch {
		throw new ApiError(OFFLINE, 'could not reach the server');
	}

	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		payload = undefined;
	}

	if (typeof payload !== 'object' || payload === null || !('ok' in payload)) {
		throw new ApiError(response.status, 'that address is not a kilorep server');
	}

	if (!response.ok) {
		throw new ApiError(response.status, 'the server answered, but reports itself unhealthy');
	}
}

// Null when the server cannot say: one older than the field, or one out of reach.
export async function serverVersion(base: string): Promise<string | null> {
	try {
		const response = await fetch(new URL('/api/health', base));
		const payload: unknown = await response.json();

		if (typeof payload === 'object' && payload !== null && 'version' in payload) {
			return typeof payload.version === 'string' ? payload.version : null;
		}
	} catch {
		/* empty */
	}

	return null;
}

export type RequestOptions = {
	method?: string;
	body?: unknown;
	fetch?: typeof globalThis.fetch;
};

function messageFrom(payload: unknown, fallback: string): string {
	if (typeof payload === 'object' && payload !== null && 'message' in payload) {
		const { message } = payload;
		if (typeof message === 'string' && message !== '') {
			return message;
		}
	}

	return fallback;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
	const { method = 'GET', body, fetch = globalThis.fetch } = options;

	const base = apiBase();

	if (base === null) {
		throw new ApiError(NO_SERVER, 'no server connected');
	}

	const headers = new Headers();

	// SvelteKit refuses a cross-origin mutation that carries no Content-Type, body or not.
	if (body !== undefined || method !== 'GET') {
		headers.set('content-type', 'application/json');
	}

	const token = deviceToken();
	if (token !== null) {
		headers.set('authorization', `Bearer ${token}`);
	}

	let response: Response;
	try {
		response = await fetch(`${base}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiError(OFFLINE, 'could not reach the server');
	}

	let payload: unknown;

	if (response.status !== 204) {
		try {
			payload = await response.json();
		} catch {
			payload = undefined;
		}
	}

	if (!response.ok) {
		if (response.status === 401 && token !== null) {
			setDeviceToken(null);
		}

		throw new ApiError(
			response.status,
			messageFrom(payload, `request failed (${response.status})`)
		);
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion
	return payload as T;
}
