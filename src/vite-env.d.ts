/// <reference types="vite/client" />

declare module '*?base64' {
  const data: string;
  export default data;
}

/** package.json version, set at build time. */
declare const __APP_VERSION__: string;
