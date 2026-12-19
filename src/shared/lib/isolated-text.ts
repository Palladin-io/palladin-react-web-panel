const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g

/** Text from an Agent or a server without direction controls, which could make it read as another address or name. */
export function withoutBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, '')
}

/** For a sentence that interpolates such text: isolated, so it cannot reorder the words around it. */
export function isolatedText(text: string): string {
  return `\u2068${withoutBidiControls(text)}\u2069`
}
