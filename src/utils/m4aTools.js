import JSZip from 'jszip'
import { Mp3Encoder } from '@breezystack/lamejs'
import { getAudioBaseName } from './audioTools'

function readBoxHeader(view, offset) {
  if (offset + 8 > view.byteLength) return null
  const size32 = view.getUint32(offset, false)
  const type = String.fromCharCode(
    view.getUint8(offset + 4),
    view.getUint8(offset + 5),
    view.getUint8(offset + 6),
    view.getUint8(offset + 7)
  )
  if (size32 === 1) {
    if (offset + 16 > view.byteLength) return null
    const hi = view.getUint32(offset + 8, false)
    const lo = view.getUint32(offset + 12, false)
    return { type, size: hi * 0x100000000 + lo, headerSize: 16 }
  }
  return { type, size: size32, headerSize: 8 }
}

function findChildBox(view, start, end, targetType) {
  let pos = start
  while (pos + 8 <= end) {
    const hdr = readBoxHeader(view, pos)
    if (!hdr || hdr.size < hdr.headerSize) break
    const boxEnd = Math.min(end, pos + hdr.size)
    if (hdr.type === targetType) {
      return { start: pos, dataStart: pos + hdr.headerSize, end: boxEnd }
    }
    pos = boxEnd
  }
  return null
}

function findAllChildBoxes(view, start, end, targetType) {
  const results = []
  let pos = start
  while (pos + 8 <= end) {
    const hdr = readBoxHeader(view, pos)
    if (!hdr || hdr.size < hdr.headerSize) break
    const boxEnd = Math.min(end, pos + hdr.size)
    if (hdr.type === targetType) {
      results.push({ start: pos, dataStart: pos + hdr.headerSize, end: boxEnd })
    }
    pos = boxEnd
  }
  return results
}

function readDescriptorLength(bytes, pos, end) {
  let length = 0
  let p = pos
  for (let i = 0; i < 4 && p < end; i += 1) {
    const b = bytes[p]
    p += 1
    length = (length << 7) | (b & 0x7f)
    if ((b & 0x80) === 0) break
  }
  return { length, nextPos: p }
}

function parseEsdsAudioSpecificConfig(esdsBytes) {
  // Skip 4-byte version/flags
  let pos = 4
  const end = esdsBytes.length
  while (pos + 2 < end) {
    const tag = esdsBytes[pos]
    const { length, nextPos } = readDescriptorLength(esdsBytes, pos + 1, end)
    if (tag === 0x03) {
      // ES_Descriptor: 2-byte ES_ID + 1-byte flags
      let inner = nextPos + 3
      const flags = esdsBytes[nextPos + 2] || 0
      if (flags & 0x80) inner += 2 // dependsOn_ES_ID
      if (flags & 0x40) {
        const urlLen = esdsBytes[inner] || 0
        inner += 1 + urlLen
      }
      if (flags & 0x20) inner += 2 // OCR_ES_Id
      pos = inner
    } else if (tag === 0x04) {
      // DecoderConfigDescriptor: 13 bytes fixed header before DecoderSpecificInfo
      pos = nextPos + 13
    } else if (tag === 0x05) {
      return esdsBytes.slice(nextPos, Math.min(end, nextPos + length))
    } else {
      pos = nextPos + length
    }
  }
  return null
}

function parseStsdAudioEntry(view, stsdBox) {
  // stsd fullbox: 4 bytes version/flags + 4 bytes entry_count
  const entryStart = stsdBox.dataStart + 8
  if (entryStart + 36 > stsdBox.end) {
    return { codec: 'mp4a.40.2', channelCount: 2, sampleRate: 44100, audioSpecificConfig: null }
  }

  const hdr = readBoxHeader(view, entryStart)
  const channelCount = view.getUint16(entryStart + 24, false) || 2
  const sampleRateFixed = view.getUint32(entryStart + 32, false)
  const sampleRate = Math.floor(sampleRateFixed / 65536) || 44100

  let audioSpecificConfig = null
  const entryEnd = hdr ? Math.min(stsdBox.end, entryStart + hdr.size) : stsdBox.end
  const esdsBox = findChildBox(view, entryStart + 36, entryEnd, 'esds')
  if (esdsBox) {
    const rawEsds = new Uint8Array(view.buffer, view.byteOffset + esdsBox.dataStart, esdsBox.end - esdsBox.dataStart)
    audioSpecificConfig = parseEsdsAudioSpecificConfig(rawEsds)
  }

  const codec = hdr?.type === 'mp4a' ? 'mp4a.40.2' : hdr?.type || 'mp4a.40.2'
  return { codec, channelCount, sampleRate, audioSpecificConfig }
}

