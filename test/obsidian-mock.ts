// The `obsidian` package is types only: a test that imports it gets this.
export class Notice {
  constructor(public message: string) {}
}

/** No test reaches the internet: Obsidian's requestUrl always fails here (tests pass a fake instead). */
export async function requestUrl(): Promise<never> {
  throw new Error('No network in tests');
}

export function getLanguage(): string {
  return 'en';
}

// The settings tab's parts, enough to import it (the tab itself is tried in Obsidian).
export class PluginSettingTab {}
export class Setting {}
export class SecretComponent {}

/** Windows, as jsdom was taken to be before: Ctrl chords. */
export const Platform = { isMacOS: false, isIosApp: false, isMobile: false, isDesktop: true };
