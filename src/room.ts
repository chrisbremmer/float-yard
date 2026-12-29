import {Duel} from './duel.ts'
import {openRoom,type Room} from './platform.ts'
import type {Input, Snapshot, DuelEvent} from './protocol.ts'

const timeout=4000
const stepMs=1000/120
const wireMs=40
type Guest = {kind:'guest',rev:number,session:number,time:number,ready:number,epoch:number,inputs:Input[]}
type Host = {kind:'host',rev:number,session:number,guest:string|null,echo:number,state:Snapshot,recent:{tick:number,events:DuelEvent[]}[]}
type Peer = {peer:string,presence:Record<string,unknown>}

function validState(s:Snapshot){
  return s?.type==='state'&&Number.isSafeInteger(s.tick)&&Number.isSafeInteger(s.epoch)
    &&['waiting','countdown','live','over'].includes(s.phase)
    &&Array.isArray(s.score)&&Array.isArray(s.events)&&s.events.every(e=>e&&(e.seat===0||e.seat===1))
    &&Array.isArray(s.ready)&&Array.isArray(s.players)&&s.players.length===2
    &&s.players.every(f=>f?.p&&f.gun&&Number.isSafeInteger(f.ack)&&
      [f.p.x,f.p.y,f.p.z,f.p.yaw,f.p.pitch,f.hp,f.gun.ammo].every(Number.isFinite))
}

