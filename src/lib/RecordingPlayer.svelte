<script lang="ts">
  import { getStorage, ref, getBytes, listAll } from 'firebase/storage'
  import rrwebPlayer from 'rrweb-player'
  import 'rrweb-player/dist/style.css'

  let { uid = '' } = $props()

  function playerStage (id: string) {
    return (node: HTMLElement) => {
      if (!id) return
      let player: { $destroy: () => void } | undefined
      let cancelled = false
      const storage = getStorage()
      listAll(ref(storage, `rrweb/${id}`)).then(async (listed) => {
        let events
        if (listed.items.length) {
          const chunks = await Promise.all(
            listed.items
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((item) => getBytes(item).then((bytes) => JSON.parse(new TextDecoder().decode(bytes))))
          )
          events = chunks.flat()
        } else {
          const bytes = await getBytes(ref(storage, `rrweb/${id}.json`))
          events = JSON.parse(new TextDecoder().decode(bytes))
        }
        if (cancelled) return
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
