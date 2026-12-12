const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const c=vm.createContext({});
for(const name of ['pony-reference','pony-rig'])vm.runInContext(fs.readFileSync(`src/stock_predict_mailer/control/web/modules/${name}.js`,'utf8'),c);
const rig=c.PonyRig,dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
let contacts=0;
for(let seed=0;seed<7;seed++) for(const mode of ['task','贪吃蛇','扫雷','俄罗斯方块','打砖块','绘图']) {
  let previous;
  for(let i=0;i<1320;i++) {
    const a={seed,state:mode==='task'?'running':'idle',pose:'seated',phase:i*.025,idleClock:i/60,deskX:230,deskY:160};
    const arms=rig.arms(a,{x:230,y:230},1,i/60,mode);
    for(const side of ['left','right']) {
      const arm=arms[side];
      assert.ok(arm.reachable,`${mode} ${side} stays within reach`);
      assert.ok(Math.abs(dist(arm.shoulder,arm.elbow)-24)<1e-8,'fixed upper arm');
      assert.ok(Math.abs(dist(arm.elbow,arm.hoof)-25)<1e-8,'fixed forearm');
      if(previous) assert.ok(dist(arm.hoof,previous[side].hoof)<1.4,'no hoof teleport between devices');
    }
    const leftWorld={x:230+arms.left.hoof.x*rig.scale,y:230+arms.left.hoof.y*rig.scale};
    assert.ok(Math.abs(leftWorld.x-(230+rig.desk.keyboard.left.x))<.001);
    assert.ok(leftWorld.y>=160+rig.desk.keyboard.left.y-1 && leftWorld.y<=160+rig.desk.keyboard.left.y+.01,'typing contact height');
    if(arms.operation.mouse>.999) {
      const w={x:230+arms.right.hoof.x*rig.scale,y:230+arms.right.hoof.y*rig.scale};
      assert.ok(dist(w,{x:230+rig.desk.mouse.x,y:160+rig.desk.mouse.y})<2,'mouse hoof stays on mouse'); contacts++;
    }
    previous=arms;
  }
}
const unreachable=rig.solve({x:0,y:0},{x:1000,y:0});
assert.equal(unreachable.reachable,false); assert.ok(dist(unreachable.shoulder,unreachable.hoof)<49,'unreachable targets never stretch limb');
let slept=false,paused=false;
for(let i=0;i<47*60;i++) {
  const actor={seed:0,state:'idle',pose:'seated',phase:i/30,idleClock:i/60};
  const face=rig.expression(actor,i/60,'贪吃蛇');
  if(face.sleep>.9) { slept=true;assert.ok(face.blink<.11,'drowsy pony closes its eyes'); }
  if(face.sleep>.1) {paused=true;assert.equal(rig.operation(actor,i/60,'贪吃蛇').input,false,'resting pony pauses typing');}
  assert.equal(rig.expression({...actor,state:'running'},i/60,'task').sleep,0,'task wakes resting pony immediately');
  const legs=rig.legs({...actor,pose:'walking'},0);
  for(const side of ['left','right']) {
    const leg=legs[side];
    assert.equal(leg.elbow,undefined,'leg has a single continuous shape without a knee');
    assert.ok(Math.abs(dist(leg.hip,leg.hoof)-34)<1e-8,'whole leg keeps its length while swinging');
    assert.ok(leg.hoof.y<=.001,'walking hoof never goes beneath the floor');
    assert.ok(Math.abs(leg.hoof.x)<34,'reference stride has a wide, bounded foot envelope');
  }
  for(const pose of ['idle','walking']) {
    const arms=rig.arms({...actor,pose,deskX:230,deskY:160},{x:230,y:280},0,i/60,'screensaver');
    for(const arm of [arms.left,arms.right]) {
      assert.ok(Math.abs(arm.hoof.x)+6.2<25,'standing and walking hooves stay close to the torso');
      assert.ok(Math.abs(arm.elbow.x)<18,'relaxed elbows tuck behind the body');
    }
  }
}
assert.ok(slept&&paused,'idle lifecycle includes observable sleep and input pause');
assert.equal(rig.expression({seed:0,pose:'seated',state:'idle'},40,'贪吃蛇',true).nod,0,'reduced motion suppresses nodding');

