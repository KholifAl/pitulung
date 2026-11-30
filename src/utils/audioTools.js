import JSZip from 'jszip'
import { Mp3Encoder } from '@breezystack/lamejs'
import { parseM4aFile, streamConvertM4aToMp3Blob } from './m4aTools'

export const DEFAULT_SPLIT_MINUTES = 20
export const DEFAULT_OUTPUT_FORMAT = 'mp3'
export const MAX_SPECTRUM_DECODE_BYTES = 45 * 1024 * 1024 // 45 MB
export const MAX_SPECTRUM_DECODE_SECONDS = 45 * 60 // 45 minutes
export const MAX_FULL_DECODE_SECONDS = 75 * 60 // 75 minutes (~1.5 GB stereo PCM limit)

export const AUDIO_OUTPUT_FORMATS = [
  {
    id: 'mp3',
    labelId: 'MP3',
    labelEn: 'MP3',
    ext: 'mp3',
    mime: 'audio/mpeg',
    kbps: 192,
  },
  {
    id: 'wav',
    labelId: 'WAV',
    labelEn: 'WAV',
    ext: 'wav',
    mime: 'audio/wav',
  },
  {
    id: 'm4a',
    labelId: 'M4A',
    labelEn: 'M4A',
    ext: 'm4a',
    mime: 'audio/mp4',
    requiresM4aInput: true,
  },
]

export function isWavFile(file) {
  if (!file) return false
  const name = (file.name || '').toLowerCase()
  return (
    name.endsWith('.wav') ||
    file.type === 'audio/wav' ||
    file.type === 'audio/x-wav'
  )
}

export function isM4aFile(file) {
  if (!file) return false
  const name = (file.name || '').toLowerCase()
  return (
    name.endsWith('.m4a') ||
    name.endsWith('.mp4') ||
    file.type === 'audio/mp4' ||
    file.type === 'audio/x-m4a' ||
    file.type === 'audio/m4a'
  )
}

export function isMp3File(file) {
  if (!file) return false
  const name = (file.name || '').toLowerCase()
  return (
    name.endsWith('.mp3') ||
    file.type === 'audio/mpeg' ||
    file.type === 'audio/mp3'
  )
}

export function getAvailableOutputFormats(isM4aInput = false) {
  return AUDIO_OUTPUT_FORMATS.filter((fmt) => !fmt.requiresM4aInput || isM4aInput)
}

export function getAudioOutputFormatMeta(formatId = DEFAULT_OUTPUT_FORMAT) {
  return (
    AUDIO_OUTPUT_FORMATS.find((item) => item.id === formatId) ||
    AUDIO_OUTPUT_FORMATS[0]
  )
}

export function resolveOutputAudioParams(sourceSampleRate = 44100, sourceChannels = 2, formatId = 'wav-original') {
  if (formatId === 'wav-compact') {
    return {
      sampleRate: Math.min(sourceSampleRate, 22050),
      numberOfChannels: 1,
    }
  }
  if (formatId === 'wav-voice') {
    return {
      sampleRate: Math.min(sourceSampleRate, 16000),
      numberOfChannels: 1,
    }
  }
  return {
    sampleRate: sourceSampleRate,
    numberOfChannels: sourceChannels,
  }
}

const SUPPORTED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.flac',
  '.opus',
  '.webm',
  '.wma',
  '.mp4',
]

export function isSupportedAudioFile(file) {
  if (!file) return false
  if (file.type && file.type.startsWith('audio/')) return true
  const lowerName = (file.name || '').toLowerCase()
  return SUPPORTED_AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
}

