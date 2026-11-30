export const BASE_URL = 'https://tinulung.id'

const DEFAULT_SEO = {
  title: 'Tinulung - Alat Bantu Digital Gratis',
  description:
    'Tinulung adalah platform alat bantu digital praktis dan gratis: olah PDF (gabung, pisah, kompres, tanda tangan), kompres gambar, dan ekstraksi data dokumen cepat tanpa ribet langsung di browser.',
  keywords:
    'tinulung, alat pdf gratis, gabung pdf, kompres pdf, pisah pdf, tanda tangan pdf, kompres gambar, konversi pdf, alat bantu dokumen online',
  canonicalPath: '/',
  robots: 'index, follow',
}

export const ROUTE_SEO_META = {
  '/': DEFAULT_SEO,
  '/merge-pdf': {
    title: 'Gabung PDF Online Gratis - Satukan File PDF | Tinulung',
    description:
      'Gabungkan beberapa file PDF menjadi satu dokumen rapi secara gratis langsung di browser tanpa upload ke server. Cepat, aman, dan tanpa batas.',
    keywords: 'gabung pdf, merge pdf online gratis, satukan file pdf, gabung pdf tanpa watermark, tinulung',
    canonicalPath: '/merge-pdf',
  },
  '/split-pdf': {
    title: 'Pisah PDF Online Gratis - Ambil & Pecah Halaman PDF | Tinulung',
    description:
      'Pisahkan halaman PDF atau ambil rentang halaman tertentu menjadi file PDF baru langsung di browser secara gratis dan aman.',
    keywords: 'pisah pdf, split pdf online gratis, potong halaman pdf, ekstrak halaman pdf, tinulung',
    canonicalPath: '/split-pdf',
  },
  '/compress-pdf': {
    title: 'Kompres PDF Online Gratis - Perkecil Ukuran PDF | Tinulung',
    description:
      'Perkecil ukuran file PDF secara gratis langsung di browser dengan pilihan tingkat kompresi tanpa mengurangi keterbacaan dokumen.',
    keywords: 'kompres pdf, perkecil ukuran pdf online, compress pdf gratis, kecilkan file pdf, tinulung',
    canonicalPath: '/compress-pdf',
  },
  '/sign-pdf': {
    title: 'Tanda Tangani PDF Online Gratis - TTD Digital di Browser | Tinulung',
    description:
      'Bubuhkan tanda tangan digital atau gambar tanda tangan ke dokumen PDF secara gratis dan aman langsung di browser tanpa kirim file ke server.',
    keywords: 'tanda tangan pdf, sign pdf online gratis, ttd pdf di browser, tambah tanda tangan pdf, tinulung',
    canonicalPath: '/sign-pdf',
  },
  '/image-to-pdf': {
    title: 'Ubah Gambar ke PDF Online Gratis (JPG, PNG, WEBP) | Tinulung',
    description:
      'Konversi dan susun foto JPG, PNG, atau WEBP menjadi satu file PDF rapi secara gratis langsung di browser.',
    keywords: 'gambar ke pdf, image to pdf online, jpg ke pdf gratis, png ke pdf, tinulung',
    canonicalPath: '/image-to-pdf',
  },
  '/pdf-to-image': {
    title: 'Ubah PDF ke Gambar Online Gratis (PNG / JPG) | Tinulung',
    description:
      'Konversi setiap halaman PDF atau rentang halaman pilihan menjadi gambar PNG atau JPG beresolusi tajam langsung di browser.',
    keywords: 'pdf ke gambar, pdf to image online, convert pdf ke jpg gratis, pdf ke png, tinulung',
    canonicalPath: '/pdf-to-image',
  },
  '/compress-image': {
    title: 'Kompres Gambar Online Gratis (JPG, PNG, WEBP) | Tinulung',
    description:
      'Perkecil ukuran file gambar JPG, PNG, dan WEBP dengan target ukuran atau kualitas secara gratis langsung di browser.',
    keywords: 'kompres gambar, compress image online gratis, perkecil ukuran jpg png webp, tinulung',
    canonicalPath: '/compress-image',
  },
  '/split-audio': {
    title: 'Pisah & Potong Audio Online Gratis (MP3, WAV, M4A) | Tinulung',
    description:
      'Potong file audio MP3, WAV, atau M4A menjadi beberapa bagian per durasi dengan pratinjau spektrum langsung di browser.',
    keywords: 'pisah audio, potong mp3 online gratis, split audio per durasi, potong wav m4a, tinulung',
    canonicalPath: '/split-audio',
  },
  '/about': {
    title: 'Tentang Tinulung - Alat Bantu Digital Gratis & Aman',
    description:
      'Pelajari tentang Tinulung, platform alat bantu olah PDF, gambar, audio, dan ekstraksi dokumen gratis yang mengutamakan privasi di browser.',
    keywords: 'tentang tinulung, about tinulung, alat bantu digital gratis',
    canonicalPath: '/about',
  },
  '/tentang': {
    title: 'Tentang Tinulung - Alat Bantu Digital Gratis & Aman',
    description:
      'Pelajari tentang Tinulung, platform alat bantu olah PDF, gambar, audio, dan ekstraksi dokumen gratis yang mengutamakan privasi di browser.',
    keywords: 'tentang tinulung, about tinulung, alat bantu digital gratis',
    canonicalPath: '/about',
  },
  '/privacy-policy': {
    title: 'Kebijakan Privasi | Tinulung',
    description:
      'Kebijakan privasi Tinulung mengenai pemrosesan file PDF, gambar, dan data dokumen di browser pengguna.',
    keywords: 'kebijakan privasi tinulung, privacy policy tinulung',
    canonicalPath: '/privacy-policy',
  },
  '/terms': {
    title: 'Syarat & Ketentuan | Tinulung',
    description:
      'Syarat dan ketentuan penggunaan layanan alat bantu digital gratis Tinulung.',
    keywords: 'syarat dan ketentuan tinulung, terms tinulung',
    canonicalPath: '/terms',
  },
  '/cookies': {
    title: 'Kebijakan Cookie | Tinulung',
    description:
      'Informasi penggunaan penyimpanan lokal dan cookie pada platform Tinulung.',
    keywords: 'kebijakan cookie tinulung, cookies tinulung',
    canonicalPath: '/cookies',
  },
  '/disclaimer': {
    title: 'Sanggahan (Disclaimer) | Tinulung',
    description:
      'Sanggahan tanggung jawab dan batasan penggunaan alat bantu digital Tinulung.',
    keywords: 'disclaimer tinulung, sanggahan tinulung',
    canonicalPath: '/disclaimer',
  },
}

