// Settings → Marknest. The Google key setting follows the Readside fork's obsidian/src/settings.ts (Readside:
// https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import { PluginSettingTab, SecretComponent, Setting, type App, type Plugin } from 'obsidian';
import { isLanguage, languages } from './translate/languages';

export interface MarknestSettings {
  /** The language Translate translates into (Google's code). */
  translateTarget: string;
  /**
   * The name of the Obsidian secret (SecretStorage) holding the Google API key; '' = none. The key itself is
   * never in the settings, so never in data.json.
   */
  googleApiKeySecret: string;
}

/** SecretStorage ids: lowercase letters, digits and dashes. */
const SECRET_ID = /^[a-z0-9-]*$/;

/** The settings from data.json (anything else in it is dropped), each one checked; `target`: the default. */
export function readSettings(raw: unknown, target: string): MarknestSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    translateTarget: isLanguage(r.translateTarget) ? r.translateTarget : target,
    googleApiKeySecret: typeof r.googleApiKeySecret === 'string' && SECRET_ID.test(r.googleApiKeySecret) ? r.googleApiKeySecret : '',
  };
}

export const SENT_TO_GOOGLE =
  'The text you translate (up to 5,000 characters at a time) is sent to Google over the internet, ' +
  'and counts toward your Google Cloud project’s quota and billing. Nothing is sent until you press Translate.';
export const GOOGLE_KEY_DESC =
  'Choose or create a secret holding your Cloud Translation API key. Obsidian keeps the key; Marknest saves only the secret’s name.';

export class MarknestSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly settings: () => MarknestSettings,
    private readonly save: () => Promise<void>,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.settings();
    new Setting(containerEl).setName('Translation').setHeading();
    new Setting(containerEl)
      .setName('Translate to')
      .setDesc('The language Translate puts text into. A card can change it for one translation, or make another the default.')
      .addDropdown((d) => {
        for (const l of languages()) d.addOption(l.code, l.name);
        d.setValue(s.translateTarget).onChange(async (v) => {
          if (!isLanguage(v)) return;
          s.translateTarget = v;
          await this.save();
        });
      });
    new Setting(containerEl).setName('Sent to Google').setDesc(SENT_TO_GOOGLE);
    new Setting(containerEl)
      .setName('Google Cloud key')
      .setDesc(GOOGLE_KEY_DESC)
      .addComponent((el) =>
        new SecretComponent(this.app, el).setValue(s.googleApiKeySecret).onChange(async (id) => {
          if (!SECRET_ID.test(id)) return;
          s.googleApiKeySecret = id;
          await this.save();
        }),
      );
  }
}
