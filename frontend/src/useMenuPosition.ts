import { useLayoutEffect, type RefObject } from 'react'

// Menus in scrollable lists should stay inside the app at either edge.
export function useMenuPosition(open: boolean, setOpen: (open:boolean)=>void,
  trigger: RefObject<HTMLButtonElement>, popup: RefObject<HTMLDivElement>) {
  useLayoutEffect(() => {
    if (!open) return
    const menu = popup.current
    const button = trigger.current
    const scroller = button?.closest('.page-scroll')
    if (!menu || !button || !scroller) return
    const position = () => {
      const area = scroller.getBoundingClientRect()
      const anchor = button.getBoundingClientRect()
      const height = menu.offsetHeight
      const below = anchor.bottom + 4
      const above = anchor.top - height - 4
      // On very short windows the menu may need to overlap the header.
      const top = below + height <= area.bottom ? below : Math.max(4, above)
      menu.style.top = top + 'px'
      menu.style.left = Math.max(4, anchor.right - menu.offsetWidth) + 'px'
    }
    const close = () => setOpen(false)
    position()
    const observer = new ResizeObserver(position)
    observer.observe(scroller)
    observer.observe(menu)
    scroller.addEventListener('scroll', close)
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', close)
    }
  }, [open, setOpen, trigger, popup])
}
