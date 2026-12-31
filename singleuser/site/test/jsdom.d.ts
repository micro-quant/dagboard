// jsdom's API, as the gallery's test uses it for a page of its own: the package has no types of its own.
declare module 'jsdom' {
  export type DOMWindow = Window & typeof globalThis;

  export interface ConstructorOptions {
    url?: string;
  }

  export class JSDOM {
    constructor(html?: string, options?: ConstructorOptions);
    readonly window: DOMWindow;
  }
}
