import * as THREE from 'three'

// A small articulated model. Coordinates are in metres, right hand on +Z.
// Each moving part batches its clothing and equipment into one draw.
type Point = [number, number, number]
type Ring = [height: number, depth: number, width: number, forward?: number, tone?: number]
const vec = (a: Point) => new THREE.Vector3(...a)
const up = new THREE.Vector3(0, 1, 0)

function clothGrain() {
  let seed = 710
  const rand = () => ((seed = Math.imul(16807, seed) >>> 0) / 4294967296)
  const pixels = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const grain = rand()
    const x = (i / 4) % 64, y = Math.floor(i / 256)
    const weave = 12*Math.sin(x*.58 + y*.42) + 8*Math.cos(y*.98 - x*.32)
    const c = Math.min(255,162 + 105 * grain + weave)
    pixels.set([c,c,c,255], i)
  }
  const map = new THREE.DataTexture(pixels,64,64)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipMapLinearFilter
  map.needsUpdate = true
  return map
}

const navy = 0x303046, deep = 0x242433, canvas = 0x282623, seam = 0x171618
const hair = 0x231d19, skin = 0x9c6841, iron = 0x292726

class Part {
  positions: number[] = []
  colors: number[] = []
  uv: number[] = []
  // Bake coarse facet shading into the model. No moving point lights or
  // shadows needed for the distant figure.
  triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: number,
           tones = [1,1,1]) {
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const base = new THREE.Color(color)
    const light = Math.max(.24, .81 + .68 * normal.y - .24 * normal.x + .12 * normal.z)
      + .46 * Math.pow(Math.max(0,normal.y*.7+normal.z*.7), 7)
    ;[a,b,c].forEach((p,i) => {
      this.positions.push(p.x,p.y,p.z)
      const shade = tones[i] * light
      this.colors.push(base.r * shade, base.g * shade, base.b * shade)
      this.uv.push((p.x + .68*p.z) * 1.8, (p.y - .52*p.z)*1.8)
    })
  }

  // Cross-section loft. Use a separate radius on each axis, and vary the
  // centre and darkness of each ring to describe seams and cloth folds.
  profile(at: Point, color: number, rings: Ring[], n = 9, orient?: THREE.Quaternion) {
    const origin = vec(at)
    const rows = rings.map(([h,d,w,x=0]) => Array.from({length:n},(_,i) => {
      const angle = (i+.5) * Math.PI*2/n
      const v = new THREE.Vector3(x+d*Math.cos(angle),h,w*Math.sin(angle))
      if (orient) v.applyQuaternion(orient)
      return v.add(origin)
    }))
    for (let j=1;j<rows.length;j++) {
      const a = rows[j-1], b = rows[j]
      const l = rings[j-1][4] ?? 1, h = rings[j][4] ?? 1
      for (let i=0;i<n;i++) {
        const k = (i+1)%n
        this.triangle(a[i], b[i], a[k], color, [l,h,l])
        this.triangle(b[i], b[k], a[k], color, [h,h,l])
      }
    }
    const first = rows[0], last = rows[rows.length-1]
    for (let i=1;i<n-1;i++) {
      this.triangle(first[0], first[i], first[i+1], color)
      this.triangle(last[0], last[i+1], last[i], color)
    }
  }
  box(at: Point, dims: Point, color: number, tilt=0) {
    const g = new THREE.BoxGeometry(...dims).toNonIndexed()
    g.rotateZ(tilt).translate(...at)
    const point = (i:number) => new THREE.Vector3().fromBufferAttribute(g.attributes.position,i)
    for (let i=0;i<36;i+=3) this.triangle(point(i),point(i+1),point(i+2),color)
    g.dispose()
  }
  segment(from: Point,to: Point, r: number, color:number, n=7) {
    const axis = vec(to).sub(vec(from))
    const h = axis.length()
    this.profile(from, color, [[0,r*.74,r*.74],[h*.2,r,r],[h*.8,r,r],[h,r*.8,r*.8]],n,
      new THREE.Quaternion().setFromUnitVectors(up,axis.normalize()))
  }
  build(material: THREE.Material) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3))
    geo.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3))
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2))
    return new THREE.Mesh(geo,material)
  }
}

