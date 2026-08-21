<script lang="ts">
  import { getStorage, ref, getBytes } from 'firebase/storage'
  import rrwebPlayer from 'rrweb-player'
  import 'rrweb-player/dist/style.css'

  let { uid = '' } = $props()

  function playerStage (id: string) {
    return (node: HTMLElement) => {
      if (!id) return
      let player: { $destroy: () => void } | undefined
      let cancelled = false
      getBytes(ref(getStorage(), `rrweb/${id}.json`)).then((bytes) => {
        if (cancelled) return
        const events = JSON.parse(new TextDecoder().decode(bytes))
        player = new rrwebPlayer({
          target: node,
          props: {
            events,
            width: node.clientWidth,
            height: Math.max(node.clientHeight, 280),
            autoPlay: false,
            showController: true
          }
        })
      })
      return () => {
        cancelled = true
        player?.$destroy()
      }
    }
  }
</script>

<div {@attach playerStage(uid)} class="min-h-[280px] overflow-hidden rounded-md bg-neutral-900"></div>
