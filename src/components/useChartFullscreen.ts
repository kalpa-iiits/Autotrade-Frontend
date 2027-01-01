import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

export function useChartFullscreen() {
  const panel = useRef<HTMLDivElement>(null)
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  const [fullscreen, setFullscreen] = useState<'native' | 'expanded' | null>(null)

  useEffect(() => {
    function syncFullscreen() {
      const active = panel.current !== null && document.fullscreenElement === panel.current
      setFullscreen((mode) => active ? 'native' : mode === 'native' ? null : mode)
    }
    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  useEffect(() => {
    if (fullscreen !== 'expanded') return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    fullscreenButton.current?.focus()
    return () => { document.body.style.overflow = previousOverflow }
  }, [fullscreen])

  async function toggleFullscreen() {
    const element = panel.current
    if (!element) return
    if (document.fullscreenElement === element) {
      await document.exitFullscreen().catch(() => undefined)
      return
    }
    if (fullscreen === 'expanded') {
      setFullscreen(null)
      return
    }
    if (element.requestFullscreen) {
      try {
        await element.requestFullscreen()
        return
      } catch {
        // Fill the browser viewport when the fullscreen request is unavailable.
      }
    }
    if (element.isConnected) setFullscreen('expanded')
  }

  function handleExpandedKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (fullscreen !== 'expanded') return
    if (event.key === 'Escape') {
      event.stopPropagation()
      setFullscreen(null)
      fullscreenButton.current?.focus()
    } else if (event.key === 'Tab') {
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary',
      )).filter((control) => !control.closest('[hidden]'))
      const first = controls[0]
      const last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
  }

  return { panel, fullscreenButton, fullscreen, toggleFullscreen, handleExpandedKeys }
}