/**
 * Scan top-level MP4/M4A boxes using file.slice() (<1MB memory) and parse audio track sample table.
 */
export async function parseM4aFile(file) {
  let pos = 0
  let moovOffset = -1
  let moovSize = 0

  while (pos + 8 <= file.size) {
    const hdrBuf = await file.slice(pos, Math.min(file.size, pos + 16)).arrayBuffer()
    const hdrView = new DataView(hdrBuf)
    const hdr = readBoxHeader(hdrView, 0)
    if (!hdr || hdr.size === 0) break

    if (hdr.type === 'moov') {
      moovOffset = pos
      moovSize = hdr.size
      break
    }
    pos += hdr.size
  }

  if (moovOffset < 0 || moovSize <= 8 || moovSize > 80 * 1024 * 1024) {
    return null
  }

  const moovBuf = await file.slice(moovOffset, moovOffset + moovSize).arrayBuffer()
  const view = new DataView(moovBuf)
  const moovDataStart = 8
  const moovEnd = moovBuf.byteLength

  const traks = findAllChildBoxes(view, moovDataStart, moovEnd, 'trak')
  for (let t = 0; t < traks.length; t += 1) {
    const trak = traks[t]
    const mdia = findChildBox(view, trak.dataStart, trak.end, 'mdia')
    if (!mdia) continue

    const hdlr = findChildBox(view, mdia.dataStart, mdia.end, 'hdlr')
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue
    const handlerType = String.fromCharCode(
      view.getUint8(hdlr.dataStart + 8),
      view.getUint8(hdlr.dataStart + 9),
      view.getUint8(hdlr.dataStart + 10),
      view.getUint8(hdlr.dataStart + 11)
    )
    if (handlerType !== 'soun') continue

    const mdhd = findChildBox(view, mdia.dataStart, mdia.end, 'mdhd')
    if (!mdhd) continue
    const mdhdVer = view.getUint8(mdhd.dataStart)
    const timescale =
      mdhdVer === 1
        ? view.getUint32(mdhd.dataStart + 20, false)
        : view.getUint32(mdhd.dataStart + 12, false)
    if (!timescale) continue

    const minf = findChildBox(view, mdia.dataStart, mdia.end, 'minf')
    if (!minf) continue
    const stbl = findChildBox(view, minf.dataStart, minf.end, 'stbl')
    if (!stbl) continue

    const stsd = findChildBox(view, stbl.dataStart, stbl.end, 'stsd')
    const stts = findChildBox(view, stbl.dataStart, stbl.end, 'stts')
    const stsc = findChildBox(view, stbl.dataStart, stbl.end, 'stsc')
    const stsz = findChildBox(view, stbl.dataStart, stbl.end, 'stsz')
    const stco = findChildBox(view, stbl.dataStart, stbl.end, 'stco')
    const co64 = findChildBox(view, stbl.dataStart, stbl.end, 'co64')

    if (!stsd || !stts || !stsc || !stsz || (!stco && !co64)) continue

    const stsdBytes = new Uint8Array(moovBuf.slice(stsd.start, stsd.end))
    const audioEntry = parseStsdAudioEntry(view, stsd)

    // Parse stsz
    const constantSampleSize = view.getUint32(stsz.dataStart + 4, false)
    const sampleCount = view.getUint32(stsz.dataStart + 8, false)
    if (!sampleCount) continue

    const sizes = new Uint32Array(sampleCount)
    if (constantSampleSize > 0) {
      sizes.fill(constantSampleSize)
    } else {
      for (let i = 0; i < sampleCount; i += 1) {
        sizes[i] = view.getUint32(stsz.dataStart + 12 + i * 4, false)
      }
    }

    // Parse stts -> durations & startTimesSec
    const sttsCount = view.getUint32(stts.dataStart + 4, false)
    const durations = new Uint32Array(sampleCount)
    const startTimesSec = new Float64Array(sampleCount)
    let sampleIdx = 0
    let tickCursor = 0
    for (let i = 0; i < sttsCount && sampleIdx < sampleCount; i += 1) {
      const count = view.getUint32(stts.dataStart + 8 + i * 8, false)
      const delta = view.getUint32(stts.dataStart + 12 + i * 8, false)
      for (let k = 0; k < count && sampleIdx < sampleCount; k += 1) {
        durations[sampleIdx] = delta
        startTimesSec[sampleIdx] = tickCursor / timescale
        tickCursor += delta
        sampleIdx += 1
      }
    }

    // Parse stco / co64 -> chunk offsets
    const chunkBox = co64 || stco
    const is64 = Boolean(co64)
    const chunkCount = view.getUint32(chunkBox.dataStart + 4, false)
    const chunkOffsets = new Float64Array(chunkCount)
    for (let i = 0; i < chunkCount; i += 1) {
      if (is64) {
        const hi = view.getUint32(chunkBox.dataStart + 8 + i * 8, false)
        const lo = view.getUint32(chunkBox.dataStart + 12 + i * 8, false)
        chunkOffsets[i] = hi * 0x100000000 + lo
      } else {
        chunkOffsets[i] = view.getUint32(chunkBox.dataStart + 8 + i * 4, false)
      }
    }

    // Parse stsc -> map chunk -> sample offsets
    const stscCount = view.getUint32(stsc.dataStart + 4, false)
    const stscEntries = []
    for (let i = 0; i < stscCount; i += 1) {
      stscEntries.push({
        firstChunk: view.getUint32(stsc.dataStart + 8 + i * 12, false),
        samplesPerChunk: view.getUint32(stsc.dataStart + 12 + i * 12, false),
      })
    }

    const offsets = new Float64Array(sampleCount)
    let sIdx = 0
    let stscIdx = 0
    for (let c = 0; c < chunkCount && sIdx < sampleCount; c += 1) {
      const chunkNum = c + 1
      while (stscIdx + 1 < stscEntries.length && chunkNum >= stscEntries[stscIdx + 1].firstChunk) {
        stscIdx += 1
      }
      const spc = stscEntries[stscIdx]?.samplesPerChunk || 1
      let byteCursor = chunkOffsets[c]
      for (let k = 0; k < spc && sIdx < sampleCount; k += 1) {
        offsets[sIdx] = byteCursor
        byteCursor += sizes[sIdx]
        sIdx += 1
      }
    }

    const totalDuration = tickCursor / timescale
    return {
      timescale,
      totalDuration,
      sampleCount,
      sampleRate: audioEntry.sampleRate,
      numberOfChannels: audioEntry.channelCount,
      codec: audioEntry.codec,
      audioSpecificConfig: audioEntry.audioSpecificConfig,
      stsdBytes,
      offsets,
      sizes,
      durations,
      startTimesSec,
    }
  }

  return null
}

