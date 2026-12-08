/*
 * A POST'S WORDS, IN ENGLISH WHEN IT WAS WRITTEN IN ANOTHER LANGUAGE: the phone app's rule
 * (mobile/src/shared/ui/Translated.tsx, the owner 2026-10-14). The English is shown in place of
 * the original, with one small grey line under it, "Translated from Portuguese · Show original".
 * A tap shows the original words and "Show translation"; another tap goes back.
 *
 * The translation is the read service's own (`translation: { text, from }` on every post it has
 * translated); the data layer puts the English in `post.text` and keeps the words as written in
 * `post.original`, so every list, search row and title elsewhere is already in English. This
 * component is only where the line and the switch belong: the card, the post's page, a narrative's
 * posts and a profile's catches.
 *
 * ★ THE LINE IS A FACT ABOUT THE WORDS, NOT ABOUT US: which language they were written in and that
 *   what is shown is a translation. A language the browser cannot name is "Translated", never a
 *   bare code.
 *
 * What breaks if changed carelessly: the tap must stop at the line. On a card the whole card opens
 * the post, and a tap meant for "Show original" that also opened it would make the original
 * unreachable from the feed.
 */
import { useState } from 'react'
import type { Post } from '@/types/domain'

let names: Intl.DisplayNames | null | undefined

/** 'pt' → 'Portuguese', in English; null when the browser cannot name it. */
function languageName(code: string | null): string | null {
  if (code === null) return null
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(['en'], { type: 'language' })
    } catch {
      names = null
    }
  }
  if (names === null) return null
  try {
    const name = names.of(code)
    return name === undefined || name === '' || name.toLowerCase() === code.toLowerCase() ? null : name
  } catch {
    return null
  }
}

export function PostText({ post, className }: { post: Post; className: string }) {
  const [original, setOriginal] = useState(false)
  const t = post.translatedFrom
  if (t === undefined || post.original === undefined) return <p className={className}>{post.text}</p>
  const language = languageName(t)
  const said = language === null ? 'Translated' : `Translated from ${language}`
  return (
    <div className="flex flex-col gap-1.5">
      <p className={className}>{original ? post.original : post.text}</p>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOriginal((o) => !o)
        }}
        className="self-start text-12 leading-4 text-fg-4 transition-colors hover:text-fg-2"
      >
        {original ? 'Show translation' : `${said} · Show original`}
      </button>
    </div>
  )
}
