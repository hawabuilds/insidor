/*
 * THE SHARE VIDEO, MADE ON THE TRADER'S OWN DEVICE: their edit, from two seconds before the drop,
 * with the card drawn over every frame and the edit's own sound. Nothing is uploaded and nothing
 * costs us per video.
 *
 * Two ways, best first:
 *  1. Frame by frame (WebCodecs): each frame of the edit is drawn with the card and encoded, then the
 *     sound is encoded and both are put in one MP4. Exact frames whatever the device's speed; this
 *     is how the owner's own $FIONA video was made (there with tools on a Mac, here in the browser).
 *  2. Where the browser has no encoder for one of them, the card is played in real time and recorded
 *     (MediaRecorder). Same picture and sound; a slow phone may drop a frame.
 *
 * ★ FULL HD AND A HIGH BITRATE. The owner's second complaint was blurry text; 1080p at 12 Mbps is
 *   what fixed it. A device that cannot encode 1080p gets 720p rather than no video.
 * ★ THE FINISHED FILE IS LISTENED TO BEFORE IT IS HANDED BACK. On the owner's iPhone (10 Dec) the
 *   frame-by-frame video came out silent: the browser said it could encode the sound, and nothing
 *   failed, yet the file played without it. So the file's sound is decoded and compared with the
 *   edit's own; if it is missing, the video is made the second way, which records what is played.
 * ★ ABOUT 13 SECONDS. Long edits are cut around the drop; the card needs the setup, the drop and
 *   three kicks, then holds still.
 *
 * What breaks if changed carelessly: video and sound timestamps both start at zero at `start`. If
 * one is offset, the card lands off the beat in the saved file even though the preview was right.
 */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { drawCard, type CardInput } from './drawCard'

export const LEAD_S = 2
export const LENGTH_S = 12.75
const FPS = 30
const FADE_S = 0.3

export type Made = { blob: Blob; type: string; width: number; height: number }

/** The part of the edit the video uses. */
export function windowOf(drop: number, duration: number): { start: number; end: number } {
  const start = Math.max(0, drop - LEAD_S)
  return { start, end: Math.min(duration, start + LENGTH_S) }
}

const loaded = (v: HTMLVideoElement) =>
  new Promise<void>((resolve, reject) => {
    if (v.readyState >= 2) return resolve()
    v.addEventListener('loadeddata', () => resolve(), { once: true })
    v.addEventListener('error', () => reject(new Error('That video could not be read.')), { once: true })
  })

const seek = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((resolve) => {
    if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return resolve()
    const done = () => resolve()
    v.addEventListener('seeked', done, { once: true })
    v.currentTime = t
  })

async function videoConfig(): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null
  for (const [codec, width, height, bitrate] of [
    ['avc1.640028', 1920, 1080, 12_000_000],
    ['avc1.4d0028', 1920, 1080, 12_000_000],
    ['avc1.42001f', 1280, 720, 8_000_000],
  ] as const) {
    const c: VideoEncoderConfig = { codec, width, height, bitrate, framerate: FPS, avc: { format: 'avc' } }
    try {
      if ((await VideoEncoder.isConfigSupported(c)).supported) return c
    } catch {
      /* next */
    }
  }
  return null
}

async function audioConfig(buf: AudioBuffer): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined') return null
  const c: AudioEncoderConfig = { codec: 'mp4a.40.2', sampleRate: buf.sampleRate, numberOfChannels: Math.min(2, buf.numberOfChannels), bitrate: 192_000 }
  try {
    return (await AudioEncoder.isConfigSupported(c)).supported ? c : null
  } catch {
    return null
  }
}

/**
 * The video. `card` is the card as it should be drawn (its `source` and `end` are filled in here);
 * `progress` is told 0..1 as frames are done.
 */