// Provide the net client with a socket-shaped local mailbox. Nothing leaves
// the artifact except through the native room's bounded presence channel.
export function roomSocket(host:boolean,code:string):WebSocket{
  let room:Room|undefined
  let game:Duel|undefined
  let timer:ReturnType<typeof setInterval>|undefined
  let closed=false, welcomed=false
  const session=crypto.getRandomValues(new Uint32Array(1))[0]
  let peer:string|null=null, remoteSession=-1, remoteRev=-1
  let lastSeen=performance.now(), lastTick=0, lastPublish=-Infinity
  let rev=0, ready=0, time=0, epoch=0, echo=0, lastEventTick=-1
  let inputs:Input[]=[]
  const recent:Host['recent']=[]
  const socket={
    bufferedAmount:0,readyState:0,
    onopen:null as null|(()=>void),
    onclose:null as null|((event:{code:number})=>void),
    onmessage:null as null|((event:{data:string})=>void),
    close(){
      if(closed)return
      closed=true
      socket.readyState=3
      clearInterval(timer)
      void room?.leave().catch(()=>{})
    },
    send(raw:string){
      const m=JSON.parse(raw)
      if(m.type==='join'){
        if(host){
          game=new Duel(m.gravity)
          game.connect(0)
          welcome()
        }
      }else if(m.type==='ping'){
        if(host)deliver({type:'pong',time:m.time})
        else time=m.time
      }else if(game)game.receive(0,m)
      else if(m.type==='ready')ready++
      else if(m.type==='input'){
        if(epoch!==m.epoch)inputs=[]
        epoch=m.epoch
        inputs=inputs.concat(m.inputs).slice(-16)
      }
    },
  }
  function deliver(message:object){
    if(!closed)socket.onmessage?.({data:JSON.stringify(message)})
  }
  function welcome(){
    welcomed=true
    deliver({type:'welcome',seat:host?0:1})
  }
  function fail(message:string){
    deliver({type:'error',message})
    socket.close()
  }
  function retry(){
    socket.close()
    socket.onclose?.({code:1006})
  }
  function disconnect(){
    game?.disconnect(1)
    peer=null
    remoteRev=remoteSession=-1
    ready=echo=0
    recent.length=0
  }
  function poll(peers:readonly Peer[],now:number){
    for(const entry of peers){
      if(entry.peer===room!.peer)continue
      const packet=entry.presence?.duel as Guest|Host|undefined
      if(!packet||!Number.isSafeInteger(packet.rev)||!Number.isSafeInteger(packet.session))continue
      if(host&&packet.kind==='host'&&packet.session!==session){
        if(!peer&&validState(packet.state))return fail('Code already in use. Create another room.')
        continue
      }
      if(peer!==null&&entry.peer!==peer)continue
      if(peer&&packet.session===remoteSession&&packet.rev<=remoteRev)continue
      if(game&&packet.kind==='guest'){
        if(!Number.isSafeInteger(packet.ready)||!Number.isFinite(packet.time)||!Array.isArray(packet.inputs))continue
        if(peer&&packet.session!==remoteSession)disconnect()
        if(!peer)game.connect(1)
        if(packet.ready>ready){
          game.receive(1,{type:'ready'})
          ready=packet.ready
        }
        echo=packet.time
        if(packet.inputs.length)game.receive(1,{type:'input',epoch:packet.epoch,inputs:packet.inputs})
      }else if(!host&&packet.kind==='host'&&validState(packet.state)){
        if(peer&&packet.session!==remoteSession)return retry()
        if(packet.guest!==room!.peer){
          if(packet.guest!==null&&now-lastSeen>timeout)return fail('Room is full.')
          continue
        }
        if(!welcomed)welcome()
        if(packet.echo===time&&time&&packet.echo!==echo){
          echo=packet.echo
          deliver({type:'pong',time:echo})
        }
        const state=packet.state
        inputs=inputs.filter(i=>state.epoch===epoch&&i.n>state.players[1].ack)
        // Recover events skipped when presence coalesces updates.
        if(Array.isArray(packet.recent)&&lastEventTick>=0){
          for(const frame of packet.recent){
            if(frame&&frame.tick>lastEventTick&&frame.tick<state.tick&&Array.isArray(frame.events))
              deliverEvents(state,frame.events)
          }
        }
        lastEventTick=state.tick
        deliver({...state,connected:true})
      }else continue
      peer=entry.peer
      remoteRev=packet.rev
      remoteSession=packet.session
      lastSeen=now
      break
    }
  }
  function deliverEvents(state:Snapshot,events:DuelEvent[]){
    state.events=[...events.filter(e=>e&&(e.seat===0||e.seat===1)),...state.events]
  }
  async function publish(data:Guest|Host){
    if(closed||!room)return
    const patch={duel:data}
    if(data.kind==='host'){
      const bytes=()=>new TextEncoder().encode(JSON.stringify(patch)).length
      while(bytes()>4000&&data.recent.length)data.recent.shift()
      while(bytes()>4000&&data.state.events.length)data.state.events.shift()
    }
    try{await room.presence(patch)}catch{if(!closed)fail('Unable to publish room updates. Reopen this game.')}
  }
  function run(){
    if(closed||!room)return
    const now=performance.now()
    poll(room.peers(),now)
    if(closed)return
    if(now-lastSeen>timeout){
      if(peer&&game)disconnect()
      else if(!host&&welcomed)return retry()
      else if(!host&&now-lastSeen>10000)return fail('Host not found. Check room code.')
    }
    if(game){
      lastTick=Math.max(now-125,lastTick)
      while(lastTick+stepMs<=now){game.step();lastTick+=stepMs}
    }
    if(now-lastPublish<wireMs)return
    lastPublish=now
    rev++
    if(game){
      const state=game.snapshot()
      deliver({...state,connected:peer!==null})
      void publish({kind:'host',rev,session,guest:peer,echo,state,recent:[...recent]})
      if(state.events.length)recent.push({tick:state.tick,events:state.events})
      while(recent.length&&state.tick-recent[0].tick>18)recent.shift()
    }else void publish({kind:'guest',rev,session,time,ready,epoch,inputs})
  }
  void openRoom().then(async root=>{
    if(closed)return
    room=await root.join('float-yard-'+code)
    if(closed){await room.leave();return}
    socket.readyState=1
    lastSeen=lastTick=performance.now()
    socket.onopen?.()
    timer=setInterval(run,8)
    run()
  }).catch(()=>fail('Could not join. Check that room access is enabled.'))
  return socket as unknown as WebSocket
}