const standing={seed:0,pose:'idle',state:'idle',deskX:230,deskY:160};
const sitting={...standing,pose:'seated'};
const origin={x:230,y:230};
const sample=(actor,time,gesture)=>rig.arms(actor,origin,Number(actor.pose==='seated'),time,'扫雷',false,gesture);
for(const [actor,time,name,left,right] of [
  [standing,2,'wave',true,false], [standing,14,'look',false,false],
  [sitting,2,'stretch',true,true], [sitting,14,'think',false,true],
]) {
  const gesture=rig.idleGesture(actor,time);
  assert.equal(gesture.name,name);
  const animated=sample(actor,time,gesture), normal=sample(actor,time,null);
  for(const [side,moved] of [['left',left],['right',right]]) {
    assert.equal(dist(animated[side].hoof,normal[side].hoof)>4,moved,`${name} expected ${side} hoof motion`);
    assert.ok(Math.abs(dist(animated[side].shoulder,animated[side].elbow)-24)<1e-8);
    assert.ok(Math.abs(dist(animated[side].elbow,animated[side].hoof)-25)<1e-8);
  }
  for(const phase of Array.from({length:169},(_,i)=>time-1+i/60)) {
    const joints=sample(actor,phase,rig.idleGesture(actor,phase));
    assert.ok(joints.left.reachable&&joints.right.reachable,`${name} stays reachable throughout`);
  }
  assert.equal(rig.idleGesture(actor,time,true),null,'reduced motion has no idle gesture');
  assert.equal(rig.idleGesture({...actor,state:'running'},time),null,'task preempts the gesture');
  assert.equal(rig.idleGesture({...actor,pose:'walking'},time),null,'walking keeps the traced gait');
  assert.equal(rig.idleGesture({...actor,doorAction:{}},time),null,'door keeps control of hoof contact');
}
assert.notEqual(rig.idleGesture(sitting,2)?.name,rig.idleGesture({...sitting,seed:1},2)?.name,'roles do not gesture in sync');

const finished={...sitting,state:'completed',completionAt:4};
const receipt=rig.completionGesture(finished,4.36);
const confirmation=sample(finished,4.36,receipt), neutral=sample(finished,4.36,null);
assert.equal(receipt.name,'confirm');
assert.deepEqual(confirmation.left.hoof,neutral.left.hoof,'confirmation keeps the left hoof on the keyboard');
assert.ok(confirmation.right.hoof.y<neutral.right.hoof.y-8,'confirmation raises the right hoof');
for(let i=0;i<103;i++) {
  const time=4+i/60;
  assert.ok(sample(finished,time,rig.completionGesture(finished,time)).right.reachable,'confirmation stays within reach');
}
for(const state of ['failed','canceled','running','idle']) {
  assert.equal(rig.completionGesture({...finished,state},4.36),null);
}
assert.equal(rig.completionGesture({...finished,completionAt:undefined},4.36),null,'history has no completion marker');
assert.equal(rig.completionGesture(finished,4.36,true),null,'reduced motion skips confirmation');
assert.equal(rig.completionGesture(finished,5.8),null,'confirmation does not repeat');

const assistant={...standing,id:'assistant',present:true};
const greeting=rig.greetingGesture(assistant,.6), waving=sample(assistant,.6,greeting);
assert.equal(greeting.trigger,'greeting');
assert.ok(waving.left.hoof.y<-60,'assistant raises a hoof using the existing wave');
assert.deepEqual(waving.right.hoof,sample(assistant,.6,null).right.hoof,'greeting keeps the other hoof at rest');
assert.equal(rig.greetingGesture(assistant,0).weight,0,'greeting starts from the current resting pose');
assert.equal(rig.greetingGesture(assistant,1.45),null,'greeting finishes rather than repeating');
assert.equal(rig.greetingGesture(assistant,.6,true),null,'reduced motion skips the greeting');
for(const jointOwner of [{pose:'walking'}, {doorAction:{}}, {state:'running'}, {present:false}]) {
  assert.equal(rig.greetingGesture({...assistant,...jointOwner},.6),null);
}
console.log(`Foreleg geometry passed: 55,440 samples; ${contacts} mouse contacts, fixed lengths, alternating typing and continuous device transitions.`);