export async function makeVideo(file: Blob, buf: AudioBuffer, card: CardInput, progress: (f: number) => void, signal: AbortSignal, audio: AudioContext): Promise<Made> {
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = url
  try {
    await loaded(v)
    const { start, end } = windowOf(card.drop, v.duration || buf.duration)
    const vc = await videoConfig()
    const ac = await audioConfig(buf)
    if (vc && ac) {
      const made = await frameByFrame(v, buf, card, start, end, vc, ac, progress, signal)
      if (await hasSound(made.blob, buf, start, end, audio)) return made
      progress(0)
    }
    return await realTime(v, buf, card, start, end, progress, signal, audio)
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

async function frameByFrame(
  v: HTMLVideoElement,
  buf: AudioBuffer,
  card: CardInput,
  start: number,
  end: number,
  vc: VideoEncoderConfig,
  ac: AudioEncoderConfig,
  progress: (f: number) => void,
  signal: AbortSignal,
): Promise<Made> {
  const canvas = document.createElement('canvas')
  canvas.width = vc.width
  canvas.height = vc.height
  const x = canvas.getContext('2d')!
  const channels = ac.numberOfChannels
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: vc.width, height: vc.height, frameRate: FPS },
    audio: { codec: 'aac', sampleRate: ac.sampleRate, numberOfChannels: channels },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  })
  let failed: unknown = null
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (failed = e) })
  venc.configure(vc)
  const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, plainAudioConfig(meta)), error: (e) => (failed = e) })
  aenc.configure(ac)

  const frames = Math.round((end - start) * FPS)
  const input: CardInput = { ...card, source: v, end }
  for (let i = 0; i < frames; i++) {
    if (signal.aborted) throw new DOMException('stopped', 'AbortError')
    if (failed) throw failed
    const t = start + i / FPS
    await seek(v, t)
    drawCard(x, t, input)
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) })
    venc.encode(frame, { keyFrame: i % (FPS * 2) === 0 })
    frame.close()
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4))
    progress((i + 1) / frames)
  }

  /* the sound for the same stretch, faded out over its last moment so it does not click */
  const rate = buf.sampleRate
  const from = Math.floor(start * rate)
  const to = Math.min(buf.length, Math.floor(end * rate))
  const chunk = 1024
  const fadeFrom = to - Math.floor(FADE_S * rate)
  for (let p = from; p < to; p += chunk) {
    const n = Math.min(chunk, to - p)
    const data = new Float32Array(n * channels)
    for (let ch = 0; ch < channels; ch++) {
      const src = buf.getChannelData(Math.min(ch, buf.numberOfChannels - 1))
      for (let k = 0; k < n; k++) {
        const at = p + k
        const g = at >= fadeFrom ? Math.max(0, (to - at) / (to - fadeFrom)) : 1
        data[ch * n + k] = src[at] * g
      }
    }
    const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round(((p - from) / rate) * 1e6), data })
    aenc.encode(ad)
    ad.close()
  }
  await venc.flush()
  await aenc.flush()
  if (failed) throw failed
  muxer.finalize()
  const out = muxer.target.buffer
  return { blob: new Blob([out], { type: 'video/mp4' }), type: 'video/mp4', width: vc.width, height: vc.height }
}

/**
 * The AAC setup bytes as the muxer wants them. Chrome hands over the bare AudioSpecificConfig (two
 * bytes, `11 90`); Safari hands over the whole MPEG-4 ES descriptor that wraps it (`03 … 05 … 11 90
 * …`). Written into the file as if it were the bare config, no player can read the sound: every
 * iPhone video came out silent (the owner, 10 Dec), the sound check then sent every iPhone to the
 * real-time recorder, and those videos stuttered. So Safari's descriptor is unwrapped to its
 * DecoderSpecificInfo (tag 05).
 */