function writeU32(buf, pos, val) {
  buf[pos] = (val >>> 24) & 0xff
  buf[pos + 1] = (val >>> 16) & 0xff
  buf[pos + 2] = (val >>> 8) & 0xff
  buf[pos + 3] = val & 0xff
}

function writeU16(buf, pos, val) {
  buf[pos] = (val >>> 8) & 0xff
  buf[pos + 1] = val & 0xff
}

function makeBox(type, payloadParts) {
  let payloadLen = 0
  for (let i = 0; i < payloadParts.length; i += 1) {
    payloadLen += payloadParts[i].byteLength
  }
  const out = new Uint8Array(8 + payloadLen)
  writeU32(out, 0, 8 + payloadLen)
  out[4] = type.charCodeAt(0)
  out[5] = type.charCodeAt(1)
  out[6] = type.charCodeAt(2)
  out[7] = type.charCodeAt(3)
  let offset = 8
  for (let i = 0; i < payloadParts.length; i += 1) {
    out.set(payloadParts[i], offset)
    offset += payloadParts[i].byteLength
  }
  return out
}

function buildM4aSegmentHeaderAndMoov(m4aMeta, startSample, endSample, mdatPayloadSize) {
  const ftyp = new Uint8Array([
    0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, // size 24, 'ftyp'
    0x4d, 0x34, 0x41, 0x20, // 'M4A '
    0, 0, 0, 0, // minor_version
    0x4d, 0x34, 0x41, 0x20, // 'M4A '
    0x6d, 0x70, 0x34, 0x32, // 'mp42'
  ])

  const sampleCount = endSample - startSample
  let totalTicks = 0
  const sttsRuns = []
  for (let i = startSample; i < endSample; i += 1) {
    const d = m4aMeta.durations[i]
    totalTicks += d
    if (sttsRuns.length > 0 && sttsRuns[sttsRuns.length - 1].delta === d) {
      sttsRuns[sttsRuns.length - 1].count += 1
    } else {
      sttsRuns.push({ count: 1, delta: d })
    }
  }

  const mvhdTimescale = 1000
  const mvhdDuration = Math.max(1, Math.round((totalTicks / m4aMeta.timescale) * mvhdTimescale))

  // mvhd (100 bytes payload)
  const mvhdPayload = new Uint8Array(100)
  writeU32(mvhdPayload, 12, mvhdTimescale)
  writeU32(mvhdPayload, 16, mvhdDuration)
  writeU32(mvhdPayload, 20, 0x00010000) // rate 1.0
  writeU16(mvhdPayload, 24, 0x0100) // volume 1.0
  writeU32(mvhdPayload, 36, 0x00010000)
  writeU32(mvhdPayload, 52, 0x00010000)
  writeU32(mvhdPayload, 68, 0x40000000)
  writeU32(mvhdPayload, 96, 2) // next_track_ID
  const mvhd = makeBox('mvhd', [mvhdPayload])

  // tkhd (84 bytes payload)
  const tkhdPayload = new Uint8Array(84)
  tkhdPayload[3] = 7 // flags: enabled + in_movie + in_preview
  writeU32(tkhdPayload, 12, 1) // track_ID
  writeU32(tkhdPayload, 20, mvhdDuration)
  writeU16(tkhdPayload, 36, 0x0100) // volume 1.0
  writeU32(tkhdPayload, 40, 0x00010000)
  writeU32(tkhdPayload, 56, 0x00010000)
  writeU32(tkhdPayload, 72, 0x40000000)
  const tkhd = makeBox('tkhd', [tkhdPayload])

  // mdhd (24 bytes payload)
  const mdhdPayload = new Uint8Array(24)
  writeU32(mdhdPayload, 12, m4aMeta.timescale)
  writeU32(mdhdPayload, 16, totalTicks)
  writeU16(mdhdPayload, 20, 0x55c4) // 'und'
  const mdhd = makeBox('mdhd', [mdhdPayload])

  // hdlr (25 bytes payload)
  const hdlrPayload = new Uint8Array(25)
  hdlrPayload[8] = 0x73 // 's'
  hdlrPayload[9] = 0x6f // 'o'
  hdlrPayload[10] = 0x75 // 'u'
  hdlrPayload[11] = 0x6e // 'n'
  const hdlr = makeBox('hdlr', [hdlrPayload])

  // smhd (8 bytes payload)
  const smhd = makeBox('smhd', [new Uint8Array(8)])

  // dinf -> dref -> url
  const urlBox = makeBox('url ', [new Uint8Array([0, 0, 0, 1])])
  const drefHeader = new Uint8Array(8)
  writeU32(drefHeader, 4, 1)
  const dinf = makeBox('dinf', [makeBox('dref', [drefHeader, urlBox])])

  // stts
  const sttsPayload = new Uint8Array(8 + sttsRuns.length * 8)
  writeU32(sttsPayload, 4, sttsRuns.length)
  for (let i = 0; i < sttsRuns.length; i += 1) {
    writeU32(sttsPayload, 8 + i * 8, sttsRuns[i].count)
    writeU32(sttsPayload, 12 + i * 8, sttsRuns[i].delta)
  }
  const stts = makeBox('stts', [sttsPayload])

  // stsc: 1 chunk containing all sampleCount samples
  const stscPayload = new Uint8Array(20)
  writeU32(stscPayload, 4, 1)
  writeU32(stscPayload, 8, 1)
  writeU32(stscPayload, 12, sampleCount)
  writeU32(stscPayload, 16, 1)
  const stsc = makeBox('stsc', [stscPayload])

  // stsz
  const stszPayload = new Uint8Array(12 + sampleCount * 4)
  writeU32(stszPayload, 8, sampleCount)
  for (let i = 0; i < sampleCount; i += 1) {
    writeU32(stszPayload, 12 + i * 4, m4aMeta.sizes[startSample + i])
  }
  const stsz = makeBox('stsz', [stszPayload])

  // stco placeholder first so we know exact moov size
  const stcoPlaceholder = new Uint8Array(12)
  writeU32(stcoPlaceholder, 4, 1)
  const stcoDummy = makeBox('stco', [stcoPlaceholder])

  const buildMoovWithStcoOffset = (chunkByteOffset) => {
    const stcoBuf = new Uint8Array(12)
    writeU32(stcoBuf, 4, 1)
    writeU32(stcoBuf, 8, chunkByteOffset)
    const stco = makeBox('stco', [stcoBuf])
    const stbl = makeBox('stbl', [m4aMeta.stsdBytes, stts, stsc, stsz, stco])
    const minf = makeBox('minf', [smhd, dinf, stbl])
    const mdia = makeBox('mdia', [mdhd, hdlr, minf])
    const trak = makeBox('trak', [tkhd, mdia])
    return makeBox('moov', [mvhd, trak])
  }

  const probeMoov = makeBox('moov', [
    mvhd,
    makeBox('trak', [
      tkhd,
      makeBox('mdia', [
        mdhd,
        hdlr,
        makeBox('minf', [
          smhd,
          dinf,
          makeBox('stbl', [m4aMeta.stsdBytes, stts, stsc, stsz, stcoDummy]),
        ]),
      ]),
    ]),
  ])

  const mdatHeaderOffset = ftyp.byteLength + probeMoov.byteLength
  const moov = buildMoovWithStcoOffset(mdatHeaderOffset + 8)

  const mdatHeader = new Uint8Array(8)
  writeU32(mdatHeader, 0, 8 + mdatPayloadSize)
  mdatHeader[4] = 0x6d
  mdatHeader[5] = 0x64
  mdatHeader[6] = 0x61
  mdatHeader[7] = 0x74

  return { ftyp, moov, mdatHeader }
}