export function normalizePathname(pathname = '/') {
  const clean = String(pathname || '/').split('?')[0].split('#')[0] || '/'
  if (clean.length > 1 && clean.endsWith('/')) {
    return clean.slice(0, -1)
  }
  return clean
}

export function getRouteSeoMeta(pathname = '/') {
  const normalized = normalizePathname(pathname)
  const entry = ROUTE_SEO_META[normalized]
  const isKnownRoute = Boolean(entry)
  const resolved = entry || DEFAULT_SEO
  const canonicalPath = resolved.canonicalPath || '/'
  const canonicalUrl = `${BASE_URL}${canonicalPath === '/' ? '/' : canonicalPath}`

  return {
    title: resolved.title,
    description: resolved.description,
    keywords: resolved.keywords || DEFAULT_SEO.keywords,
    robots: isKnownRoute ? (resolved.robots || 'index, follow') : 'noindex, follow',
    canonicalUrl,
    isKnownRoute,
  }
}

function escapeHtmlAttr(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeHtmlText(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function injectRouteSeoMeta(html, pathname = '/') {
  const meta = getRouteSeoMeta(pathname)
  const safeTitle = escapeHtmlText(meta.title)
  const safeTitleAttr = escapeHtmlAttr(meta.title)
  const safeDescAttr = escapeHtmlAttr(meta.description)
  const safeKeywordsAttr = escapeHtmlAttr(meta.keywords)
  const safeRobotsAttr = escapeHtmlAttr(meta.robots)
  const safeCanonical = escapeHtmlAttr(meta.canonicalUrl)

  return String(html)
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${safeDescAttr}" />`
    )
    .replace(
      /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="keywords" content="${safeKeywordsAttr}" />`
    )
    .replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="robots" content="${safeRobotsAttr}" />`
    )
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      () => `<link rel="canonical" href="${safeCanonical}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:url" content="${safeCanonical}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:title" content="${safeTitleAttr}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:description" content="${safeDescAttr}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:title" content="${safeTitleAttr}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:description" content="${safeDescAttr}" />`
    )
}
