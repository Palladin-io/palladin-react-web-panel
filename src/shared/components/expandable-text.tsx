import { useClampedText, type ClampLines } from '../hooks/use-clamped-text'

export interface ExpandableTextProps {
  /** Rendered as plain text, keeping its line breaks. */
  text: string
  lines: ClampLines
  className?: string
}

/** Text clamped to its first lines, with the toggle under it. */
export function ExpandableText({ text, lines, className = '' }: ExpandableTextProps) {
  const { attach, className: clampClassName, toggle } = useClampedText(text, lines)
  return <>
    <div ref={attach} className={`whitespace-pre-wrap break-words ${className} ${clampClassName}`}>{text}</div>
    {toggle}
  </>
}
