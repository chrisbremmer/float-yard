type Peer = {peer:string, presence:Record<string,unknown>}
export interface Room {
  peer:string
  join(name:string):Promise<Room>
  peers():readonly Peer[]
  presence(patch:Peer['presence']):Promise<void>
  leave():Promise<void>
}

const runtime = (globalThis as typeof globalThis & {
  claude?:{use(name:'room'):Promise<Room>}
}).claude
export const local = !runtime && window.top === window &&
  (location.protocol==='file:' || ['localhost','127.0.0.1','[::1]'].includes(location.hostname))

export async function openRoom():Promise<Room> {
  if(runtime) return runtime.use('room')
  if(!local) throw Error('Open the shared Claude Artifact to play online.')
  // Offline development only. Never show a local lobby as an online room.
  const peer = crypto.getRandomValues(new Uint32Array(4)).join('-')
  function channel(name?:string):Room {
    const bus = name ? new BroadcastChannel('float-yard-'+name) : null
    const others = new Map<string,Peer>()
    let presence:Peer['presence']={}
    if(bus) bus.onmessage=({data})=>{
      if(data.presence) others.set(data.peer,data)
      else others.delete(data.peer)
    }
    return {
      peer,
      join:async id=>channel(id),
      peers:()=>Array.from(others.values()),
      async presence(patch){
        presence={...presence,...patch}
        if(new TextEncoder().encode(JSON.stringify(presence)).length>4096) throw Error('Room update too large')
        bus?.postMessage({peer,presence})
      },
      async leave(){
        bus?.postMessage({peer})
        bus?.close()
      }
    }
  }
  return channel()
}
