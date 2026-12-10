/*
 * SAVING A FILE THE TRADER MADE (a share card or video) the way their device saves things.
 *
 * On an iPhone or iPad a download link does not save: Safari opens the file in its own preview
 * ("Open in WhatsApp", "More…") and the trader has to dig for the save (the owner, 10 Dec 2026).
 * There, the file goes to the system share sheet instead, whose first row is "Save Video" or
 * "Save Image" into Photos, as in any app. Everywhere else (a computer, Android) a download
 * already lands where people expect it, so it stays a download.
 *
 * ★ THE FILE IS SHARED ALONE, WITH NO TEXT. Given text as well, iOS drops the "Save Video" and
 *   "Save Image" rows from the sheet, which is the whole point here.
 * ★ CALL IT INSIDE THE TAP, with the file already made. iOS only opens the sheet from a fresh tap;
 *   a wait in between (making the video, encoding a PNG) can use the tap up, and then the share is
 *   refused. That case returns 'again' so the caller can ask for one more tap rather than fall
 *   back to the preview the trader complained about.
 *
 * What breaks if changed carelessly: falling back to `download` on an iPhone brings back the
 * preview screen; adding `text` to the share hides the save rows.
 */

export type Saved = 'shared' | 'downloaded' | 'cancelled' | 'again'

const apple = (): boolean =>
  typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export async function saveFile(file: File): Promise<Saved> {
  if (apple() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (e) {
      const name = e instanceof Error ? e.name : ''
      return name === 'AbortError' ? 'cancelled' : 'again'
    }
  }
  download(file, file.name)
  return 'downloaded'
}

/** A canvas as a PNG file without waiting, so a save can still open the share sheet in the same tap. */
export function canvasFile(canvas: HTMLCanvasElement, name: string): File {
  const data = atob(canvas.toDataURL('image/png').split(',')[1])
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  return new File([bytes], name, { type: 'image/png' })
}
