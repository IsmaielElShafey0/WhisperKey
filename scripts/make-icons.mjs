/**
 * Draws the tray icon and the installer .ico from scratch — no binary assets
 * to check in and nothing to fetch at build time.
 *
 * Two variants, because they hang on different backgrounds:
 *
 *  - App icon (taskbar, Task Manager, installer): a black keycap with a white
 *    microphone on its face. A bare white glyph is invisible against Task
 *    Manager's white background; the solid key fixes that, and its pale rim
 *    keeps it from vanishing into a dark theme.
 *
 *  - Tray icon: a white microphone with a dark contrast edge, on transparency,
 *    so it reads whether the taskbar is light or dark. Recording and paused
 *    variants carry a small badge.
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Distance from a point to a line segment, used to stroke paths. */
function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Distance to the microphone outline at (x, y) on a 0..1 unit square. */
function micDistance(x, y) {
  // Capsule body: a vertical rounded bar in the upper half.
  const bodyHalfWidth = 0.115
  const bodyTop = 0.16
  const bodyBottom = 0.5
  const body = Math.max(
    0,
    distanceToSegment(x, y, 0.5, bodyTop + bodyHalfWidth, 0.5, bodyBottom - bodyHalfWidth) -
      bodyHalfWidth
  )

  // Cradle: the lower half of a circle under the body.
  const radius = 0.245
  const centreY = 0.5
  const cradle =
    y >= centreY ? Math.abs(Math.hypot(x - 0.5, y - centreY) - radius) : Number.POSITIVE_INFINITY

  // Stem: a short vertical line down to the base.
  const stem = distanceToSegment(x, y, 0.5, centreY + radius, 0.5, 0.87)

  return Math.min(body, cradle, stem)
}

/** Distance to the edge of a rounded square inset from the unit square. */
function roundedSquareDistance(x, y, inset, radius) {
  const halfSize = 0.5 - inset - radius
  const dx = Math.abs(x - 0.5) - halfSize
  const dy = Math.abs(y - 0.5) - halfSize
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  return outside + Math.min(Math.max(dx, dy), 0) - radius
}

/** Smooth 0..1 coverage for a shape whose signed distance is `d`. */
function coverage(d, feather) {
  return Math.max(0, Math.min(1, 0.5 - d / feather))
}

const WHITE = [255, 255, 255]
const BLACK = [8, 8, 8]

/** Signed distance to a rounded rectangle spanning (x0, y0)–(x1, y1) on the unit square. */
function roundedRectDistance(x, y, x0, y0, x1, y1, radius) {
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const dx = Math.abs(x - cx) - ((x1 - x0) / 2 - radius)
  const dy = Math.abs(y - cy) - ((y1 - y0) / 2 - radius)
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  return outside + Math.min(Math.max(dx, dy), 0) - radius
}

/** Lay `color` over [r, g, b] with the given coverage. */
function over(base, color, alpha) {
  return base.map((v, i) => v + (color[i] - v) * alpha)
}

/**
 * App icon: a black keycap seen slightly from the front — the "key" in
 * WhisperKey — with the white microphone on its face. The lighter skirt shows
 * below the face, which is what makes it read as a key rather than a tile.
 */
function renderAppIcon(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const feather = 1.4 / size
  const stroke = 0.05
  const SKIRT = [40, 40, 40]
  const FACE = [6, 6, 6]

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size
      const py = (y + 0.5) / size

      const outer = roundedSquareDistance(px, py, 0.03, 0.2)
      const plate = coverage(outer, feather)
      const rim = coverage(Math.abs(outer) - 0.007, feather)
      const faceDistance = roundedRectDistance(px, py, 0.11, 0.07, 0.89, 0.82, 0.15)
      const face = coverage(faceDistance, feather)
      const edge = coverage(Math.abs(faceDistance) - 0.004, feather) * (py < 0.45 ? 0.22 : 0.08)
      // The microphone sits on the face, shrunk to fit it and lifted to its centre.
      const glyph = coverage(micDistance(0.5 + (px - 0.5) / 0.78, 0.47 + (py - 0.445) / 0.78) - stroke, feather)

      let color = SKIRT
      color = over(color, [255, 255, 255], rim * 0.3)
      color = over(color, FACE, face)
      color = over(color, [255, 255, 255], edge)
      color = over(color, [255, 255, 255], glyph * face)

      const offset = (y * size + x) * 4
      pixels[offset] = Math.round(color[0])
      pixels[offset + 1] = Math.round(color[1])
      pixels[offset + 2] = Math.round(color[2])
      pixels[offset + 3] = Math.round(plate * 255)
    }
  }
  return pixels
}

