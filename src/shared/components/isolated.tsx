import { withoutBidiControls } from '../lib/isolated-text'

/** Agent or server text, isolated from the text around it and without direction controls. */
export function Isolated({ text }: { text: string }) {
  return <bdi>{withoutBidiControls(text)}</bdi>
}