function plainAudioConfig(meta: EncodedAudioChunkMetadata | undefined): EncodedAudioChunkMetadata | undefined {
  const d = meta?.decoderConfig?.description
  if (!meta?.decoderConfig || !d) return meta
  const b = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)
  if (b[0] !== 0x03) return meta
  /* walk the descriptors: 03 ES (id 2 bytes, flags 1) → 04 DecoderConfig (13 bytes) → 05 the config */
  let i = 0
  const tag = (want: number): number => {
    if (b[i++] !== want) return -1
    let len = 0
    for (let k = 0; k < 4; k++) {
      const v = b[i++]
      len = (len << 7) | (v & 0x7f)
      if (!(v & 0x80)) break
    }
    return len
  }
  if (tag(0x03) < 0) return meta
  const flags = b[i + 2]
  i += 3
  if (flags & 0x80) i += 2
  if (flags & 0x40) i += 1 + b[i]
  if (flags & 0x20) i += 2
  if (tag(0x04) < 0) return meta
  i += 13
  const len = tag(0x05)
  if (len <= 0 || i + len > b.length) return meta
  return { ...meta, decoderConfig: { ...meta.decoderConfig, description: b.slice(i, i + len) } }
}

const loudness = (b: AudioBuffer, from: number, to: number) => {
  const d = b.getChannelData(0)
  const a = Math.max(0, Math.floor(from * b.sampleRate))
  const z = Math.min(d.length, Math.floor(to * b.sampleRate))
  let sum = 0
  for (let i = a; i < z; i++) sum += d[i] * d[i]
  return z > a ? Math.sqrt(sum / (z - a)) : 0
}

/** Whether the made file carries the edit's sound: decoded, and at least a fifth as loud. A quiet edit passes. */
async function hasSound(blob: Blob, buf: AudioBuffer, start: number, end: number, audio: AudioContext): Promise<boolean> {
  const want = loudness(buf, start, end)
  if (want < 1e-3) return true
  try {
    const got = await audio.decodeAudioData(await blob.arrayBuffer())
    return loudness(got, 0, got.duration) >= want * 0.2
  } catch {
    return false
  }
}

const RECORD_TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']

async function realTime(v: HTMLVideoElement, buf: AudioBuffer, card: CardInput, start: number, end: number, progress: (f: number) => void, signal: AbortSignal, ctx: AudioContext): Promise<Made> {
  const type = RECORD_TYPES.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t))
  if (!type) throw new Error("This browser can't make videos. Save the image instead.")
  const canvas = document.createElement('canvas')
  canvas.width = 1920
  canvas.height = 1080
  const x = canvas.getContext('2d')!
  const input: CardInput = { ...card, source: v, end }
  /* the caller's context, started in the tap: one made here, after the wait, would stay paused on an iPhone and its clock never move */
  await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))])
  if (ctx.state !== 'running') throw new Error('Tap Share again to make it with sound.')
  const dest = ctx.createMediaStreamDestination()
  const src = ctx.createBufferSource()
  src.buffer = buf
  const gain = ctx.createGain()
  src.connect(gain).connect(dest)
  const stream = new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...dest.stream.getAudioTracks()])
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 })
  const parts: Blob[] = []
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data)
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()))
  await seek(v, start)
  drawCard(x, start, input)
  rec.start(250)
  const t0 = ctx.currentTime + 0.05
  src.start(t0, start)
  gain.gain.setValueAtTime(1, t0 + (end - start) - FADE_S)
  gain.gain.linearRampToValueAtTime(0, t0 + (end - start))
  await v.play()
  await new Promise<void>((resolve) => {
    const tick = () => {
      const t = start + (ctx.currentTime - t0)
      drawCard(x, Math.max(start, t), input)
      progress(Math.min(1, (t - start) / (end - start)))
      if (t >= end || signal.aborted) resolve()
      else requestAnimationFrame(tick)
    }
    tick()
  })
  rec.stop()
  v.pause()
  src.stop()
  await stopped
  if (signal.aborted) throw new DOMException('stopped', 'AbortError')
  const base = type.split(';')[0]
  return { blob: new Blob(parts, { type: base }), type: base, width: 1920, height: 1080 }
}
