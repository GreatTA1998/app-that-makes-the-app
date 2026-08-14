<script module>
  let highest = 0
</script>

<script lang="ts">
  import ModularLayer from '$lib/components/ModularLayer.svelte'
  import type { Snippet } from 'svelte'

  let {
    onExit,
    labelledBy,
    children
  }: {
    onExit: () => void
    labelledBy?: string
    children: Snippet
  } = $props()

  const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'

  let currentLayer = 0
  let popupEl: HTMLDivElement | undefined

  const attachPopup = (node: HTMLDivElement) => {
    popupEl = node
    currentLayer = ++highest
    if (highest === 1) document.body.style.overflow = 'hidden'

    const toFocus = node.querySelector<HTMLElement>(FOCUSABLE)
    queueMicrotask(() => (toFocus ?? node).focus())

    return () => {
      if (popupEl === node) popupEl = undefined
      highest--
      if (highest === 0) document.body.style.overflow = ''
    }
  }

  function onkeydown (e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (!document.querySelector(':popover-open') && highest === currentLayer) {
        e.preventDefault()
        onExit()
      }
      return
    }

    if (e.key !== 'Tab' || !popupEl || highest !== currentLayer) return

    const nodes = [...popupEl.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.hasAttribute('disabled') && el.tabIndex !== -1
    )
    if (nodes.length === 0) {
      e.preventDefault()
      popupEl.focus()
      return
    }

    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
</script>

<svelte:window {onkeydown} />

<ModularLayer onClickOutside={onExit}>
  <div
    {@attach attachPopup}
    class="base-popup hide-scrollbar"
    role="dialog"
    aria-modal="true"
    aria-labelledby={labelledBy}
    tabindex="-1"
  >
    {@render children()}
  </div>
</ModularLayer>

<style>
  .base-popup {
    overscroll-behavior: contain;

    width: fit-content;
    height: fit-content;
    max-height: calc(100dvh - 2rem);
    overflow-y: auto;

    position: fixed;
    z-index: 1;
    margin: auto;
    inset: 0;

    border-radius: 24px;
    background: white;

    box-shadow: 0px 0px 0px 9999px rgba(0, 0, 0, 0.8);
  }

  .base-popup:focus {
    outline: none;
  }

  .hide-scrollbar {
    scrollbar-width: none;
  }

  .hide-scrollbar::-webkit-scrollbar {
    display: none;
  }
</style>
