import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import {
  IconArrowUpRight,
  IconCheck,
  IconClose,
  IconDownload,
  IconPause,
  IconPlay,
  IconPlus,
  IconShield,
  IconSplitAudio,
  IconUpload,
} from '../components/Icons'
import {
  DEFAULT_SPLIT_MINUTES,
  MAX_SPECTRUM_DECODE_BYTES,
  MAX_SPECTRUM_DECODE_SECONDS,
  buildAudioSplitPlan,
  buildLightweightTimelinePeaks,
  decodeAudioFile,
  extractAudioSpectrumPeaks,
  formatAudioDuration,
  formatAudioHourMinute,
  formatMinutesLabel,
  isSupportedAudioFile,
  readAudioMetadataFast,
  splitAudioBufferToFiles,
  splitMp3BufferByFrames,
  splitWavFileByBytes,
} from '../utils/audioTools'
import { splitM4aFileDirect } from '../utils/m4aTools'
import { formatFileSize, triggerBrowserDownload, truncateFileName } from '../utils/pdfTools'
import { useLanguage } from '../i18n/LanguageContext'

const PRESET_MINUTES = [5, 10, 15, 20, 30, 60]

export default function SplitAudioPage() {
  const { lang } = useLanguage()
  const isEn = lang === 'en'

  const [audioInfo, setAudioInfo] = useState(null)
  const [splitMinutes, setSplitMinutes] = useState(DEFAULT_SPLIT_MINUTES)
  const [durationInputText, setDurationInputText] = useState(String(DEFAULT_SPLIT_MINUTES))
  const [isDragging, setIsDragging] = useState(false)
  const [isSpectrumLoading, setIsSpectrumLoading] = useState(false)
  const [spectrumError, setSpectrumError] = useState('')
  const [isSplitting, setIsSplitting] = useState(false)
  const [processStep, setProcessStep] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [splitResult, setSplitResult] = useState(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)

  const fileInputRef = useRef(null)
  const audioElemRef = useRef(null)
  const canvasRef = useRef(null)
  const canvasWrapRef = useRef(null)
  const resultRef = useRef(null)
  const uploadGenRef = useRef(0)

  const revokeResultUrls = useCallback((resultObj) => {
    if (!resultObj?.files) return
    resultObj.files.forEach((f) => {
      if (f.url) URL.revokeObjectURL(f.url)
    })
  }, [])

  useEffect(() => {
    return () => {
      if (audioInfo?.objectUrl) {
        URL.revokeObjectURL(audioInfo.objectUrl)
      }
      revokeResultUrls(splitResult)
    }
  }, [audioInfo, splitResult, revokeResultUrls])

  const parsedSplitMinutes = useMemo(() => {
    const val = Number(splitMinutes)
    if (!Number.isFinite(val) || val <= 0) return DEFAULT_SPLIT_MINUTES
    return Math.max(0.25, Math.min(240, val))
  }, [splitMinutes])

  const maxSliderMinutes = useMemo(() => {
    if (!audioInfo?.duration) return 60
    const audioMins = Math.ceil(audioInfo.duration / 60)
    return Math.max(60, Math.min(240, audioMins))
  }, [audioInfo])

  const lockedFormat = useMemo(() => {
    if (audioInfo?.isMp3 && audioInfo?.parsedMp3) return { id: 'mp3', label: 'MP3', mime: 'audio/mpeg' }
    if (audioInfo?.isM4a && audioInfo?.m4aMeta) return { id: 'm4a', label: 'M4A', mime: 'audio/mp4' }
    return { id: 'wav', label: 'WAV', mime: 'audio/wav' }
  }, [audioInfo])

  const splitPlan = useMemo(() => {
    if (!audioInfo?.duration) return []
    return buildAudioSplitPlan(
      audioInfo.duration,
      parsedSplitMinutes * 60,
      audioInfo.sampleRate,
      audioInfo.numberOfChannels,
      lockedFormat.id,
      audioInfo.averageBitrateKbps
    )
  }, [audioInfo, parsedSplitMinutes, lockedFormat])

  const drawSpectrum = useCallback(() => {
    const canvas = canvasRef.current
    const wrap = canvasWrapRef.current
    if (!canvas || !wrap || !audioInfo?.peaks?.length) return

    const rect = wrap.getBoundingClientRect()
    const width = Math.max(240, Math.floor(rect.width))
    const height = 136
    const dpr = window.devicePixelRatio || 1

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, height)

    const totalDuration = Math.max(0.001, audioInfo.duration)
    const padTop = 22
    const padBottom = 14
    const usableHeight = height - padTop - padBottom

    splitPlan.forEach((seg, idx) => {
      const x1 = (seg.startTime / totalDuration) * width
      const x2 = (seg.endTime / totalDuration) * width
      ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f6eef0'
      ctx.fillRect(x1, 0, Math.max(1, x2 - x1), height)
    })

    const peaks = audioInfo.peaks
    const barSlot = width / peaks.length
    const barWidth = Math.max(1.5, Math.min(6, barSlot * 0.64))
    const playProgress = Math.max(0, Math.min(1, currentTime / totalDuration))

    peaks.forEach((peak, idx) => {
      const ratio = idx / peaks.length
      const x = ratio * width + (barSlot - barWidth) / 2
      const barH = Math.max(6, peak * usableHeight)
      const y = padTop + (usableHeight - barH) / 2

      ctx.fillStyle = ratio <= playProgress ? '#631729' : '#c8b4ba'
      ctx.beginPath()
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, barWidth, barH, Math.min(3, barWidth / 2))
      } else {
        ctx.rect(x, y, barWidth, barH)
      }
      ctx.fill()
    })

    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif'
    ctx.textBaseline = 'top'

    splitPlan.forEach((seg, idx) => {
      const xStart = (seg.startTime / totalDuration) * width
      if (idx > 0) {
        ctx.save()
        ctx.strokeStyle = '#631729'
        ctx.lineWidth = 1.5
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(xStart, 0)
        ctx.lineTo(xStart, height)
        ctx.stroke()
        ctx.restore()
      }

      const segWidth = ((seg.endTime - seg.startTime) / totalDuration) * width
      if (segWidth >= 28) {
        ctx.fillStyle = '#4a3f42'
        ctx.fillText(`#${seg.index}`, xStart + 6, 5)
      }
    })

    if (currentTime > 0 || isPlaying) {
      const playX = Math.max(1, Math.min(width - 1, playProgress * width))
      ctx.strokeStyle = '#181214'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(playX, 0)
      ctx.lineTo(playX, height)
      ctx.stroke()
    }

    ctx.restore()
  }, [audioInfo, splitPlan, currentTime, isPlaying])

  useEffect(() => {
    drawSpectrum()
  }, [drawSpectrum])

  useEffect(() => {
    const wrap = canvasWrapRef.current
    if (!wrap || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      drawSpectrum()
    })
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [drawSpectrum])

  const handleSelectAudioFile = async (file) => {
    if (!file) return
    if (!isSupportedAudioFile(file)) {
      setErrorMsg(
        isEn
          ? 'Unsupported file format. Please upload MP3, M4A, WAV, OGG, AAC, FLAC, or WEBM audio.'
          : 'Format berkas tidak didukung. Unggah audio MP3, M4A, WAV, OGG, AAC, FLAC, atau WEBM.'
      )
      return
    }

    const myGen = uploadGenRef.current + 1
    uploadGenRef.current = myGen

    setErrorMsg('')
    setSpectrumError('')
    if (audioElemRef.current) {
      audioElemRef.current.pause()
    }
    setIsPlaying(false)
    setCurrentTime(0)

    try {
      const meta = await readAudioMetadataFast(file)
      if (uploadGenRef.current !== myGen) {
        URL.revokeObjectURL(meta.objectUrl)
        return
      }

      if (audioInfo?.objectUrl) {
        URL.revokeObjectURL(audioInfo.objectUrl)
      }
      revokeResultUrls(splitResult)
      setSplitResult(null)

      const useLightweightSpectrum =
        file.size > MAX_SPECTRUM_DECODE_BYTES || meta.duration > MAX_SPECTRUM_DECODE_SECONDS

      setAudioInfo({
        file,
        name: file.name,
        size: file.size,
        duration: meta.duration,
        sampleRate: meta.sampleRate,
        numberOfChannels: meta.numberOfChannels,
        averageBitrateKbps: meta.averageBitrateKbps,
        isMp3: meta.isMp3,
        isWav: Boolean(meta.isWav),
        isM4a: Boolean(meta.isM4a),
        wavMeta: meta.wavMeta || null,
        m4aMeta: meta.m4aMeta || null,
        arrayBuffer: meta.arrayBuffer,
        parsedMp3: meta.parsedMp3,
        objectUrl: meta.objectUrl,
        buffer: null,
        peaks: useLightweightSpectrum ? buildLightweightTimelinePeaks(120) : null,
        isLightweightSpectrum: useLightweightSpectrum,
      })

      if (useLightweightSpectrum) {
        setIsSpectrumLoading(false)
      } else {
        setIsSpectrumLoading(true)
        decodeAudioFile(file)
          .then((decodedBuffer) => {
            if (uploadGenRef.current !== myGen) return
            const peaks = extractAudioSpectrumPeaks(decodedBuffer, 140)
            setAudioInfo((prev) =>
              prev
                ? {
                    ...prev,
                    buffer: decodedBuffer,
                    peaks,
                    sampleRate: decodedBuffer.sampleRate,
                    numberOfChannels: decodedBuffer.numberOfChannels,
                    duration: decodedBuffer.duration || prev.duration,
                  }
                : prev
            )
          })
          .catch(() => {
            if (uploadGenRef.current !== myGen) return
            setAudioInfo((prev) =>
              prev
                ? {
                    ...prev,
                    peaks: buildLightweightTimelinePeaks(120),
                    isLightweightSpectrum: true,
                  }
                : prev
            )
          })
          .finally(() => {
            if (uploadGenRef.current === myGen) {
              setIsSpectrumLoading(false)
            }
          })
      }
    } catch (err) {
      setErrorMsg(
        err.message ||
          (isEn ? 'Failed to read audio file.' : 'Gagal membaca berkas audio.')
      )
    }
  }

  const handleClearFile = () => {
    uploadGenRef.current += 1
    if (audioElemRef.current) {
      audioElemRef.current.pause()
    }
    if (audioInfo?.objectUrl) {
      URL.revokeObjectURL(audioInfo.objectUrl)
    }
    revokeResultUrls(splitResult)
    setAudioInfo(null)
    setSplitResult(null)
    setErrorMsg('')
    setSpectrumError('')
    setIsSpectrumLoading(false)
    setIsPlaying(false)
    setCurrentTime(0)
  }

  const updateDurationMinutes = (nextVal) => {
    const clamped = Math.max(0.25, Math.min(240, nextVal))
    setSplitMinutes(clamped)
    setDurationInputText(String(clamped))
    setSplitResult(null)
    setErrorMsg('')
  }

  const handleDurationInputChange = (e) => {
    const raw = e.target.value
    setDurationInputText(raw)
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) {
      setSplitMinutes(Math.max(0.25, Math.min(240, parsed)))
      setSplitResult(null)
      setErrorMsg('')
    }
  }

  const handleDurationInputBlur = () => {
    const parsed = Number(durationInputText)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setDurationInputText(String(parsedSplitMinutes))
    } else {
      const clamped = Math.max(0.25, Math.min(240, parsed))
      setSplitMinutes(clamped)
      setDurationInputText(String(clamped))
    }
  }

  const handleTogglePlay = () => {
    const audioEl = audioElemRef.current
    if (!audioEl) return
    if (isPlaying) {
      audioEl.pause()
      setIsPlaying(false)
    } else {
      audioEl.play().catch(() => {})
      setIsPlaying(true)
    }
  }

  const handleSpectrumClick = (e) => {
    if (!audioInfo?.duration || !canvasRef.current || !audioElemRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const targetTime = ratio * audioInfo.duration
    audioElemRef.current.currentTime = targetTime
    setCurrentTime(targetTime)
  }

  const handleSpectrumKeyDown = (e) => {
    if (!audioInfo?.duration || !audioElemRef.current) return
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      handleTogglePlay()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      const next = Math.min(audioInfo.duration, currentTime + 10)
      audioElemRef.current.currentTime = next
      setCurrentTime(next)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const next = Math.max(0, currentTime - 10)
      audioElemRef.current.currentTime = next
      setCurrentTime(next)
    }
  }

  const handleSplitNow = async (e) => {
    if (e) e.preventDefault()
    if (!audioInfo?.file) {
      setErrorMsg(
        isEn ? 'Please upload an audio file first.' : 'Unggah berkas audio terlebih dahulu.'
      )
      return
    }

    setErrorMsg('')
    setIsSplitting(true)
    revokeResultUrls(splitResult)
    setSplitResult(null)

    try {
      let result
      if (audioInfo.isMp3 && audioInfo.parsedMp3 && audioInfo.arrayBuffer) {
        result = await splitMp3BufferByFrames(
          audioInfo.arrayBuffer,
          audioInfo.parsedMp3,
          audioInfo.name,
          parsedSplitMinutes,
          (current, total) => {
            setProcessStep(
              isEn
                ? `Slicing MP3 part ${current} of ${total}...`
                : `Memotong MP3 bagian ${current} dari ${total}...`
            )
          }
        )
      } else if (audioInfo.isM4a && audioInfo.m4aMeta) {
        result = await splitM4aFileDirect(
          audioInfo.file,
          audioInfo.m4aMeta,
          audioInfo.name,
          parsedSplitMinutes,
          (current, total) => {
            setProcessStep(
              isEn
                ? `Slicing M4A part ${current} of ${total}...`
                : `Memotong M4A bagian ${current} dari ${total}...`
            )
          }
        )
      } else if (audioInfo.isWav && audioInfo.wavMeta) {
        result = await splitWavFileByBytes(
          audioInfo.file,
          audioInfo.wavMeta,
          audioInfo.name,
          parsedSplitMinutes,
          (current, total) => {
            setProcessStep(
              isEn
                ? `Slicing WAV part ${current} of ${total}...`
                : `Memotong WAV bagian ${current} dari ${total}...`
            )
          }
        )
      } else {
        let bufferToUse = audioInfo.buffer
        if (!bufferToUse) {
          setProcessStep(
            isEn ? 'Decoding audio for split...' : 'Mendekode audio untuk pemotongan...'
          )
          bufferToUse = await decodeAudioFile(audioInfo.file)
          setAudioInfo((prev) => (prev ? { ...prev, buffer: bufferToUse } : prev))
        }

        result = await splitAudioBufferToFiles(
          bufferToUse,
          audioInfo.name,
          parsedSplitMinutes,
          (current, total) => {
            setProcessStep(
              isEn
                ? `Splitting part ${current} of ${total}...`
                : `Memproses bagian ${current} dari ${total}...`
            )
          },
          'wav'
        )
      }

      setSplitResult({
        ...result,
        sourceName: audioInfo.name,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      })
      setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 100)
    } catch (err) {
      setErrorMsg(
        err.message ||
          (isEn ? 'Failed to split audio file.' : 'Gagal memecah berkas audio.')
      )
    } finally {
      setIsSplitting(false)
      setProcessStep('')
    }
  }

  return (
    <section className="clean-hero-section">
      <h1 className="editorial-hero-title">
        {isEn ? 'Split Audio Files' : 'Pisah & Potong Audio'}
      </h1>

      <p className="editorial-hero-subtitle">
        {isEn
          ? 'Split MP3, M4A, or WAV audio directly in your browser without re-encoding'
          : 'Potong berkas MP3, M4A, atau WAV langsung di browser sesuai format aslinya'}
      </p>

      <div
        className={`clean-workspace-card audio-workspace-card ${isDragging ? 'is-dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          if (!isSplitting) setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setIsDragging(false)
          if (isSplitting) return
          const droppedFile = e.dataTransfer?.files?.[0]
          if (droppedFile) handleSelectAudioFile(droppedFile)
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) handleSelectAudioFile(f)
            e.target.value = ''
          }}
        />

        {isSplitting && (
          <div className="audio-loading-overlay" role="status" aria-live="polite">
            <div className="audio-loading-box">
              <div className="clean-loader-pulse" />
              <div className="audio-loading-copy">
                <strong>
                  {isEn ? 'Splitting Audio...' : 'Memotong Audio...'}
                </strong>
                <span>{processStep}</span>
              </div>
            </div>
          </div>
        )}

        {!audioInfo ? (
          <>
            <div
              className="pdf-dropzone-area"
              role="button"
              tabIndex={0}
              onClick={() => !isSplitting && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !isSplitting) {
                  e.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
            >
              <div className="pdf-dropzone-icon">
                <IconSplitAudio size={24} />
              </div>
              <div className="pdf-dropzone-text">
                <strong>
                  {isEn
                    ? 'Drag & drop audio file here'
                    : 'Tarik & lepas berkas audio ke sini'}
                </strong>
                <span>
                  {isEn
                    ? 'Supports MP3, M4A, WAV, OGG, AAC, FLAC, and WEBM'
                    : 'Mendukung format MP3, M4A, WAV, OGG, AAC, FLAC, dan WEBM'}
                </span>
              </div>
              <span className="pdf-dropzone-pill">
                <IconPlus size={13} />
                <span>{isEn ? 'Select Audio File' : 'Pilih Berkas Audio'}</span>
              </span>
            </div>

            <div className="pdf-action-bar">
              <div className="pdf-action-summary">
                <span className="pdf-privacy-badge">
                  <IconShield size={14} />
                  <span>
                    {isEn
                      ? '100% Local in Browser - Privacy Protected'
                      : '100% Lokal di Browser - Privasi Terjaga'}
                  </span>
                </span>
              </div>
            </div>
          </>
        ) : (
          <form onSubmit={handleSplitNow}>
            <audio
              ref={audioElemRef}
              src={audioInfo.objectUrl}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onEnded={() => setIsPlaying(false)}
              preload="metadata"
            />

            <div className="workspace-doc-bar">
              <div className="active-doc-banner">
                <div className="active-doc-info">
                  <span className="active-doc-icon">
                    <IconSplitAudio size={16} />
                  </span>
                  <div className="active-doc-text">
                    <div className="active-doc-title-row">
                      <strong className="active-doc-filename" title={audioInfo.name}>
                        {truncateFileName(audioInfo.name, 34)}
                      </strong>
                      <span className="pdf-file-size">
                        {formatFileSize(audioInfo.size)}
                      </span>
                      <span className="pdf-file-size">
                        {formatAudioDuration(audioInfo.duration)}
                      </span>
                      <span
                        className="active-doc-verified"
                        title={isEn ? 'Ready to Split' : 'Siap Dipisah'}
                        aria-label={isEn ? 'Ready to Split' : 'Siap Dipisah'}
                      >
                        <IconCheck size={12} />
                      </span>
                    </div>
                  </div>
                </div>
                <div className="active-doc-actions">
                  <button
                    type="button"
                    className="doc-action-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSplitting}
                  >
                    <IconUpload size={13} />
                    <span>{isEn ? 'Replace' : 'Ganti'}</span>
                  </button>
                  <button
                    type="button"
                    className="doc-remove-btn"
                    onClick={handleClearFile}
                    disabled={isSplitting}
                    title={isEn ? 'Remove audio' : 'Hapus audio'}
                    aria-label={isEn ? 'Remove audio file' : 'Hapus berkas audio'}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              </div>
            </div>

            {/* SPECTRUM & PLAYBACK SECTION */}
            <div className="audio-spectrum-section">
              <div className="audio-spectrum-head">
                <div className="audio-play-cluster">
                  <button
                    type="button"
                    className="audio-play-btn"
                    onClick={handleTogglePlay}
                    disabled={isSplitting}
                    aria-label={
                      isPlaying
                        ? isEn
                          ? 'Pause audio preview'
                          : 'Jeda pratinjau audio'
                        : isEn
                          ? 'Play audio preview'
                          : 'Putar pratinjau audio'
                    }
                  >
                    {isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
                    <span>{isPlaying ? (isEn ? 'Pause' : 'Jeda') : isEn ? 'Play' : 'Putar'}</span>
                  </button>
                  <span className="audio-time-readout">
                    {formatAudioDuration(currentTime)} / {formatAudioDuration(audioInfo.duration)}
                  </span>
                </div>

                <div className="audio-parts-counter" aria-live="polite">
                  <span>{isEn ? 'Resulting parts:' : 'Hasil setelah dipisah:'}</span>
                  <strong>
                    {splitPlan.length} {isEn ? (splitPlan.length === 1 ? 'part' : 'parts') : 'bagian'}
                  </strong>
                </div>
              </div>

              <div className="audio-spectrum-canvas-wrap" ref={canvasWrapRef}>
                {isSpectrumLoading && !audioInfo.peaks && (
                  <div className="audio-spectrum-loader" role="status" aria-live="polite">
                    <div className="clean-loader-pulse" />
                    <span>
                      {isEn
                        ? 'Loading spectrum visualization...'
                        : 'Memuat visualisasi spektrum...'}
                    </span>
                  </div>
                )}

                {!isSpectrumLoading && spectrumError && !audioInfo.peaks ? (
                  <div className="audio-spectrum-fallback">
                    <span>{spectrumError}</span>
                  </div>
                ) : (
                  <canvas
                    ref={canvasRef}
                    className="audio-spectrum-canvas"
                    role="slider"
                    tabIndex={0}
                    aria-label={
                      isEn
                        ? 'Audio spectrum and split preview'
                        : 'Visualisasi spektrum audio dan batas potong'
                    }
                    aria-valuemin={0}
                    aria-valuemax={Math.floor(audioInfo.duration)}
                    aria-valuenow={Math.floor(currentTime)}
                    onClick={handleSpectrumClick}
                    onKeyDown={handleSpectrumKeyDown}
                  />
                )}
              </div>

              <p className="audio-spectrum-hint">
                {audioInfo.isLightweightSpectrum
                  ? isEn
                    ? 'Lightweight timeline mode active for long/large audio to keep your browser fast. Dashed lines mark each split boundary.'
                    : 'Mode timeline ringan aktif untuk audio panjang/besar agar browser tetap ringan. Garis putus-putus menandai batas pemotongan.'
                  : isEn
                    ? 'You can split immediately without waiting for the spectrum. Dashed lines mark each split boundary.'
                    : 'Anda bisa langsung memotong audio tanpa menunggu spektrum selesai dimuat. Garis putus-putus menandai batas pemotongan.'}
              </p>
            </div>

            {/* DURATION SLIDER & NUMERIC INPUT */}
            <div className="audio-controls-section">
              <div className="audio-duration-header">
                <label htmlFor="audio-split-minutes-input" className="audio-control-label">
                  {isEn ? 'Duration per split' : 'Durasi per bagian'}
                </label>
                <div className="audio-duration-input-wrap">
                  <input
                    id="audio-split-minutes-input"
                    type="number"
                    min="0.25"
                    max="240"
                    step="any"
                    className="audio-duration-number-input"
                    value={durationInputText}
                    onChange={handleDurationInputChange}
                    onBlur={handleDurationInputBlur}
                    disabled={isSplitting}
                  />
                  <span className="audio-duration-unit">{isEn ? 'min' : 'menit'}</span>
                </div>
              </div>

              <div className="audio-slider-row">
                <span className="audio-slider-bound">1m</span>
                <input
                  id="audio-split-minutes-slider"
                  type="range"
                  min={1}
                  max={maxSliderMinutes}
                  step={1}
                  value={Math.min(maxSliderMinutes, Math.max(1, Math.round(parsedSplitMinutes)))}
                  onChange={(e) => updateDurationMinutes(Number(e.target.value))}
                  className="audio-range-slider"
                  disabled={isSplitting}
                  aria-label={isEn ? 'Split duration slider in minutes' : 'Slider durasi potong dalam menit'}
                />
                <span className="audio-slider-bound">{maxSliderMinutes}m</span>
              </div>

              <div className="audio-preset-row">
                {PRESET_MINUTES.map((mins) => {
                  const isActive = Math.abs(parsedSplitMinutes - mins) < 0.01
                  return (
                    <button
                      key={mins}
                      type="button"
                      className={`doc-quick-chip ${isActive ? 'is-active' : ''}`}
                      onClick={() => updateDurationMinutes(mins)}
                      disabled={isSplitting}
                    >
                      {mins} {isEn ? 'min' : 'mnt'}
                    </button>
                  )
                })}
              </div>

              {/* LIVE SPLIT PLAN BREAKDOWN */}
              <div className="audio-plan-box">
                <div className="audio-plan-header">
                  <strong>
                    {isEn
                      ? `Split Preview: ${splitPlan.length} ${splitPlan.length === 1 ? 'file' : 'files'} (${formatMinutesLabel(parsedSplitMinutes, true)} each)`
                      : `Rincian Potongan: ${splitPlan.length} bagian (${formatMinutesLabel(parsedSplitMinutes, false)} per bagian)`}
                  </strong>
                  <span className="audio-plan-format">
                    {isEn ? `Output: ${lockedFormat.label}` : `Output: ${lockedFormat.label}`}
                  </span>
                </div>

                <div className="audio-plan-list">
                  {splitPlan.map((seg) => (
                    <div key={seg.index} className="audio-plan-item">
                      <span className="pdf-split-badge">#{seg.index}</span>
                      <span className="audio-plan-range">
                        {formatAudioHourMinute(seg.startTime)} - {formatAudioHourMinute(seg.endTime)}
                      </span>
                      <span className="pdf-file-size">
                        ~{formatFileSize(seg.estimatedBytes)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="pdf-action-bar" style={{ marginTop: '18px' }}>
              <div className="pdf-action-summary">
                <span className="pdf-privacy-badge">
                  <IconShield size={14} />
                  <span>
                    {isEn
                      ? '100% Local in Browser - Privacy Protected'
                      : '100% Lokal di Browser - Privasi Terjaga'}
                  </span>
                </span>
              </div>
              <button
                type="submit"
                className="clean-submit-btn pdf-submit-btn"
                disabled={isSplitting || splitPlan.length === 0}
              >
                <span>
                  {isSplitting
                    ? isEn
                      ? 'Splitting Audio...'
                      : 'Memotong Audio...'
                    : isEn
                      ? `Split into ${splitPlan.length} ${splitPlan.length === 1 ? 'Part' : 'Parts'}`
                      : `Pisah Jadi ${splitPlan.length} Bagian`}
                </span>
                <span className="submit-arrow-circle">
                  <IconArrowUpRight size={16} />
                </span>
              </button>
            </div>
          </form>
        )}

        {errorMsg && (
          <div className="clean-error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        {splitResult && !isSplitting && splitResult.files.length > 0 && (
          <div className="clean-result-container" ref={resultRef}>
            <div className="clean-result-header">
              <div className="clean-result-meta">
                <span className="clean-badge-done">
                  <IconCheck size={13} />
                  <span>{isEn ? 'Completed & Ready to Download' : 'Selesai & Siap Diunduh'}</span>
                </span>
                <span className="clean-result-info">
                  {isEn ? 'Source: ' : 'Sumber: '}
                  <strong title={splitResult.sourceName}>
                    {truncateFileName(splitResult.sourceName, 24)}
                  </strong>{' '}
                  • {splitResult.timestamp}
                </span>
              </div>

              <div className="clean-result-controls">
                {splitResult.zipBlob && (
                  <button
                    type="button"
                    className="clean-action-btn primary"
                    onClick={() =>
                      triggerBrowserDownload(
                        splitResult.zipBlob,
                        splitResult.zipFileName,
                        'application/zip'
                      )
                    }
                  >
                    <IconDownload size={14} />
                    <span>{isEn ? 'Download All (.zip)' : 'Unduh Semua (.zip)'}</span>
                  </button>
                )}

                <button
                  type="button"
                  className="clean-close-result"
                  onClick={() => {
                    revokeResultUrls(splitResult)
                    setSplitResult(null)
                  }}
                  title={isEn ? 'Close' : 'Tutup'}
                  aria-label={isEn ? 'Close' : 'Tutup'}
                >
                  <IconClose size={13} />
                </button>
              </div>
            </div>

            <p className="clean-result-summary">
              {isEn ? (
                <>
                  Successfully split audio into <strong>{splitResult.files.length} parts</strong>.
                  Listen to each segment or download individually below:
                </>
              ) : (
                <>
                  Berhasil memotong audio menjadi <strong>{splitResult.files.length} bagian</strong>.
                  Putar pratinjau tiap bagian atau unduh satu per satu di bawah ini:
                </>
              )}
            </p>

            <div className="audio-result-list">
              {splitResult.files.map((item) => (
                <div key={item.index} className="pdf-split-output-item audio-result-row">
                  <div className="audio-result-meta">
                    <span className="pdf-split-badge">#{item.index}</span>
                    <div className="audio-result-text">
                      <strong className="pdf-split-filename" title={item.fileName}>
                        {truncateFileName(item.fileName, 36)}
                      </strong>
                      <span className="pdf-file-size">
                        {formatAudioHourMinute(item.startTime)} - {formatAudioHourMinute(item.endTime)} • {formatFileSize(item.size)}
                      </span>
                    </div>
                  </div>
                  <div className="audio-result-actions">
                    <audio controls src={item.url} className="audio-mini-player" preload="none" />
                    <button
                      type="button"
                      className="clean-action-btn"
                      onClick={() =>
                        triggerBrowserDownload(
                          item.blob,
                          item.fileName,
                          item.mime || lockedFormat.mime
                        )
                      }
                    >
                      <IconDownload size={13} />
                      <span>{isEn ? 'Download' : 'Unduh'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
