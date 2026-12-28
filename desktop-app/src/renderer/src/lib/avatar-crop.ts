/** Menor diferença de opacidade que conta como desenho; abaixo disso é margem transparente. */
const ALPHA_MIN = 16
/** A procura pela margem roda numa cópia pequena: basta para achar a borda e não pesa em fotos grandes. */
const SCAN_SIDE = 256

export interface CropBox {
  x: number
  y: number
  side: number
}

/** Retângulo que contém tudo que não é transparente, em pixels da cópia analisada. */
export function opaqueBounds(pixels: Uint8ClampedArray, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] < ALPHA_MIN) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }
}

/** Maior quadrado central da foto, já sem a margem transparente que alguns PNGs trazem. */
export function avatarCrop(image: HTMLImageElement): CropBox {
  const width = image.naturalWidth
  const height = image.naturalHeight
  const whole = centered(0, 0, width, height)
  const scale = Math.min(1, SCAN_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return whole
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const box = opaqueBounds(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
  if (!box || (box.w === canvas.width && box.h === canvas.height)) return whole
  const rx = width / canvas.width
  const ry = height / canvas.height
  return centered(box.x * rx, box.y * ry, box.w * rx, box.h * ry)
}

function centered(x: number, y: number, width: number, height: number): CropBox {
  const side = Math.min(width, height)
  return { x: x + (width - side) / 2, y: y + (height - side) / 2, side }
}
