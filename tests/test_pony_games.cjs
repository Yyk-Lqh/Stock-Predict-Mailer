const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const context=vm.createContext({});
for(const name of ['pony-screen-games','pony-screen-market','pony-screen','hall-data']) {
  vm.runInContext(fs.readFileSync(`src/stock_predict_mailer/control/web/modules/${name}.js`,'utf8'),context);
}
const {simulate,render,games,activities}=context.PonyScreen;
const equal=(a,b,message)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)),message);
for(const mode of games){
  equal(simulate(mode,8,2),simulate(mode,8,2),`${mode} repeats deterministically`);
  assert.notDeepEqual(JSON.parse(JSON.stringify(simulate(mode,8,2))),JSON.parse(JSON.stringify(simulate(mode,8,4))),`${mode} differs by pony seed`);
  assert.notDeepEqual(JSON.parse(JSON.stringify(simulate(mode,8,2))),JSON.parse(JSON.stringify(simulate(mode,12,2))),`${mode} advances over time`);
}
for(let time=0;time<40;time+=.23){
  const snake=simulate(games[0],time,2);
  assert.ok(snake.body.length>=6);
  assert.equal(snake.score,snake.body.length-6,'snake grows only after eating food');
  for(let i=1;i<snake.body.length;i++) assert.equal(Math.abs(snake.body[i].x-snake.body[i-1].x)+Math.abs(snake.body[i].y-snake.body[i-1].y),1,`snake body is contiguous at ${time}s`);
  assert.ok(!snake.body.some(p=>p.x===snake.food.x&&p.y===snake.food.y),'food never overlaps snake');
}
const mine=simulate(games[1],8,2), index=(x,y)=>y*mine.width+x;
assert.equal(mine.mines.length,7);
assert.equal(new Set(mine.mines).size,7,'mine locations are unique');
assert.ok(mine.cells.filter(cell=>cell.revealed).every(cell=>!cell.mine),'automatic mine sweep never reveals a mine');
for(const cell of mine.cells) if(cell.revealed&&!cell.mine){
  let adjacent=0;
  for(let y=Math.max(0,cell.y-1);y<=Math.min(mine.height-1,cell.y+1);y++) for(let x=Math.max(0,cell.x-1);x<=Math.min(mine.width-1,cell.x+1);x++) if((x!==cell.x||y!==cell.y)&&mine.mines.includes(index(x,y))) adjacent++;
  assert.equal(cell.number,adjacent,'revealed mine count matches the board');
}
for(const cell of mine.cells) if(!cell.mine){
  let adjacent=0;
  for(let y=Math.max(0,cell.y-1);y<=Math.min(mine.height-1,cell.y+1);y++) for(let x=Math.max(0,cell.x-1);x<=Math.min(mine.width-1,cell.x+1);x++) if((x!==cell.x||y!==cell.y)&&mine.mines.includes(index(x,y))) adjacent++;
  assert.equal(cell.number,adjacent,'every mine count matches the board');
}
for(let time=0;time<33;time+=.7){
  const tetris=simulate(games[2],time,2),occupied=new Set(tetris.board.map(cell=>`${cell.x},${cell.y}`));
  assert.ok(tetris.board.length>=4,'tetris scene includes settled blocks');
  assert.equal(occupied.size,tetris.board.length,'settled blocks do not overlap');
  for(const {x,y} of tetris.piece.cells){
    assert.ok(x>=0&&x<tetris.width&&y>=0&&y<tetris.height,'falling piece stays on board');
    assert.ok(!occupied.has(`${x},${y}`),'falling piece does not overlap settled blocks');
  }
}
const ball=simulate(games[3],19,2);
assert.ok(ball.ball.x>=2&&ball.ball.x<=94&&ball.ball.y>=11&&ball.ball.y<=53,'ball remains in playfield');
assert.ok(ball.score>0,'ball collision clears a brick');
assert.ok(ball.lives>=0&&ball.lives<=3,'misses consume lives before a new round');
const solvedMine=simulate(games[1],28,2);
assert.equal(solvedMine.flagged,4,'mines are flagged after safe tiles are swept');
const drawing=simulate(games[4],8,2);
assert.ok(drawing.points.length>10&&drawing.points.length<=48);
assert.ok(drawing.points.every(p=>p.x>=8&&p.x<=88&&p.y>=12&&p.y<=54));
assert.equal(simulate('unknown',2,1),null);
assert.equal(simulate(games[0],-2,1).tick,0);
const actor={id:'main',seed:2,color:'#f00',state:'idle',present:true,pose:'seated',activity:0,idleClock:8,feedbackUntil:0};
for(let activity=0;activity<games.length;activity++){
  actor.activity=activity;
  const screen=render(actor,8);
  assert.equal(screen.mode,games[activity]);
  assert.ok(screen.markup.includes('<svg')===false,'screen renderer returns inline SVG contents only');
  assert.ok(screen.markup.includes('translate(-48 -116)'));
  const attr=(tag,name)=>Number(new RegExp(`${name}="([^"]+)"`).exec(tag)?.[1]);
  for(const tag of screen.markup.match(/<rect\b[^>]*\/>/g)||[]){
    const x=attr(tag,'x'),y=attr(tag,'y'),width=attr(tag,'width'),height=attr(tag,'height');
    assert.ok(x>=0&&y>=0&&x+width<=96&&y+height<=58,`${games[activity]} rectangle remains on screen`);
  }
  for(const tag of screen.markup.match(/<circle\b[^>]*\/>/g)||[]){
    const cx=attr(tag,'cx'),cy=attr(tag,'cy'),radius=attr(tag,'r');
    assert.ok(cx-radius>=0&&cy-radius>=0&&cx+radius<=96&&cy+radius<=58,`${games[activity]} circle remains on screen`);
  }
  for(const tag of screen.markup.match(/<text\b[^>]*>/g)||[]){
    assert.ok(attr(tag,'x')>=0&&attr(tag,'x')<=96&&attr(tag,'y')>=0&&attr(tag,'y')<=58,`${games[activity]} label anchor remains on screen`);
  }
  for(const tag of screen.markup.match(/<polyline\b[^>]*>/g)||[]){
    const points=/points="([^"]+)"/.exec(tag)[1].split(' ').map(p=>p.split(',').map(Number));
    assert.ok(points.every(([x,y])=>x>=0&&x<=96&&y>=0&&y<=58),'drawing path remains on screen');
  }
}
const feed=new context.PonyHallData.Feed();
const market=()=>({snapshot:feed.market,status:feed.status(),palette:'cn'});
actor.activity=activities.indexOf('行情速览');
const marketScreen=()=>render(actor,8,true,undefined,market());
assert.match(marketScreen().markup,/暂无行情快照/);
const snapshot={source:'测试行情源',as_of:'2026-11-25T07:00:00Z',timezone:'Asia/Shanghai',session:'delayed',
  quotes:[{symbol:'600519.SH',name:'贵州茅台',last:1490,change_pct:1.2}],
  history:[{at:'2026-11-24T07:00:00Z',value:1472.33},{at:'2026-11-25T07:00:00Z',value:1490}]};
