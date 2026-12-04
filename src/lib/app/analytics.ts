import { UMAMI_WEBSITE_ID } from '#lib/umami.ts';

// `data-domains`: a build served from any other host, a preview included, sends nothing.
export function loadAnalytics(): void {
	if (import.meta.env.APP_BUILD || import.meta.env.DEV) {
		return;
	}

	const script = document.createElement('script');
	script.src = 'https://analytics.ilyasturki.com/script.js';
	script.defer = true;
	script.dataset.websiteId = UMAMI_WEBSITE_ID;
	script.dataset.domains = 'kilorep.com,kilorep.ilyasturki.com';
	document.head.append(script);
}
