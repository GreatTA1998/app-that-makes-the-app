<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    onClickOutside,
    children
  }: {
    onClickOutside: () => void
    children: Snippet
  } = $props()

  function onpointerdown (e: PointerEvent) {
    if (e.button !== 0) return
    onClickOutside()
  }
</script>

<div class="modular-layer">
  <button
    type="button"
    class="dismiss"
    tabindex="-1"
    aria-label="Close"
    {onpointerdown}
  ></button>
  {@render children()}
</div>

<style>
  .modular-layer {
    position: fixed;
    inset: 0;
    z-index: 1000;
  }

  .dismiss {
    position: absolute;
    inset: 0;
    margin: 0;
    border: 0;
    padding: 0;
    background: transparent;
    cursor: default;
  }
</style>
