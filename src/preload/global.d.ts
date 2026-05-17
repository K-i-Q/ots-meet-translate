import type { OtsMeetTranslateBridge } from "./index";

declare global {
  interface Window {
    otsMeetTranslate: OtsMeetTranslateBridge;
  }
}

export {};
