import {test} from 'node:test'
import assert from 'node:assert/strict'
import {geometryParameters} from '@fullmeta/geometry'

test('shared dimensions scale from the authored mesh and preserve the contact plane',()=>{
 const node=(y,size)=>({
  position:{x:0,y,z:0},scale:{x:1,y:1,z:1},
  userData:{plotstudio:{pivot:[0,0,0],scale:{x:'side',z:'side',y:size}}}
 })
 const lower=node(-1,'bottom'),upper=node(2,'top')
 const scene={userData:{plotstudio:{version:1,parameters:{
  side:{base:6,unit:'mm'},bottom:{base:2},top:{base:4,maxParameter:'side'}
 }}},traverse(fn){[lower,upper].forEach(fn)}}
 const params=geometryParameters(scene)
 const values=(side,bottom,top)=>Object.entries({side,bottom,top}).map(([symbol,n])=>({symbol,parameter:true,expression:String(n)}))
 for(let i=0;i<3;i++){
  params.apply(values(12,3,8))
  assert.equal(lower.scale.z,2)
  assert.equal(upper.scale.x,2)
  assert.equal(lower.position.y+lower.scale.y,0)
  assert.equal(upper.position.y-2*upper.scale.y,0)
  params.apply([])
  assert.equal(upper.position.y,2)
  assert.equal(lower.position.y,-1)
 }
 assert.throws(()=>params.apply(values(6,0,4)),/positive/)
 assert.throws(()=>params.apply(values(6,2,9)),/exceed/)
 assert.equal(upper.position.y,2)
 assert.equal(geometryParameters({userData:{}}),null)
})