feed.receive(snapshot);
assert.match(marketScreen().markup,/贵州茅台.*1490\.00.*\+1\.20%/);
assert.match(marketScreen().title,/延迟 · 测试行情源 · .*15:00 Asia\/Shanghai$/);
feed.stale();
assert.match(marketScreen().markup,/过期.*15:00/);
feed.disconnect();
assert.match(marketScreen().markup,/贵州茅台.*离线/);
actor.activity=activities.indexOf('历史走势');
assert.match(marketScreen().markup,/<polyline points="7,44 89,15"/);
feed.receive({...snapshot,history:[]});
assert.match(marketScreen().markup,/暂无历史数据/);

const movers = [
  ['小幅上涨', 1], ['领跌标的', -5], ['平盘标的', 0], ['次涨标的', 3],
  ['小幅下跌', -1], ['领涨标的', 5], ['次跌标的', -3],
].map(([name, change_pct], i) => ({symbol:`FIXTURE${i}`,name,last:20,change_pct}));
feed.receive({...snapshot,quotes:movers});
actor.activity=activities.indexOf('涨跌排行');
const rank=marketScreen();
assert.equal(rank.mode,'涨跌排行');
assert.match(rank.markup,/领涨标的.*\+5\.00%.*次涨标的.*\+3\.00%.*领跌标的.*-5\.00%.*次跌标的.*-3\.00%/);
assert.doesNotMatch(rank.markup,/小幅上涨|小幅下跌|平盘标的/);
feed.disconnect();
assert.match(marketScreen().markup,/领涨标的.*领跌标的.*离线/);
assert.match(marketScreen().title,/离线 · 测试行情源 · .*15:00 Asia\/Shanghai$/);

