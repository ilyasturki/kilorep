<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';

	const contact = 'me@ilyasturki.com';
	const link = 'underline decoration-2 underline-offset-2 text-ink';

	const sections = [
		{
			title: 'With no account',
			body: [
				'Your workouts, plans and weigh-ins stay on your device and nothing is sent to a server.'
			]
		},
		{
			title: 'With an account',
			body: [
				'An account adds sync. You sign in with Google, which tells Kilorep your email address and that it is verified. The server stores that address, your Google account identifier, a hash of your password if you set one, and the session tokens of your devices. Your workouts, plans, weigh-ins and settings are copied to the server so your devices can sync.',
				'This data runs the service and nothing else. It is not sold, and it is not used for advertising.'
			]
		},
		{
			title: 'MCP clients and the API',
			body: [
				'A token you create in Settings lets the MCP client or program you give it to read and log your training. What it does with the data is between you and whoever makes it. You can revoke a token in Settings at any time.'
			]
		},
		{
			title: 'Cookies and tracking',
			body: [
				'There is one cookie, kr_session, set when you sign in on the web and used to keep you signed in.',
				'The website counts visits with Umami, which runs on the same server as Kilorep and sets no cookie. It records the page, the site you came from, your browser, your type of device and your country, never your IP address. The Android app sends it nothing.',
				'The server also records a few usage events, such as an account created or a workout saved, tied to a random account identifier and never to your email or IP address, to count how the app is used.'
			]
		},
		{
			title: 'Hosting and logs',
			body: [
				'The server runs at Hetzner in Finland, and Cloudflare carries the traffic to it. The reverse proxy writes no access logs. The app logs errors for diagnosis, and counts failed sign-ins by IP address in memory to slow down password guessing.'
			]
		}
	];
</script>

<svelte:head>
	<title>Privacy | Kilorep</title>
</svelte:head>

<main class="mx-auto flex min-h-dvh max-w-2xl flex-col gap-10 px-4 py-16 sm:px-6 sm:py-20">
	<header class="flex flex-col gap-5">
		<a href="/" class="flex items-center gap-2.5 self-start">
			<img src={favicon} alt="" class="h-7 w-7" />
			<span class="text-xl font-extrabold tracking-tight">kilorep</span>
		</a>
		<h1 class="text-4xl font-extrabold tracking-tight">Privacy</h1>
		<p class="text-lg text-pretty text-ink-muted">
			This page covers kilorep.com, run by Ilyas Turki EI. A server you host yourself is yours to
			run, and this page does not apply to it.
		</p>
	</header>

	{#each sections as section (section.title)}
		<section class="flex flex-col gap-3">
			<h2 class="label-caps">{section.title}</h2>
			{#each section.body as paragraph (paragraph)}
				<p class="text-md text-pretty text-ink-muted">{paragraph}</p>
			{/each}
		</section>
	{/each}

	<section class="flex flex-col gap-3">
		<h2 class="label-caps">Your rights</h2>
		<p class="text-md text-pretty text-ink-muted">
			You can ask to access, correct, delete or receive your data, or object to how it is used.
			Settings exports everything as JSON or CSV, and deletes your account along with the server's
			copy of your data. For anything else, write to
			<a class={link} href="mailto:{contact}">{contact}</a>.
		</p>
		<p class="text-md text-pretty text-ink-muted">
			Personal data is processed to provide the service you asked for. You can also complain to the
			<a class={link} href="https://www.cnil.fr/en">CNIL</a>, the French data protection authority.
		</p>
	</section>
</main>
