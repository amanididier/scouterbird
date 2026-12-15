/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SCOUTERBIRD_LOVABLE_API_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
