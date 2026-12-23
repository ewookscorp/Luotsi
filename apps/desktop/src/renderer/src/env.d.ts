/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_APPUBOT_MOCK?: string;
  /** the web build (vite.web.config.ts): appu.bot/app in a browser */
  readonly VITE_APPUBOT_WEB?: string;
  /** the web build's version (What's new's newest) */
  readonly VITE_APPUBOT_VERSION?: string;
  /** Databuddy's public Client ID: the web build's analytics, given to the release build only */
  readonly VITE_DATABUDDY_CLIENT_ID?: string;
  /** '1' in the release workflow's builds (release.yml): the official app, as against one built from source */
  readonly VITE_APPUBOT_OFFICIAL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
