/** Values the build puts in (electron-vite reads `MAIN_VITE_*` from the environment): set by the Release workflow only. */
interface ImportMetaEnv {
  /** Databuddy's public Client ID: our releases send usage analytics, builds from a clone don't */
  readonly MAIN_VITE_DATABUDDY_CLIENT_ID?: string;
}