function upperBody() {
  const p = new Part()
  // Centre of hips is the local origin. The shoulder leans into the stock.
  p.profile([0,0,0],navy,[[-.123,.07,.146],[-.07,.129,.166],[.046,.137,.161,.018],[.15,.114,.15,.04,.54],[.31,.13,.2,.09],[.43,.126,.211,.136],[.49,.07,.131,.163]])
  p.profile([0,0,0],seam,[[.087,.147,.174,.035],[.137,.15,.183,.055],[.324,.166,.216,.108],[.419,.148,.207,.13],[.47,.111,.164,.144]],10)
  for (const s of [-1,1]) {
    p.box([.122,.348,s*.196],[.168,.144,.035],canvas,-.3)
    p.box([.168,.358,s*.216],[.033,.178,.016],0x3a3530,-.28)
    p.box([.16,.309,s*.223],[.055,.03,.016],seam,-.28)
    p.box([.2,.405,s*.163],[.105,.153,.056],iron,-.31)
    for (let i=0;i<3;i++) {
      const x = .09*i-.029
      p.box([x,.21-.029*i,s*.184],[.08,.135,.054],canvas,-.23)
      p.box([x,.191-.029*i,s*.212],[.021,.034,.006],0x151518,-.2)
      p.box([x+.011,.253-.029*i,s*.19],[.081,.043,.062],0x332f2a,-.23)
    }
    p.box([.213,.173,s*.069],[.076,.153,.115],canvas,-.24)
    p.box([.223,.213,s*.069],[.08,.06,.12],0x302e29,-.24)
  }
  p.box([-.039,.317,0],[.064,.2,.27],canvas,-.26)

  // Jaw, nose, ears and the brim of a dark patrol cap.
  p.segment([.177,.454,0],[.24,.571,0],.079,0x70462f)
  p.profile([.261,.49,0],skin,[[0,.063,.051,.034,.28],[.044,.093,.085,.014,.54],[.065,.099,.09,.01,1.12],[.105,.108,.09,0,.82],[.175,.099,.092],[.207,.064,.053]],10)
  p.profile([.366,.55,0],skin,[[0,.019,.018],[.021,.026,.017],[.062,.005,.009,-.02]],6)
  p.box([.359,.538,0],[.01,.006,.059],0x512f22)
  p.profile([.216,.56,0],hair,[[0,.065,.081],[.103,.088,.095]])
  for (const s of [-1,1]) {
    p.segment([.24,.557,s*.09],[.237,.605,s*.093],.025,skin)
    p.box([.347,.603,s*.051],[.016,.012,.033],0x150e0c)
    p.box([.341,.617,s*.052],[.032,.013,.055],hair,-.27)
    p.box([.266,.611,s*.088],[.02,.073,.011],hair)
  }
  p.profile([.257,.62,0],0x19191e,[[0,.128,.11,0,.55],[.019,.131,.118],[.034,.119,.111,0,.76],[.081,.116,.11,-.01],[.104,.077,.07,-.023],[.111,.037,.04,-.022]],10)
  p.box([.345,.63,0],[.093,.018,.163],seam,-.10)

  // Far arm, near arm and fingerless gloves.
  for (const s of [-1,1]) {
    const shoulder:Point = [.121,.422,s*.189]
    const elbow:Point = s===1 ? [.272,.341,.255] : [.41,.297,-.142]
    const wrist:Point = s===1 ? [.438,.42,.102] : [.591,.407,.054]
    p.segment(shoulder,elbow,.089,s===1 ? navy : deep)
    p.box([.124,.42,s*.273],[.064,.064,.009],deep,-.39)
    p.box([.125,.438,s*.281],[.055,.011,.007],0x525265,-.39)
    p.profile(shoulder,navy,[[-.091,.068,.05],[.015,.102,.091],[.084,.056,.061]])
    p.segment(elbow,wrist,.067,s===1 ? navy : deep)
    p.segment(elbow,[elbow[0]+.035,elbow[1]+.024,elbow[2]],.074,0x2f2e42)
    const hand:Point = s===1 ? [.483,.431,.103] : [.647,.442,.076]
    p.segment(wrist,hand,.048,0x1e1b19)
    p.segment(hand,[hand[0]+.045,hand[1]+.015,hand[2]],.031,skin)
    for (let i=0;i<3;i++) p.box([hand[0]+.019*i,.446,hand[2]+.029],[.015,.029,.016],skin)
  }
  // Stock, receiver, magazine, front sight and barrel.
  p.box([.307,.464,.09],[.25,.064,.044],iron,.053)
  p.box([.51,.477,.09],[.217,.071,.056],iron)
  p.box([.517,.493,.119],[.137,.014,.007],0x544d48)
  p.box([.389,.509,.09],[.018,.042,.017],iron)
  p.box([.68,.47,.09],[.18,.052,.05],0x24231f)
  p.box([.475,.524,.09],[.071,.024,.021],seam)
  p.box([.438,.418,.09],[.043,.093,.033],seam,.24)
  p.box([.561,.404,.09],[.066,.117,.042],seam,.23)
  p.box([.8,.476,.09],[.298,.021,.02],seam)
  p.box([.754,.494,.09],[.016,.057,.015],iron)
  p.box([.933,.476,.09],[.047,.028,.028],seam)
  return p
}