function collectSampleSlices(file, m4aMeta, startSample, endSample) {
  const slices = []
  let rangeStart = -1
  let rangeEnd = -1
  let totalBytes = 0

  for (let i = startSample; i < endSample; i += 1) {
    const off = m4aMeta.offsets[i]
    const sz = m4aMeta.sizes[i]
    totalBytes += sz
    if (rangeStart < 0) {
      rangeStart = off
      rangeEnd = off + sz
    } else if (off === rangeEnd) {
      rangeEnd += sz
    } else {
      slices.push(file.slice(rangeStart, rangeEnd))
      rangeStart = off
      rangeEnd = off + sz
    }
  }
  if (rangeStart >= 0) {
    slices.push(file.slice(rangeStart, rangeEnd))
  }
  return { slices, totalBytes }
}

/**
 * Direct lossless byte-slice split of M4A into standalone playable .m4a parts (<50ms per part).
 */
export async function splitM4aFileDirect(file, m4aMeta, baseName, splitMinutes, onProgress) {
  const splitDurationSec = Math.max(1, Number(splitMinutes) * 60)
  const segments = []
  let segStartSample = 0

  for (let i = 0; i < m4aMeta.sampleCount; i += 1) {
    const segStartTime = m4aMeta.startTimesSec[segStartSample]
    const sampleDur = m4aMeta.durations[i] / m4aMeta.timescale
    const segEndTime = m4aMeta.startTimesSec[i] + sampleDur
    const isLast = i === m4aMeta.sampleCount - 1

    if (segEndTime - segStartTime >= splitDurationSec || isLast) {
      segments.push({
        index: segments.length + 1,
        startSample: segStartSample,
        endSample: i + 1,
        startTime: segStartTime,
        endTime: segEndTime,
        duration: segEndTime - segStartTime,
      })
      segStartSample = i + 1
    }
  }

  const safeBase = getAudioBaseName(baseName)
  const padLen = String(segments.length).length
  const files = []

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]
    if (typeof onProgress === 'function') {
      onProgress(i + 1, segments.length)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    const { slices, totalBytes } = collectSampleSlices(
      file,
      m4aMeta,
      seg.startSample,
      seg.endSample
    )
    const { ftyp, moov, mdatHeader } = buildM4aSegmentHeaderAndMoov(
      m4aMeta,
      seg.startSample,
      seg.endSample,
      totalBytes
    )
    const blob = new Blob([ftyp, moov, mdatHeader, ...slices], { type: 'audio/mp4' })
    const partLabel = String(seg.index).padStart(Math.max(2, padLen), '0')
    const fileName = `${safeBase}-part-${partLabel}.m4a`
    const url = URL.createObjectURL(blob)

    files.push({
      index: seg.index,
      fileName,
      mime: 'audio/mp4',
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

/**
 * Stream-decode M4A samples via WebCodecs AudioDecoder in small batches (<40MB RAM)
 * and encode directly to MP3 so even multi-hour M4A files never hit OOM.
 */
export async function streamConvertM4aToMp3Blob(
  file,
  m4aMeta,
  startSample = 0,
  endSample = m4aMeta.sampleCount,
  kbps = 192,
  onProgress = null
) {
  if (typeof window.AudioDecoder === 'undefined') {
    throw new Error('Browser ini belum mendukung WebCodecs AudioDecoder untuk streaming M4A.')
  }

  const config = {
    codec: m4aMeta.codec || 'mp4a.40.2',
    sampleRate: m4aMeta.sampleRate,
    numberOfChannels: m4aMeta.numberOfChannels,
  }
  if (m4aMeta.audioSpecificConfig) {
    config.description = m4aMeta.audioSpecificConfig
  }

  const support = await window.AudioDecoder.isConfigSupported(config)
  if (!support.supported) {
    throw new Error('Codec M4A ini tidak didukung oleh WebCodecs AudioDecoder pada browser.')
  }

  let encoder = null
  const mp3Chunks = []
  let decoderError = null

  const decoder = new window.AudioDecoder({
    output: (audioData) => {
      try {
        const frames = audioData.numberOfFrames
        const actualChannels = Math.min(2, audioData.numberOfChannels || 1)
        const actualSampleRate = audioData.sampleRate || m4aMeta.sampleRate || 44100
        if (!encoder) {
          encoder = new Mp3Encoder(actualChannels, actualSampleRate, kbps)
        }

        const fmt = audioData.format || ''
        const isPlanar = fmt.endsWith('-planar')
        const left = new Int16Array(frames)
        const right = actualChannels > 1 ? new Int16Array(frames) : null

        if (isPlanar) {
          const ch0 = new Float32Array(frames)
          audioData.copyTo(ch0, { planeIndex: 0, format: 'f32-planar' })
          for (let i = 0; i < frames; i += 1) {
            const s = Math.max(-1, Math.min(1, ch0[i]))
            left[i] = s < 0 ? s * 0x8000 : s * 0x7fff
          }
          if (right) {
            const ch1 = new Float32Array(frames)
            audioData.copyTo(ch1, { planeIndex: 1, format: 'f32-planar' })
            for (let i = 0; i < frames; i += 1) {
              const s = Math.max(-1, Math.min(1, ch1[i]))
              right[i] = s < 0 ? s * 0x8000 : s * 0x7fff
            }
          }
        } else {
          const totalCh = Math.max(1, audioData.numberOfChannels)
          const interleaved = new Float32Array(frames * totalCh)
          audioData.copyTo(interleaved, { planeIndex: 0, format: 'f32' })
          for (let i = 0; i < frames; i += 1) {
            const l = Math.max(-1, Math.min(1, interleaved[i * totalCh]))
            left[i] = l < 0 ? l * 0x8000 : l * 0x7fff
            if (right) {
              const r = Math.max(-1, Math.min(1, interleaved[i * totalCh + 1]))
              right[i] = r < 0 ? r * 0x8000 : r * 0x7fff
            }
          }
        }

        const encoded = right ? encoder.encodeBuffer(left, right) : encoder.encodeBuffer(left)
        if (encoded.length > 0) {
          mp3Chunks.push(encoded)
        }
      } catch (err) {
        decoderError = err
      } finally {
        audioData.close()
      }
    },
    error: (err) => {
      decoderError = err
    },
  })

  decoder.configure(config)

  const totalToProcess = Math.max(1, endSample - startSample)
  const batchSamples = 256 // ~6 seconds of audio per slice

  for (let cursor = startSample; cursor < endSample; cursor += batchSamples) {
    if (decoderError) throw decoderError
    const batchEnd = Math.min(endSample, cursor + batchSamples)
    const { slices } = collectSampleSlices(file, m4aMeta, cursor, batchEnd)
    const mergedBuf = await new Blob(slices).arrayBuffer()
    const mergedBytes = new Uint8Array(mergedBuf)

    let relOffset = 0
    for (let i = cursor; i < batchEnd; i += 1) {
      const sz = m4aMeta.sizes[i]
      const timestampUs = Math.round(m4aMeta.startTimesSec[i] * 1_000_000)
      const durationUs = Math.round((m4aMeta.durations[i] / m4aMeta.timescale) * 1_000_000)
      const chunk = new window.EncodedAudioChunk({
        type: 'key',
        timestamp: timestampUs,
        duration: durationUs,
        data: mergedBytes.subarray(relOffset, relOffset + sz),
      })
      decoder.decode(chunk)
      relOffset += sz
    }

    if (decoder.decodeQueueSize > 32) {
      await decoder.flush()
    }

    if (typeof onProgress === 'function') {
      const pct = Math.min(99, Math.round(((batchEnd - startSample) / totalToProcess) * 100))
      onProgress(pct)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  await decoder.flush()
  decoder.close()
  if (decoderError) throw decoderError

  const tail = encoder ? encoder.flush() : new Uint8Array(0)
  if (tail.length > 0) {
    mp3Chunks.push(tail)
  }

  return new Blob(mp3Chunks, { type: 'audio/mpeg' })
}

export async function splitM4aToMp3Files(
  file,
  m4aMeta,
  baseName,
  splitMinutes,
  kbps = 192,
  onProgress = null
) {
  const splitDurationSec = Math.max(1, Number(splitMinutes) * 60)
  const segments = []
  let segStartSample = 0

  for (let i = 0; i < m4aMeta.sampleCount; i += 1) {
    const segStartTime = m4aMeta.startTimesSec[segStartSample]
    const sampleDur = m4aMeta.durations[i] / m4aMeta.timescale
    const segEndTime = m4aMeta.startTimesSec[i] + sampleDur
    const isLast = i === m4aMeta.sampleCount - 1

    if (segEndTime - segStartTime >= splitDurationSec || isLast) {
      segments.push({
        index: segments.length + 1,
        startSample: segStartSample,
        endSample: i + 1,
        startTime: segStartTime,
        endTime: segEndTime,
        duration: segEndTime - segStartTime,
      })
      segStartSample = i + 1
    }
  }

  const safeBase = getAudioBaseName(baseName)
  const padLen = String(segments.length).length
  const files = []

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]
    const blob = await streamConvertM4aToMp3Blob(
      file,
      m4aMeta,
      seg.startSample,
      seg.endSample,
      kbps,
      (pct) => {
        if (typeof onProgress === 'function') {
          onProgress(i + 1, segments.length, pct)
        }
      }
    )
    const partLabel = String(seg.index).padStart(Math.max(2, padLen), '0')
    const fileName = `${safeBase}-part-${partLabel}.mp3`
    const url = URL.createObjectURL(blob)

    files.push({
      index: seg.index,
      fileName,
      mime: 'audio/mpeg',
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