/**
 * Tray icon: white mic ringed by a dark edge, so it survives a light taskbar
 * as well as a dark one. `badge` adds a recording dot or pause bars in the
 * lower right; a paused icon is also dimmed.
 */
function renderTrayIcon(size, badge = 'none') {
  const pixels = Buffer.alloc(size * size * 4)
  const feather = 1.4 / size
  // Thinner at 16px, where a full-width stroke closes up the shape.
  const stroke = size <= 16 ? 0.044 : 0.05
  const edge = size <= 16 ? 0.022 : 0.026
  const dim = badge === 'paused' ? 0.45 : 1

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size
      const py = (y + 0.5) / size
      // With a badge the microphone moves left to make room for it.
      const shift = badge === 'none' ? 0 : 0.09
      const distance = micDistance(px + shift, py)
      let core = coverage(distance - stroke, feather) * dim
      let halo = coverage(distance - stroke - edge, feather) * (badge === 'paused' ? 0.6 : 1)

      if (badge !== 'none') {
        const mark =
          badge === 'recording'
            ? Math.hypot(px - 0.79, py - 0.78) - 0.15
            : Math.min(
                roundedRectDistance(px, py, 0.66, 0.6, 0.74, 0.94, 0.03),
                roundedRectDistance(px, py, 0.82, 0.6, 0.9, 0.94, 0.03)
              )
        const markCore = coverage(mark, feather)
        const markHalo = coverage(mark - edge * 1.4, feather)
        // The badge is drawn over the mic, cutting a dark gap around itself.
        core = core * (1 - markHalo) + markCore
        halo = Math.max(halo, markHalo)
      }

      const alpha = Math.min(1, halo)
      const white = alpha > 0 ? Math.min(1, core) / Math.max(core, alpha) : 0
      const r = BLACK[0] + (WHITE[0] - BLACK[0]) * white
      const offset = (y * size + x) * 4
      pixels[offset] = Math.round(r)
      pixels[offset + 1] = Math.round(r)
      pixels[offset + 2] = Math.round(r)
      pixels[offset + 3] = Math.round(alpha * 255)
    }
  }
  return pixels
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // truecolour with alpha
  // Each scanline is prefixed with filter type 0 (none).
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** Vista-era .ico files may embed PNGs directly, so no BMP encoder is needed. */
function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)

  let offset = 6 + entries.length * 16
  const directory = []
  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[4] = 1 // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    directory.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...directory, ...entries.map((e) => e.png)])
}

mkdirSync(join(root, 'resources'), { recursive: true })
mkdirSync(join(root, 'build'), { recursive: true })

writeFileSync(join(root, 'resources', 'tray.png'), encodePng(32, renderTrayIcon(32)))
writeFileSync(join(root, 'resources', 'tray@16.png'), encodePng(16, renderTrayIcon(16)))
writeFileSync(
  join(root, 'resources', 'tray-recording.png'),
  encodePng(32, renderTrayIcon(32, 'recording'))
)
writeFileSync(join(root, 'resources', 'tray-paused.png'), encodePng(32, renderTrayIcon(32, 'paused')))
// The window icon shows in the taskbar, so it uses the app plate, not the tray glyph.
writeFileSync(join(root, 'resources', 'app.png'), encodePng(256, renderAppIcon(256)))

const icoSizes = [16, 32, 48, 64, 128, 256]
writeFileSync(
  join(root, 'build', 'icon.ico'),
  encodeIco(icoSizes.map((size) => ({ size, png: encodePng(size, renderAppIcon(size)) })))
)

console.log('icons written: resources/tray*.png, resources/app.png, build/icon.ico')
