import {drawHUD,resizeHUD} from './hud'
import * as T from 'three'
import { yard } from './yard'
import { panorama } from './sky'
import { createActor } from './actor'
import { createWeapon } from './weapon'

const view=document.querySelector<HTMLCanvasElement>('#view')!
const renderer=new T.WebGLRenderer({canvas:view,antialias:true})
const scene=new T.Scene(), arms=new T.Scene()
const camera=new T.PerspectiveCamera(62.2,4/3,.04,170)
const hands=new T.PerspectiveCamera(60,4/3,.01,10)
const sky=panorama()
const sun=new T.DirectionalLight(0xffffff,2)
sun.position.set(-.36,1,-.41)
const actor=createActor(),gun=createWeapon()
scene.add(sky,yard(),actor.group,sun,new T.HemisphereLight(0xffffff,0xbba592,1.65))
arms.add(gun)
camera.position.set(0,7.6,0)
camera.rotation.order='YXZ'
camera.rotation.x=-.325
actor.group.position.set(-2.74,6.00,-8.3)
renderer.autoClear=false
function render(){
  sky.position.copy(camera.position)
  renderer.clear()
  renderer.render(scene,camera)
  renderer.clearDepth()
  renderer.render(arms,hands)
}
function resize(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5))
  renderer.setSize(innerWidth,innerHeight,false)
  for(const c of [camera,hands]){
    c.aspect=innerWidth/innerHeight;c.updateProjectionMatrix()
  }
  resizeHUD();drawHUD(0,0,false);render()
}
window.addEventListener('resize',resize)
resize()
