import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
	appId: 'io.github.ilyasturki.kilorep',
	appName: 'Kilorep',
	webDir: 'build/app',
	plugins: {
		// src/app.css reads the injected `--safe-area-inset-*` variables, which Capacitor 9 no longer sets by default.
		SystemBars: { insetsHandling: 'css' }
	}
};

export default config;
