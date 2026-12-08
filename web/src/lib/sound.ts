let audioCtx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!audioCtx) audioCtx = new Ctx()
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
  return audioCtx
}

export type SoundKind = 'fill' | 'sell' | 'alert' | 'click'

export function playSound(kind: SoundKind) {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const now = ctx.currentTime
    const playTone = (freq: number, start: number, dur: number, gainPeak: number, type: OscillatorType = 'sine') => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, start)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + dur + 0.02)
    }

    if (kind === 'fill') {
      playTone(587.33, now, 0.12, 0.05, 'triangle') // D5
      playTone(880, now + 0.065, 0.2, 0.06, 'sine') // A5
    } else if (kind === 'sell') {
      playTone(783.99, now, 0.1, 0.05, 'triangle') // G5
      playTone(1046.5, now + 0.06, 0.22, 0.06, 'sine') // C6
    } else if (kind === 'alert') {
      playTone(659.25, now, 0.11, 0.055, 'sine') // E5
      playTone(987.77, now + 0.08, 0.18, 0.055, 'sine') // B5
    } else {
      playTone(520, now, 0.06, 0.035, 'sine')
    }
  } catch {
  }
}