function legPieces(side: number) {
  const thigh = new Part(), shin = new Part(), boot = new Part()
  // Leg pieces run from 0 to 1 along local Y and are posed joint-to-joint.
  thigh.profile([0,0,0],side===1 ? navy : deep,[[-.11,.094,.084],[.09,.13,.109],[.41,.116,.108],[.6,.096,.097,0,.61],[.67,.105,.098],[.84,.09,.087],[1.04,.095,.089],[1.17,.049,.047]],9)
  thigh.box([0,.45,.09*side],[.15,.35,.05],0x272638)
  thigh.box([0,.297,.11*side],[.155,.086,.032],navy)
  thigh.box([0,.34,.119*side],[.152,.015,.012],0x191a28)
  thigh.box([0,.46,.115*side],[.012,.209,.009],0x353449)
  thigh.profile([0,0,0],deep,[[.726,.103,.099],[.763,.1,.097]],9)
  shin.profile([0,0,0],side===1 ? navy : deep,[[-.13,.05,.06],[0,.101,.094],[.25,.084,.089],[.3,.096,.096,0,.6],[.56,.085,.083],[.61,.097,.086],[.69,.081,.082,0,.6]])
  shin.profile([0,0,0],seam,[[.58,.085,.081],[.65,.088,.083],[.716,.081,.077],[.888,.069,.069],[1.06,.07,.071]])
  for (let i=0;i<3;i++) shin.box([-.073,.695+.075*i,0],[.019,.021,.081],canvas)
  boot.profile([0,0,0],0x141315,[[-.112,.154,.068,.055],[-.087,.154,.068,.055],[-.078,.153,.067,.055]],10)
  boot.profile([0,0,0],0x211e1d,[[-.086,.153,.067,.055],[-.045,.153,.068,.055],[-.028,.123,.067,.034],[.031,.075,.065],[.056,.072,.06]],10)
  return [thigh,shin,boot]
}

export function createActor() {
  const group = new THREE.Group()
  const m = new THREE.MeshBasicMaterial({map:clothGrain(), vertexColors:true})
  const torso = upperBody().build(m)
  group.add(torso)
  const legs = [-1,1].map(s => {
    const [thigh,shin,boot] = legPieces(s).map(p => p.build(m))
    group.add(thigh,shin,boot)
    return {s,thigh,shin,boot}
  })
  const direction = new THREE.Vector3()
  function link(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3) {
    direction.subVectors(end,start)
    mesh.position.copy(start)
    mesh.scale.y = direction.length()
    // Keep the pocket on the outside as each knee passes through vertical.
    direction.normalize()
    mesh.rotation.set(Math.asin(direction.z),0,Math.atan2(-direction.x,direction.y),'ZXY')
  }
  const hip = new THREE.Vector3(), knee = new THREE.Vector3(), ankle = new THREE.Vector3()
  function pose(t:number,tuck:number) {
    const k = THREE.MathUtils.clamp(tuck,0,1)
    const h = 1.034-.522*k
    torso.position.y = h + .004*Math.sin(t*3.4)
    torso.rotation.z = .079*(1-k) + .012*Math.sin(t*2.4)
    for (const {s,thigh,shin,boot} of legs) {
      hip.set(0,h,s*.095)
      ankle.set(-s*.162*(1-k)+k*(.127+s*.011),.112+.073*k,s*(.154-.045*k))
      const length = hip.distanceTo(ankle)
      const bend = Math.sqrt(Math.max(0,.476**2 - length**2*.25))
      knee.lerpVectors(hip,ankle,.5)
      knee.x += bend*(hip.y-ankle.y)/length - (.074 + s*.065)*k
      knee.y += bend*(ankle.x-hip.x)/length - .016*k
      link(thigh,hip,knee)
      link(shin,knee,ankle)
      boot.position.copy(ankle)
      boot.rotation.set(0,-s*.116,-.49*k)
    }
  }
  pose(0,1)
  return {group,pose}
}