actor.activity=activities.indexOf('涨跌分布');
assert.match(marketScreen().markup,/已报价 7 项.*上涨 3.*持平 1.*下跌 3/);
feed.receive({...snapshot,quotes:[movers[2]]});
assert.match(marketScreen().markup,/已报价 1 项.*上涨 0.*持平 1.*下跌 0/);
actor.activity=activities.indexOf('涨跌排行');
assert.match(marketScreen().markup,/暂无上涨.*暂无下跌/);

const dailyVolumes = [1000000,1000000,0,undefined,100,...Array(10),300];
const candles = dailyVolumes.map((volume, index) => ({
  at:new Date(Date.UTC(2026,10,index+1)).toISOString(),open:19,high:21,low:18,close:20,volume,
}));
const volumeBars = markup => markup.match(/<rect\b[^>]*class="office-market-volume-bar"[^>]*>/g) || [];
const attribute = (tag, name) => Number(new RegExp(`${name}="([^"]+)"`).exec(tag)?.[1]);
actor.activity=activities.indexOf('成交量走势');
feed.receive({...snapshot,candles});
const volume=marketScreen();
assert.equal(volume.mode,'成交量走势');
assert.match(volume.markup,/覆盖 3\/14/);
const bars=volumeBars(volume.markup);
assert.equal(bars.length,3,'only measured volumes in the latest fourteen sessions appear');
const [zeroHeight,middleHeight,highHeight]=bars.map(tag=>attribute(tag,'height'));
assert.ok(highHeight>middleHeight&&middleHeight>zeroHeight&&zeroHeight>0,'measured zero appears at the baseline below positive volumes');
const [firstX,middleX,lastX]=bars.map(tag=>attribute(tag,'x'));
assert.ok(Math.abs((middleX-firstX)/(lastX-firstX)-2/13)<.001,'missing session stays an empty slot');
feed.receive({...snapshot,candles:[candles[2]]});
assert.match(marketScreen().markup,/覆盖 1\/1/);
assert.equal(volumeBars(marketScreen().markup).length,1,'zero volume is available even when every measured value is zero');
feed.receive({...snapshot,candles:[candles[3]]});
assert.match(marketScreen().markup,/暂无成交量数据/);
assert.equal(volumeBars(marketScreen().markup).length,0);

const closeHistory = Array.from({length:30}, (_, index) => ({
  at:new Date(Date.UTC(2026,9,index+1)).toISOString(), value:100+index,
}));
const rangeCandles = closeHistory.map(({at,value}, index) => ({
  at, open:value-1, close:index===29 ? 128 : value,
  low:index===9 ? 10 : value-3, high:index===9 ? 500 : value+5,
}));
feed.receive({...snapshot,history:closeHistory,candles:rangeCandles});

actor.activity=activities.indexOf('价格区间');
const priceRange=marketScreen();
assert.equal(priceRange.mode,'价格区间');
assert.match(priceRange.markup,/贵州茅台.*收 128\.00.*近20日.*低 107\.00.*高 134\.00/);
const rangeMarker = markup => markup.match(/<rect\b[^>]*class="office-market-range-marker"[^>]*>/)?.[0];
const marker=rangeMarker(priceRange.markup);
assert.ok(marker);
const markerCenter = tag => attribute(tag,'x') + attribute(tag,'width') / 2;
assert.ok(markerCenter(marker)>48&&markerCenter(marker)<90,'the latest candle close lies above the range midpoint');
feed.receive({...snapshot,candles:[{at:rangeCandles[0].at,open:20,high:20,low:20,close:20}]});
assert.match(marketScreen().markup,/收 20\.00.*近1日.*低 20\.00.*高 20\.00/);
assert.equal(markerCenter(rangeMarker(marketScreen().markup)),48,'a flat range centers the close marker');
feed.receive({...snapshot,candles:[]});
assert.match(marketScreen().markup,/暂无日线区间/);

