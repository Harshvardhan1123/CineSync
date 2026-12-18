import { useEffect, useState } from 'react'

/**
 * Slow cross-fading slideshow of low-opacity stills behind the landing page.
 * The images sit underneath the existing ambient gradients so the page keeps
 * its current look, with the artwork only faintly visible.
 */
const IMAGES = [
  '/backgrounds/cine-1.webp',
  '/backgrounds/cine-2.webp',
  '/backgrounds/cine-3.webp',
  '/backgrounds/cine-4.webp',
]

const INTERVAL_MS = 7000
const FADE_MS = 1900
const IMAGE_OPACITY = 0.11

export function LandingSlideshow() {
  const [index, setIndex] = useState(0)
  const [animate, setAnimate] = useState(true)

  // Respect reduced-motion preferences: keep a single still, no cycling.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (query?.matches) setAnimate(false)
  }, [])

  useEffect(() => {
    if (!animate || IMAGES.length < 2) return
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % IMAGES.length)
    }, INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [animate])

  // Warm the cache so each fade starts with the image already decoded.
  useEffect(() => {
    for (const src of IMAGES) {
      const image = new Image()
      image.src = src
    }
  }, [])

  // Fixed to the viewport so the artwork stays put while the page scrolls.
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
      {IMAGES.map((src, position) => (
        <div
          key={src}
          data-slide={position}
          className="absolute inset-0 bg-[length:100%_auto] bg-center bg-no-repeat"
          style={{
            backgroundImage: `url(${src})`,
            opacity: position === index ? IMAGE_OPACITY : 0,
            transition: animate ? `opacity ${FADE_MS}ms ease-in-out` : undefined,
          }}
        />
      ))}
    </div>
  )
}