export function formatAudioDuration(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatAudioHourMinute(totalSeconds) {
  const totalMinutes = Math.max(0, Math.round((Number(totalSeconds) || 0) / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}.${String(minutes).padStart(2, '0')}`
}

export function formatMinutesLabel(minutesValue, isEn = false) {
  const mins = Number(minutesValue)
  if (!Number.isFinite(mins) || mins <= 0) return isEn ? '0 min' : '0 menit'
  const totalSec = Math.round(mins * 60)
  const wholeMin = Math.floor(totalSec / 60)
  const remSec = totalSec % 60

  if (remSec === 0) {
    return isEn
      ? `${wholeMin} ${wholeMin === 1 ? 'min' : 'mins'}`
      : `${wholeMin} menit`
  }
  if (wholeMin === 0) {
    return isEn ? `${remSec} sec` : `${remSec} detik`
  }
  return isEn ? `${wholeMin}m ${remSec}s` : `${wholeMin} mnt ${remSec} dtk`
}

export function getAudioBaseName(filename = 'audio') {
  return String(filename).replace(/\.[^/.]+$/, '') || 'audio'
}

const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
const MPEG2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
const SAMPLE_RATES_BY_VERSION = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
}

export function parseMp3Frames(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer)
  const len = bytes.length
  let offset = 0

  // Skip leading ID3v2 tag if present
  if (len >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f)
    const hasFooter = (bytes[5] & 0x10) !== 0
    offset = 10 + tagSize + (hasFooter ? 10 : 0)
  }

  const frames = []
  let totalDuration = 0
  let firstSampleRate = 44100
  let bitrateSum = 0

  while (offset + 4 <= len) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1
      continue
    }

    const b1 = bytes[offset + 1]
    const b2 = bytes[offset + 2]
    const versionBits = (b1 >> 3) & 0x03
    const layerBits = (b1 >> 1) & 0x03
    const bitrateIdx = (b2 >> 4) & 0x0f
    const sampleRateIdx = (b2 >> 2) & 0x03
    const padding = (b2 >> 1) & 0x01

    if (
      versionBits === 1 ||
      layerBits !== 1 ||
      bitrateIdx === 0 ||
      bitrateIdx === 15 ||
      sampleRateIdx === 3
    ) {
      offset += 1
      continue
    }

    const bitrateKbps =
      versionBits === 3 ? MPEG1_L3_BITRATES[bitrateIdx] : MPEG2_L3_BITRATES[bitrateIdx]
    const sampleRate = SAMPLE_RATES_BY_VERSION[versionBits]?.[sampleRateIdx]
    if (!bitrateKbps || !sampleRate) {
      offset += 1
      continue
    }

    const samplesPerFrame = versionBits === 3 ? 1152 : 576
    const frameLength = Math.floor(((samplesPerFrame / 8) * (bitrateKbps * 1000)) / sampleRate) + padding
    if (frameLength < 4 || offset + frameLength > len) {
      break
    }

    // Skip Xing / Info VBR metadata frame if it is the very first frame
    if (frames.length === 0 && frameLength >= 40) {
      const scanEnd = Math.min(offset + frameLength - 4, offset + 48)
      let isVbrHeader = false
      for (let p = offset + 4; p <= scanEnd; p += 1) {
        const tag =
          String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3])
        if (tag === 'Xing' || tag === 'Info') {
          isVbrHeader = true
          break
        }
      }
      if (isVbrHeader) {
        offset += frameLength
        continue
      }
    }

    const frameDuration = samplesPerFrame / sampleRate
    if (frames.length === 0) firstSampleRate = sampleRate

    frames.push({
      offset,
      length: frameLength,
      startTime: totalDuration,
      endTime: totalDuration + frameDuration,
    })

    totalDuration += frameDuration
    bitrateSum += bitrateKbps
    offset += frameLength
  }

  return {
    frames,
    totalDuration,
    sampleRate: firstSampleRate,
    averageBitrateKbps: frames.length > 0 ? Math.round(bitrateSum / frames.length) : 192,
  }
}

/**
 * Generate a lightweight visual envelope for long/large audio files without decoding
 * gigabytes of PCM into RAM.
 */
export function buildLightweightTimelinePeaks(barCount = 120) {
  const peaks = new Array(barCount)
  for (let i = 0; i < barCount; i += 1) {
    const t = i / barCount
    const wave =
      0.42 +
      0.24 * Math.sin(t * Math.PI * 12) +
      0.14 * Math.cos(t * Math.PI * 29) +
      0.08 * Math.sin(t * Math.PI * 53)
    peaks[i] = Math.max(0.16, Math.min(0.92, wave))
  }
  return peaks
}

export async function parseWavFileHeader(file) {
  const headerSlice = file.slice(0, Math.min(file.size, 8192))
  const buf = await headerSlice.arrayBuffer()
  const view = new DataView(buf)
  if (buf.byteLength < 44) return null

  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))
  if (riff !== 'RIFF' || wave !== 'WAVE') return null

  let offset = 12
  let sampleRate = 44100
  let numChannels = 2
  let bitsPerSample = 16
  let dataOffset = 44
  let dataSize = Math.max(0, file.size - 44)

  while (offset + 8 <= buf.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    )
    const chunkSize = view.getUint32(offset + 4, true)
    if (chunkId === 'fmt ' && offset + 24 <= buf.byteLength) {
      numChannels = view.getUint16(offset + 10, true)
      sampleRate = view.getUint32(offset + 12, true)
      bitsPerSample = view.getUint16(offset + 22, true)
    } else if (chunkId === 'data') {
      dataOffset = offset + 8
      dataSize = Math.min(chunkSize, Math.max(0, file.size - dataOffset))
      break
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }

  const bytesPerSecond = Math.max(1, sampleRate * numChannels * (bitsPerSample / 8))
  const duration = dataSize / bytesPerSecond

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    dataOffset,
    dataSize,
    bytesPerSecond,
    duration,
  }
}

export async function convertAudioFileToMp3File(
  file,
  { audioBuffer = null, wavMeta = null, m4aMeta = null, kbps = 192, onProgress = null } = {}
) {
  const targetName = `${getAudioBaseName(file.name)}.mp3`

  // Fast streaming path for M4A files via WebCodecs AudioDecoder (<40MB RAM even for 5-hour files)
  if (m4aMeta && typeof window.AudioDecoder !== 'undefined') {
    const mp3Blob = await streamConvertM4aToMp3Blob(
      file,
      m4aMeta,
      0,
      m4aMeta.sampleCount,
      kbps,
      onProgress
    )
    return new File([mp3Blob], targetName, { type: 'audio/mpeg' })
  }

  // Fast streaming path for WAV files (handles multi-hour WAV without full RAM decode)
  if (wavMeta && wavMeta.bitsPerSample === 16) {
    const numChannels = Math.min(2, wavMeta.numChannels)
    const sampleRate = wavMeta.sampleRate
    const encoder = new Mp3Encoder(numChannels, sampleRate, kbps)
    const mp3Chunks = []
    const srcChannels = wavMeta.numChannels
    const bytesPerFrame = srcChannels * 2
    const chunkFrames = 1152 * 400 // ~10.4 seconds per chunk at 44.1kHz
    const chunkBytes = chunkFrames * bytesPerFrame

    let offset = wavMeta.dataOffset
    const dataEnd = wavMeta.dataOffset + wavMeta.dataSize

    while (offset < dataEnd) {
      const sliceEnd = Math.min(dataEnd, offset + chunkBytes)
      const sliceBuf = await file.slice(offset, sliceEnd).arrayBuffer()
      const view = new DataView(sliceBuf)
      const frameCount = Math.floor(sliceBuf.byteLength / bytesPerFrame)

      const left = new Int16Array(frameCount)
      const right = numChannels > 1 ? new Int16Array(frameCount) : null

      for (let i = 0; i < frameCount; i += 1) {
        const base = i * bytesPerFrame
        left[i] = view.getInt16(base, true)
        if (right) {
          right[i] = view.getInt16(base + 2, true)
        }
      }

      const encoded = right ? encoder.encodeBuffer(left, right) : encoder.encodeBuffer(left)
      if (encoded.length > 0) {
        mp3Chunks.push(encoded)
      }

      offset = sliceEnd
      if (typeof onProgress === 'function') {
        const pct = Math.min(99, Math.round(((offset - wavMeta.dataOffset) / Math.max(1, wavMeta.dataSize)) * 100))
        onProgress(pct)
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    const tail = encoder.flush()
    if (tail.length > 0) mp3Chunks.push(tail)
    const blob = new Blob(mp3Chunks, { type: 'audio/mpeg' })
    return new File([blob], targetName, { type: 'audio/mpeg' })
  }

  const bufferToUse = audioBuffer || (await decodeAudioFile(file))
  const mp3Blob = await encodeAudioBufferSliceToMp3Blob(
    bufferToUse,
    0,
    bufferToUse.duration,
    kbps
  )
  return new File([mp3Blob], targetName, { type: 'audio/mpeg' })
}

export async function splitWavFileByBytes(file, wavMeta, baseName, splitMinutes, onProgress) {
  const splitDurationSec = Math.max(1, Number(splitMinutes) * 60)
  const blockAlign = Math.max(1, wavMeta.numChannels * (wavMeta.bitsPerSample / 8))
  const plan = buildAudioSplitPlan(
    wavMeta.duration,
    splitDurationSec,
    wavMeta.sampleRate,
    wavMeta.numChannels,
    'wav'
  )

  const safeBase = getAudioBaseName(baseName)
  const padLen = String(plan.length).length
  const files = []

  for (let i = 0; i < plan.length; i += 1) {
    const seg = plan[i]
    if (typeof onProgress === 'function') {
      onProgress(i + 1, plan.length)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    const rawStart = Math.floor(seg.startTime * wavMeta.bytesPerSecond)
    const rawEnd = Math.floor(seg.endTime * wavMeta.bytesPerSecond)
    const alignedStart = rawStart - (rawStart % blockAlign)
    const alignedEnd = Math.min(wavMeta.dataSize, rawEnd - (rawEnd % blockAlign))
    const dataLen = Math.max(0, alignedEnd - alignedStart)

    const headerBuf = new ArrayBuffer(44)
    const view = new DataView(headerBuf)
    writeAsciiString(view, 0, 'RIFF')
    view.setUint32(4, 36 + dataLen, true)
    writeAsciiString(view, 8, 'WAVE')
    writeAsciiString(view, 12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, wavMeta.numChannels, true)
    view.setUint32(24, wavMeta.sampleRate, true)
    view.setUint32(28, wavMeta.sampleRate * blockAlign, true)
    view.setUint16(32, blockAlign, true)
    view.setUint16(34, wavMeta.bitsPerSample, true)
    writeAsciiString(view, 36, 'data')
    view.setUint32(40, dataLen, true)

    const audioSlice = file.slice(wavMeta.dataOffset + alignedStart, wavMeta.dataOffset + alignedEnd)
    const blob = new Blob([headerBuf, audioSlice], { type: 'audio/wav' })
    const partLabel = String(seg.index).padStart(Math.max(2, padLen), '0')
    const fileName = `${safeBase}-part-${partLabel}.wav`
    const url = URL.createObjectURL(blob)

    files.push({
      index: seg.index,
      fileName,
      mime: 'audio/wav',
      blob,
      url,
      size: blob.size,
      startTime: seg.startTime,
      endTime: seg.endTime,
      duration: seg.duration,
    })
  }

  let zipBlob = null
  if (files.length > 1) {
    const zip = new JSZip()
    files.forEach((item) => {
      zip.file(item.fileName, item.blob)
    })
    zipBlob = await zip.generateAsync({ type: 'blob' })
  }

  return {
    files,
    zipBlob,
    zipFileName: `${safeBase}-split-${files.length}-parts.zip`,
  }
}

export async function readAudioMetadataFast(file) {
  const objectUrl = URL.createObjectURL(file)

  if (isM4aFile(file)) {
    try {
      const m4aMeta = await parseM4aFile(file)
      if (m4aMeta && m4aMeta.totalDuration > 0) {
        const avgBitrateKbps = Math.max(
          32,
          Math.round((file.size * 8) / (m4aMeta.totalDuration * 1000))
        )
        return {
          isMp3: false,
          isWav: false,
          isM4a: true,
          m4aMeta,
          wavMeta: null,
          arrayBuffer: null,
          parsedMp3: null,
          duration: m4aMeta.totalDuration,
          sampleRate: m4aMeta.sampleRate,
          numberOfChannels: m4aMeta.numberOfChannels,
          averageBitrateKbps: avgBitrateKbps,
          objectUrl,
        }
      }
    } catch {
      // Fallback to HTMLAudioElement metadata below
    }
  }

  if (isWavFile(file)) {
    const wavMeta = await parseWavFileHeader(file)
    if (wavMeta && wavMeta.duration > 0) {
      return {
        isMp3: false,
        isWav: true,
        wavMeta,
        arrayBuffer: null,
        parsedMp3: null,
        duration: wavMeta.duration,
        sampleRate: wavMeta.sampleRate,
        numberOfChannels: wavMeta.numChannels,
        averageBitrateKbps: 192,
        objectUrl,
      }
    }
  }

  if (isMp3File(file)) {
    const arrayBuffer = await file.arrayBuffer()
    const parsedMp3 = parseMp3Frames(arrayBuffer)
    if (parsedMp3.frames.length > 0 && parsedMp3.totalDuration > 0) {
      return {
        isMp3: true,
        arrayBuffer,
        parsedMp3,
        duration: parsedMp3.totalDuration,
        sampleRate: parsedMp3.sampleRate,
        numberOfChannels: 2,
        averageBitrateKbps: parsedMp3.averageBitrateKbps,
        objectUrl,
      }
    }
  }

  const duration = await new Promise((resolve, reject) => {
    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    const cleanup = () => {
      audio.removeAttribute('src')
      audio.load()
    }
    audio.onloadedmetadata = () => {
      const dur = Number(audio.duration)
      cleanup()
      if (Number.isFinite(dur) && dur > 0) {
        resolve(dur)
      } else {
        reject(new Error('Tidak dapat membaca durasi berkas audio.'))
      }
    }
    audio.onerror = () => {
      cleanup()
      reject(new Error('Berkas audio tidak dapat diputar atau format tidak didukung.'))
    }
    audio.src = objectUrl
  })

  return {
    isMp3: false,
    arrayBuffer: null,
    parsedMp3: null,
    duration,
    sampleRate: 44100,
    numberOfChannels: 2,
    averageBitrateKbps: 192,
    objectUrl,
  }
}

export async function decodeAudioFile(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) {
    throw new Error('Browser ini tidak mendukung Web Audio API.')
  }

  const arrayBuffer = await file.arrayBuffer()
  const audioCtx = new AudioCtx()

  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
    return audioBuffer
  } catch {
    throw new Error(
      'Berkas audio tidak dapat didekode. Pastikan formatnya valid (MP3, WAV, OGG, M4A, AAC, FLAC, atau WEBM).'
    )
  } finally {
    if (typeof audioCtx.close === 'function') {
      audioCtx.close().catch(() => {})
    }
  }
}

/**
 * Extract normalized amplitude peaks (0..1) from an AudioBuffer for spectrum/waveform rendering.
 */
export function extractAudioSpectrumPeaks(audioBuffer, barCount = 140) {
  if (!audioBuffer || audioBuffer.length === 0) return []

  const channels = audioBuffer.numberOfChannels
  const totalSamples = audioBuffer.length
  const safeBars = Math.max(24, Math.min(barCount, totalSamples))
  const samplesPerBar = totalSamples / safeBars
  const peaks = new Array(safeBars).fill(0)

  const channelDataList = []
  for (let c = 0; c < channels; c += 1) {
    channelDataList.push(audioBuffer.getChannelData(c))
  }

  let globalMax = 0
  for (let i = 0; i < safeBars; i += 1) {
    const start = Math.floor(i * samplesPerBar)
    const end = Math.min(totalSamples, Math.floor((i + 1) * samplesPerBar))
    const span = Math.max(1, end - start)
    // Sample stride keeps peak computation fast even on multi-hour podcasts
    const stride = Math.max(1, Math.floor(span / 48))

    let sumSquares = 0
    let maxAbs = 0
    let count = 0

    for (let s = start; s < end; s += stride) {
      let mono = 0
      for (let c = 0; c < channels; c += 1) {
        mono += channelDataList[c][s]
      }
      mono /= channels
      const absVal = Math.abs(mono)
      if (absVal > maxAbs) maxAbs = absVal
      sumSquares += mono * mono
      count += 1
    }

    const rms = count > 0 ? Math.sqrt(sumSquares / count) : 0
    const blended = maxAbs * 0.55 + rms * 0.45
    peaks[i] = blended
    if (blended > globalMax) globalMax = blended
  }

  if (globalMax <= 0) {
    return peaks.map(() => 0.08)
  }

  return peaks.map((p) => Math.max(0.06, Math.min(1, p / globalMax)))
}

export function estimateWavSegmentSizeBytes(durationSec, sampleRate, numberOfChannels) {
  const safeDuration = Math.max(0, Number(durationSec) || 0)
  const samples = Math.floor(safeDuration * sampleRate)
  return 44 + samples * numberOfChannels * 2
}

export function buildAudioSplitPlan(
  totalDurationSec,
  splitDurationSec,
  sampleRate = 44100,
  numberOfChannels = 2,
  outputFormatId = DEFAULT_OUTPUT_FORMAT,
  sourceBitrateKbps = 192
) {
  const safeTotal = Math.max(0, Number(totalDurationSec) || 0)
  const safeChunk = Math.max(1, Number(splitDurationSec) || DEFAULT_SPLIT_MINUTES * 60)

  if (safeTotal <= 0) return []

  const formatMeta = getAudioOutputFormatMeta(outputFormatId)
  const outParams = resolveOutputAudioParams(sampleRate, numberOfChannels, outputFormatId)
  const segments = []
  let start = 0
  let index = 1

  while (start < safeTotal - 0.05) {
    const end = Math.min(safeTotal, start + safeChunk)
    const duration = Math.max(0, end - start)
    const mp3Kbps = formatMeta.id === 'mp3' ? (sourceBitrateKbps || 192) : (formatMeta.kbps || 192)
    const estimatedBytes =
      formatMeta.ext === 'mp3'
        ? Math.round((duration * mp3Kbps * 1000) / 8)
        : formatMeta.ext === 'm4a'
          ? Math.round((duration * (sourceBitrateKbps || 128) * 1000) / 8)
          : estimateWavSegmentSizeBytes(duration, outParams.sampleRate, outParams.numberOfChannels)
    segments.push({
      index,
      startTime: start,
      endTime: end,
      duration,
      estimatedBytes,
    })
    start = end
    index += 1
  }

  return segments
}

function writeAsciiString(view, offset, str) {
  for (let i = 0; i < str.length; i += 1) {
    view.setUint8(offset + i, str.charCodeAt(i))
  }
}

export function encodeAudioBufferSliceToWavBlob(
  audioBuffer,
  startTimeSec,
  endTimeSec,
  outputFormatId = 'wav-original'
) {
  const srcRate = audioBuffer.sampleRate
  const srcChannels = audioBuffer.numberOfChannels
  const { sampleRate: targetRate, numberOfChannels: targetChannels } = resolveOutputAudioParams(
    srcRate,
    srcChannels,
    outputFormatId
  )

  const startSample = Math.max(0, Math.floor(startTimeSec * srcRate))
  const endSample = Math.min(audioBuffer.length, Math.floor(endTimeSec * srcRate))
  const srcFrameCount = Math.max(1, endSample - startSample)
  const ratio = srcRate / targetRate
  const targetFrameCount = Math.max(1, Math.floor(srcFrameCount / ratio))

  const bytesPerSample = 2 // 16-bit PCM
  const blockAlign = targetChannels * bytesPerSample
  const dataByteLength = targetFrameCount * blockAlign
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  writeAsciiString(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataByteLength, true)
  writeAsciiString(view, 8, 'WAVE')
  writeAsciiString(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, targetChannels, true)
  view.setUint32(24, targetRate, true)
  view.setUint32(28, targetRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true) // bits per sample
  writeAsciiString(view, 36, 'data')
  view.setUint32(40, dataByteLength, true)

  const channels = []
  for (let c = 0; c < srcChannels; c += 1) {
    channels.push(audioBuffer.getChannelData(c))
  }

  let offset = 44
  const needsResample = ratio !== 1
  const mixToMono = targetChannels === 1 && srcChannels > 1

  for (let i = 0; i < targetFrameCount; i += 1) {
    const srcPos = startSample + (needsResample ? i * ratio : i)
    const idx0 = Math.min(endSample - 1, Math.floor(srcPos))
    const idx1 = Math.min(endSample - 1, idx0 + 1)
    const frac = srcPos - idx0

    if (mixToMono) {
      let monoSum = 0
      for (let c = 0; c < srcChannels; c += 1) {
        const s0 = channels[c][idx0] || 0
        const s1 = channels[c][idx1] || 0
        monoSum += s0 + (s1 - s0) * frac
      }
      const sample = Math.max(-1, Math.min(1, monoSum / srcChannels))
      const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff
      view.setInt16(offset, int16, true)
      offset += 2
    } else {
      for (let c = 0; c < targetChannels; c += 1) {
        const ch = channels[Math.min(c, srcChannels - 1)]
        const s0 = ch[idx0] || 0
        const s1 = ch[idx1] || 0
        const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac))
        const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff
        view.setInt16(offset, int16, true)
        offset += 2
      }
    }
  }

  return new Blob([buffer], { type: 'audio/wav' })
}

export async function encodeAudioBufferSliceToMp3Blob(
  audioBuffer,
  startTimeSec,
  endTimeSec,
  kbps = 192
) {
  const sampleRate = audioBuffer.sampleRate
  const numChannels = Math.min(2, audioBuffer.numberOfChannels)
  const startSample = Math.max(0, Math.floor(startTimeSec * sampleRate))
  const endSample = Math.min(audioBuffer.length, Math.floor(endTimeSec * sampleRate))
  const totalFrames = Math.max(1, endSample - startSample)

  const leftFloat = audioBuffer.getChannelData(0)
  const rightFloat = numChannels > 1 ? audioBuffer.getChannelData(1) : null

  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps)
  const mp3Chunks = []
  const blockSize = 1152
  const leftBlock = new Int16Array(blockSize)
  const rightBlock = rightFloat ? new Int16Array(blockSize) : null

  let frameOffset = 0
  let blockCounter = 0

  while (frameOffset < totalFrames) {
    const count = Math.min(blockSize, totalFrames - frameOffset)
    const lSlice = count === blockSize ? leftBlock : new Int16Array(count)
    const rSlice = rightBlock ? (count === blockSize ? rightBlock : new Int16Array(count)) : null

    for (let i = 0; i < count; i += 1) {
      const idx = startSample + frameOffset + i
      const lSample = Math.max(-1, Math.min(1, leftFloat[idx] || 0))
      lSlice[i] = lSample < 0 ? lSample * 0x8000 : lSample * 0x7fff

      if (rSlice && rightFloat) {
        const rSample = Math.max(-1, Math.min(1, rightFloat[idx] || 0))
        rSlice[i] = rSample < 0 ? rSample * 0x8000 : rSample * 0x7fff
      }
    }

    const encoded = rSlice
      ? encoder.encodeBuffer(lSlice, rSlice)
      : encoder.encodeBuffer(lSlice)
    if (encoded.length > 0) {
      mp3Chunks.push(encoded)
    }

    frameOffset += count
    blockCounter += 1
    if (blockCounter % 1500 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  const tail = encoder.flush()
  if (tail.length > 0) {
    mp3Chunks.push(tail)
  }

  return new Blob(mp3Chunks, { type: 'audio/mpeg' })
}

export async function splitMp3BufferByFrames(
  arrayBuffer,
  parsedMp3,
  baseName,
  splitMinutes,
  onProgress
) {
  const frames = parsedMp3?.frames || []
  if (frames.length === 0) {
    throw new Error('Frame MP3 tidak ditemukan pada berkas ini.')
  }

  const splitDurationSec = Math.max(1, Number(splitMinutes) * 60)
  const chunks = []
  let chunkStartIdx = 0

  for (let i = 0; i < frames.length; i += 1) {
    const startFrame = frames[chunkStartIdx]
    const currFrame = frames[i]
    const isLast = i === frames.length - 1
    const elapsed = currFrame.endTime - startFrame.startTime

    if (elapsed >= splitDurationSec || isLast) {
      chunks.push({
        index: chunks.length + 1,
        startByte: startFrame.offset,
        endByte: currFrame.offset + currFrame.length,
        startTime: startFrame.startTime,
        endTime: currFrame.endTime,
        duration: currFrame.endTime - startFrame.startTime,
      })
      chunkStartIdx = i + 1
    }
  }

  const safeBase = getAudioBaseName(baseName)
  const padLen = String(chunks.length).length
  const files = []

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]
    if (typeof onProgress === 'function') {
      onProgress(i + 1, chunks.length)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    const sliced = arrayBuffer.slice(chunk.startByte, chunk.endByte)
    const blob = new Blob([sliced], { type: 'audio/mpeg' })
    const partLabel = String(chunk.index).padStart(Math.max(2, padLen), '0')
    const fileName = `${safeBase}-part-${partLabel}.mp3`
    const url = URL.createObjectURL(blob)

    files.push({
      index: chunk.index,
      fileName,
      mime: 'audio/mpeg',
      blob,
      url,
      size: blob.size,
      startTime: chunk.startTime,
      endTime: chunk.endTime,
      duration: chunk.duration,
    })
  }

  let zipBlob = null
  if (files.length > 1) {
    const zip = new JSZip()
    files.forEach((item) => {
      zip.file(item.fileName, item.blob)
    })
    zipBlob = await zip.generateAsync({ type: 'blob' })
  }

  return {
    files,
    zipBlob,
    zipFileName: `${safeBase}-split-${files.length}-parts.zip`,
  }
}

export async function splitAudioBufferToFiles(
  audioBuffer,
  baseName,
  splitMinutes,
  onProgress,
  outputFormatId = DEFAULT_OUTPUT_FORMAT
) {
  const formatMeta = getAudioOutputFormatMeta(outputFormatId)
  const splitDurationSec = Math.max(1, Number(splitMinutes) * 60)
  const plan = buildAudioSplitPlan(
    audioBuffer.duration,
    splitDurationSec,
    audioBuffer.sampleRate,
    audioBuffer.numberOfChannels,
    outputFormatId
  )

  const safeBase = getAudioBaseName(baseName)
  const padLen = String(plan.length).length
  const files = []

  for (let i = 0; i < plan.length; i += 1) {
    const seg = plan[i]
    if (typeof onProgress === 'function') {
      onProgress(i + 1, plan.length)
    }
    // Yield to browser event loop between chunks so progress UI updates smoothly
    await new Promise((resolve) => setTimeout(resolve, 0))

    const blob =
      formatMeta.ext === 'mp3'
        ? await encodeAudioBufferSliceToMp3Blob(
            audioBuffer,
            seg.startTime,
            seg.endTime,
            formatMeta.kbps || 192
          )
        : encodeAudioBufferSliceToWavBlob(
            audioBuffer,
            seg.startTime,
            seg.endTime,
            outputFormatId
          )

    const partLabel = String(seg.index).padStart(Math.max(2, padLen), '0')
    const fileName = `${safeBase}-part-${partLabel}.${formatMeta.ext}`
    const url = URL.createObjectURL(blob)

    files.push({
      index: seg.index,
      fileName,
      mime: formatMeta.mime,
      blob,
      url,
      size: blob.size,
      startTime: seg.startTime,
      endTime: seg.endTime,
      duration: seg.duration,
    })
  }

  let zipBlob = null
  if (files.length > 1) {
    const zip = new JSZip()
    files.forEach((item) => {
      zip.file(item.fileName, item.blob)
    })
    zipBlob = await zip.generateAsync({ type: 'blob' })
  }

  return {
    files,
    zipBlob,
    zipFileName: `${safeBase}-split-${files.length}-parts.zip`,
  }
}
