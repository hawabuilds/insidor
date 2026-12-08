/*
 * A picked picture, made small enough to send: a photo cut to a centred square, a banner
 * scaled down, both as JPEG under the member service's size limit (it refuses a photo over
 * 400 KB). Done in the browser so a 5 MB phone photo is never uploaded only to be refused.
 *
 * What breaks if changed carelessly: MAX_BYTES must stay under the service's limit
 * (services/social picture.ts), or every upload of a detailed photo fails after the person
 * has already pressed the button.
 */
const MAX_BYTES = 350_000

function load(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('That picture could not be read.'))
    img.src = dataUrl
  })
}

/** Base64 length to bytes, near enough to stay under a limit. */
const bytesOf = (dataUrl: string) => Math.ceil(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4)

async function draw(dataUrl: string, width: number, height: number, crop: 'square' | 'fit'): Promise<string> {
  const img = await load(dataUrl)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('That picture could not be read.')
  if (crop === 'square') {
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    canvas.width = canvas.height = Math.min(width, side)
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
  } else {
    const scale = Math.min(1, width / img.naturalWidth, height / img.naturalHeight)
    canvas.width = Math.round(img.naturalWidth * scale)
    canvas.height = Math.round(img.naturalHeight * scale)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  }
  for (const quality of [0.9, 0.8, 0.7, 0.55, 0.4]) {
    const out = canvas.toDataURL('image/jpeg', quality)
    if (bytesOf(out) <= MAX_BYTES) return out
  }
  throw new Error('That picture is too big. Pick a smaller one.')
}

export const squarePhoto = (dataUrl: string) => draw(dataUrl, 512, 512, 'square')
export const bannerPicture = (dataUrl: string) => draw(dataUrl, 1500, 600, 'fit')