actor.activity=activities.indexOf('区间表现');
feed.receive({...snapshot,history:closeHistory,candles:rangeCandles});
assert.match(marketScreen().markup,/>5日<.*>\+4\.03%<.*>10日<.*>\+8\.40%<.*>20日<.*>\+18\.35%</);
feed.disconnect();
assert.match(marketScreen().markup,/>\+18\.35%<.*离线/);
feed.receive({...snapshot,history:[],candles:rangeCandles.slice(0,6)});
assert.match(marketScreen().markup,/>5日<.*>\+5\.00%<.*>10日<.*>—<.*>20日<.*>—</);
feed.receive({...snapshot,history:[{...closeHistory[0],value:0},...closeHistory.slice(1,6)],candles:[]});
assert.match(marketScreen().markup,/>5日<[^%]*>—</,'a zero reference close leaves the return unavailable');
feed.receive({...snapshot,history:[],candles:[]});
assert.match(marketScreen().markup,/暂无收盘数据/);

actor.activity=activities.indexOf('收盘均线');
feed.receive({...snapshot,history:closeHistory,candles:rangeCandles});
const averages=marketScreen();
assert.equal(averages.mode,'收盘均线');
const plotPoints = series => new RegExp(`data-series="${series}"><polyline points="([^"]+)"`).exec(averages.markup)[1]
  .split(' ').map(point => point.split(',').map(Number));
const [closeLine,ma5,ma10]=['close','ma5','ma10'].map(plotPoints);
for(const line of [closeLine,ma5,ma10]){
  assert.equal(line.length,20,'earlier closes warm up both moving averages before the visible window');
  assert.ok(line.every(([x,y])=>x>=0&&x<=96&&y>=0&&y<=58));
}
const closeY=closeLine.at(-1)[1], ma5Y=ma5.at(-1)[1], ma10Y=ma10.at(-1)[1];
assert.ok(ma5Y>closeY&&ma10Y>ma5Y);
assert.ok(Math.abs((ma10Y-closeY)/(ma5Y-closeY)-2.25)<0.06,'5-day and 10-day averages lag a linear close series by 2 and 4.5 values');
feed.receive({...snapshot,history:[],candles:rangeCandles.slice(0,5)});
assert.match(marketScreen().markup,/data-series="ma5"><rect\b/);
assert.match(marketScreen().markup,/10日 —/);
assert.doesNotMatch(marketScreen().markup,/data-series="ma10"/);
feed.receive({...snapshot,history:closeHistory.slice(0,4),candles:[]});
assert.match(marketScreen().markup,/收盘样本不足5日/);

actor.state='running'; actor.taskLabel='财报分析';
assert.equal(marketScreen().mode,'task'); assert.match(marketScreen().markup,/财报分析/);
actor.last='风险分析正在执行'; actor.completedSteps=1; actor.totalSteps=4; actor.progressPercent=25; actor.elapsed=42;
let taskMarkup=render(actor,9).markup;
assert.ok(taskMarkup.includes('1/4')&&taskMarkup.includes('25%')&&taskMarkup.includes('42s'),'finalized backend plan renders completed steps, percentage and elapsed time');
actor.totalSteps=null; actor.progressPercent=null; actor.completedSteps=3; actor.elapsed=17;
taskMarkup=render(actor,9).markup;
assert.ok(taskMarkup.includes('风险分析正在执行')&&taskMarkup.includes('已完成 3 步')&&taskMarkup.includes('17s'),'without a finalized plan the display keeps stage, completed steps and elapsed time');
assert.ok(!taskMarkup.includes('%'),'unknown plan totals never produce a percentage');
assert.equal(render(actor,9,false).mode,'disconnected');
for(const [status,label] of [['completed','已完成'],['failed','失败'],['canceled','已取消']]){
  actor.state=status; actor.feedbackUntil=20;
  assert.equal(render(actor,10).mode,'result'); assert.ok(render(actor,10).markup.includes(label),`${status} has explicit screen feedback`);
}
actor.state='idle'; actor.present=false;
assert.equal(render(actor,30).mode,'off');
actor.present=true;actor.pose='seated';actor.sleeping=true;actor.feedbackUntil=0;
assert.equal(render(actor,30).mode,'sleep');assert.equal(render(actor,30).markup,'');
actor.state='running';assert.equal(render(actor,30).mode,'task','real task wakes the sleeping screen');
console.log('Office screens passed: deterministic games, bounded SVG, market snapshot and history states, and task-screen priority.');
