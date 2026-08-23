<script lang="ts">
  import { getStorage, ref, getBytes, listAll } from 'firebase/storage'
  import rrwebPlayer from 'rrweb-player'
  import 'rrweb-player/dist/style.css'

  let { uid = '' } = $props()

  async function loadEvents (id: string) {
    const listed = await listAll(ref(getStorage(), `rrweb/${id}`))
    if (listed.items.length) {
      return (await Promise.all(
        listed.items
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item) => getBytes(item).then((bytes) => JSON.parse(new TextDecoder().decode(bytes))))
      )).flat()
    }
    return JSON.parse(new TextDecoder().decode(await getBytes(ref(getStorage(), `rrweb/${id}.json`))))
  }

  function play (events: any[]) {
    return (node: HTMLElement) => {
      const player = new rrwebPlayer({
        target: node,
        props: {
          events,
          width: Math.max(node.clientWidth, 280),
          height: Math.max(node.clientHeight, 280),
          autoPlay: true,
          showController: true
        }
      })
      return () => {
        try { player.getReplayer().destroy() } catch {}
        player.$destroy()
        node.replaceChildren()
      }
    }
  }
</script>

<div class="min-h-[280px] overflow-hidden rounded-md bg-neutral-900">
  {#await uid ? loadEvents(uid) : Promise.reject()}
    <div class="min-h-[280px]"></div>
  {:then events}
    <div class="min-h-[280px]" {@attach play(events)}></div>
  {:catch}
    <p class="grid min-h-[280px] place-items-center text-[15px] text-neutral-500">No recording</p>
  {/await}
</div>
