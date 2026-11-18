import fs from "node:fs/promises";
import path from "node:path";

const base="D:/AITools/sokoban-web";
const assets=base+"/report/.build/assets";
const F="Microsoft YaHei";
const C={paper:"#F5F2E9",ink:"#173C36",muted:"#546C65",green:"#116358",blue:"#3C6893",orange:"#AC532F",line:"#D9DED2",white:"#FFFCF5",pale:"#E2ECE1"};

function text(s,str,x,y,w,h,size=27,color=C.ink,bold=false,name) {
  const t=s.shapes.add({geometry:"textbox",name:name??str.slice(0,18),position:{left:x,top:y,width:w,height:h},fill:"none",line:{fill:"none",width:0}});
  t.text=str;
  t.text.style={fontSize:size,typeface:F,bold,color,insets:0,autoFit:"none",wrap:"square",verticalAlignment:"top"};
  return t;
}
function slide(p,title,notes,dark=false) {
  const s=p.slides.add({width:1280,height:720});
  s.background.fill=dark?C.ink:C.paper;
  if(title)text(s,title,64,45,1152,70,42,dark?C.paper:C.ink,true,"slide-title");
  s.speakerNotes.text=notes;
  text(s,String(p.slides.items.length).padStart(2,"0"),1170,673,46,24,15,dark?"#BDD4C5":C.muted,false,"slide-number");
  return s;
}
function body(s,heading,copy,x,y,w,size=27,color=C.ink) {
  text(s,heading,x,y,w,42,size,color,true);
  text(s,copy,x,y+48,w,120,24,color);
}
function note(s,str,y=650) {text(s,str,64,y,1080,38,16,C.muted);}
async function image(s,file,x,y,w,h) {
  const b=await fs.readFile(path.join(assets,file));
  const crops={
    "game.png":{left:120/1440,right:120/1440,top:242/1050,bottom:120/1050},
    "first-board.png":{left:.22,right:.22,top:0,bottom:0},
    "bfs-trace.png":{left:0,right:490/1200,top:0,bottom:93/668},
    "dfs-trace.png":{left:0,right:490/1200,top:0,bottom:93/668},
  };
  return s.images.add({dataUrl:"data:image/png;base64,"+b.toString("base64"),contentType:"image/png",alt:file,fit:"contain",crop:crops[file],position:{left:x,top:y,width:w,height:h}});
}
function table(s,values,x,y,w,h,widths,size=24) {
  const t=s.tables.add({rows:values.length,columns:values[0].length,left:x,top:y,width:w,height:h,columnWidths:widths,values});
  t.borders.assign({fill:C.line,width:1,style:"solid"});
  t.cells.block({row:0,column:0,rowCount:values.length,columnCount:values[0].length}).assign({
    textStyle:{typeface:F,fontSize:size,color:C.ink},margins:{left:14,right:12,top:12,bottom:10},anchor:"middle",
  });
  for(let row=0;row<values.length;row++){
    t.rows[row].height=h/values.length;
    for(let col=0;col<values[0].length;col++){
      const c=t.getCell(row,col);
      c.fill=row===0?C.green:(row%2?C.white:C.pale);
      c.text.style={typeface:F,fontSize:size,color:row===0?C.white:C.ink,bold:row===0};
    }
  }
  return t;
}
function chart(s,metric,categories,values,x,y,w,h,color=C.green) {
  return s.charts.add("bar",{
    position:{left:x,top:y,width:w,height:h},categories,
    series:[{name:metric,values,fill:color}],
    hasLegend:false,barOptions:{direction:"bar",grouping:"clustered",gapWidth:80},
    chartFill:C.paper,plotAreaFill:C.paper,chartLine:{fill:"none",width:0},plotAreaLine:{fill:"none",width:0},
    xAxis:{visible:true,title:{text:metric,textStyle:{typeface:F,fontSize:17,fill:C.muted}},min:0,numberFormatCode:metric.includes("ms")?"0.0":"#,##0",textStyle:{typeface:F,fontSize:17,fill:C.muted},line:{fill:"none",width:0},majorGridlines:{fill:C.line,width:1}},
    yAxis:{visible:true,textStyle:{typeface:F,fontSize:22,fill:C.ink},line:{fill:"none",width:0},majorGridlines:null},
    dataLabels:{showValue:true,position:"outEnd",numberFormatCode:metric.includes("ms")?"0.00":"#,##0",textStyle:{typeface:F,fontSize:22,fill:C.ink,bold:true}},
  });
}

export async function build(p) {
  p.slides.keep([]);
  p.theme.colorScheme={name:"Sokoban Lab",themeColors:{accent1:C.green,accent2:C.blue,accent3:C.orange,accent4:"#96744D",accent5:"#78958A",accent6:"#6F7195",bg1:C.paper,bg2:C.white,tx1:C.ink,tx2:C.muted,dk1:C.ink,dk2:"#284C43",lt1:C.white,lt2:C.pale,hlink:C.green,folHlink:C.blue}};

  let s=slide(p,"","开场约20秒。介绍课题为《推箱子：多搜索策略求解算法的实现与对比》。项目以可手动游玩的推箱子为载体，比较随机深度优先回溯、BFS以及迭代加深回溯。普通回溯以首个可行解为目标，BFS和迭代加深回溯以最少玩家移动步数为目标。本报告依据最新版网页版及其实际实验数据。汇报前填写封面的姓名与学号。\n来源：README.md、src/core/search.ts。");
  text(s,"推箱子",64,130,570,90,66,C.ink,true);
  text(s,"多搜索策略求解算法\n的实现与对比",64,235,630,165,44,C.ink,true);
  text(s,"《算法设计与分析》课程汇报",66,442,570,42,25,C.green);
  text(s,"汇报人  __________\n学号      __________\n日期      __________",66,538,540,118,22,C.muted);
  await image(s,"cover-board.png",733,130,475,464);

  s=slide(p,"可游玩的推箱子与搜索工作台","约35秒。先展示作品，再讲算法。玩家通过方向键或WASD移动，必须站到箱子后方才能推动，所有箱子到目标后通关。界面提供撤销、重开、一步提示和求解路线播放。随机回溯、BFS和回溯最短解从当前同一局面发起。算法运行使用后台Web Worker，界面能继续响应取消。截图为实际当前版本。\n来源：index.html、src/app.ts；截图取自当前生产构建。");
  await image(s,"game.png",60,137,875,502);
  body(s,"从当前局面求解","手动移动后也可提示、\n搜索与比较。",965,175,250);
  body(s,"逐步播放","解路径支持暂停、\n调速和进度跳转。",965,380,250);

  s=slide(p,"状态空间与代价模型","约45秒。固定墙壁和目标属于地图，搜索状态是玩家位置p和所有箱子位置集合B。箱子没有身份，坐标按行优先序排列，避免同一箱子集合不同顺序被当作两个状态。玩家位置必须保留，因为同样的箱子布局可能需要从不同侧面绕到推箱位置。每次合法动作代价为1，空走与推箱统一计步。目标条件是全部箱子都落在目标上。所有最短解均指总移动步数最少。\n来源：src/core/model.ts。");
  text(s,"S = (p, B)",64,155,530,105,61,C.green,true);
  body(s,"p  玩家位置","决定下一步能从哪侧走近箱子。",64,300,530);
  body(s,"B  箱子坐标集合","规范排序后，用于查重和保存局面。",64,470,530);
  table(s,[["要素","定义"],["地图","墙壁与目标固定"],["动作","上、下、左、右"],["代价","每个合法动作计 1 步"],["目标","全部箱子位于目标上"]],665,158,550,405,[145,405],24);
  note(s,"搜索节点表示玩家与全部箱子共同组成的完整局面。");

  s=slide(p,"第一关的最短解为 4 步、2 次推箱","约35秒。第一关箱子要向左移动两格，但玩家开始在箱子下方，先向右、再向上才能站到右侧。随后连续向左推两次，合计4步、2推。箱子本身移动距离的下界是2，玩家绕位还增加两步。这个例子解释了为什么仅统计推箱次数无法代表本项目的路径长度。所有返回路线都能用同一套移动函数逐步验证。\n来源：src/core/levels.ts、src/core/model.ts；BFS实测最短4步。");
  await image(s,"first-board.png",64,160,455,434);
  table(s,[["步数","动作","结果"],["1","向右","走到箱子右下方"],["2","向上","站到箱子右侧"],["3","向左","推动箱子一格"],["4","向左","箱子到达目标"]],588,162,626,372,[104,120,402],25);
  text(s,"空走 2 步 + 推箱 2 步 = 4 步",588,569,626,60,29,C.green,true);

  s=slide(p,"三种搜索策略的比较目标","约40秒。随机DFS每个新局面洗牌四个方向，沿分支深入并回退，遇到第一个解就返回，解长可能较大。BFS按距离分层，IDDFS按深度上限逐轮加深，两者返回的首个完成解均保证最少步数。三者共用地图、四邻接动作和单位代价，输入也一致。空间分析要包括全局查重集合，不能因为回溯有栈就只报告栈空间。\n来源：src/core/search.ts、docs/design.md。");
  table(s,[["策略","处理顺序","返回结果","主要保存结构"],["随机回溯 DFS","随机方向，深度优先","首条可行解","显式栈 + 已见集合"],["BFS","按移动步数分层","最短解","队列 + 已见集合"],["最短解回溯 IDDFS","逐轮增加深度上限","最短解","显式栈 + 本轮查重表"]],64,170,1152,350,[248,290,220,394],25);
  text(s,"首解质量与搜索开销分别统计",64,570,1152,50,31,C.green,true);

  s=slide(p,"随机回溯的下探与撤回","约50秒。随机回溯进入新局面后，以Fisher–Yates洗牌得到四个方向的尝试顺序。逐个尝试合法且未访问过的后继，找到就入栈继续深入。若当前局面没有可继续的方向就出栈，回到父状态再试余下方向。遇到通关局面直接返回当前栈路径。全局查重适用于这里不限深度的状态图搜索。显式栈避免浏览器递归层数问题。固定种子用于实验复现，日常游玩使用新的随机顺序。\n来源：src/core/search.ts randomizedDepthFirst。");
  text(s,"进入新局面\n随机排列四个方向\n合法且未见过的后继入栈\n没有后继时退回父局面\n遇到目标就返回栈路径",64,170,570,335,28);
  text(s,"方向顺序会影响首解长度",64,555,570,66,30,C.orange,true);
  await image(s,"dfs-trace.png",688,162,526,445);
  note(s,"以状态图计，随机回溯时间 O(V+E)，空间 O(V)，包含全局查重集合。");

  s=slide(p,"BFS 按移动步数逐层扩展","约45秒。BFS用FIFO队列。开始只有深度0的起点，取出深度d状态时，新产生后继都位于d+1层。第一次发现后继时保存父节点并入队。因此先处理所有更浅层状态，再处理更深层。第一次从队列取出的目标状态就是最短解。回溯父指针可以还原动作。这里的广度是完整局面空间的广度，屏幕地板格的数量不能代表搜索状态数量。第一关BFS扩展38个局面。\n来源：src/core/search.ts breadthFirst；public/experiment/summary.json。");
  await image(s,"bfs-trace.png",64,165,515,440);
  text(s,"队首取出当前局面\n枚举合法后继并查重\n记录前驱，加入队尾",635,173,570,180,30);
  text(s,"更浅的局面先处理完",635,397,570,52,32,C.green,true);
  text(s,"首次取出通关状态时，\n所有更短的可能均已检查。",635,471,570,114,28);
  note(s,"单位边权下最优。以状态图计，时间 O(V+E)，空间 O(V)。");

  s=slide(p,"迭代加深回溯的最短性","约55秒。把每轮搜索深度上限从0开始增加，先完整搜索更小上限，首次找到解时就排除了所有更短解。实现另有本轮bestRemaining表，记录同一状态已经获得的最大剩余搜索步数。如果后来从更短路径到达同一状态，剩余步数更多，就需要允许再次探索。每轮开始清空查重表。这样避免布尔visited误剪，减少无意义重复。实际空间包含本轮查重记录。\n来源：src/core/search.ts iterativeDeepening；tests/engine.test.ts。");
  table(s,[["深度上限","第一关的检查结果"],["0、1、2、3","预算内完整搜索，尚无解"],["4","找到 4 步解，确认最短"]],64,166,1152,220,[260,892],28);
  body(s,"每轮重新搜索","浅层局面会重复访问，扩展量需累计全部轮次。",64,440,535,29);
  body(s,"剩余深度查重","同一局面若还剩更多可用步数，允许再次展开。",671,440,540,29);
  note(s,"无去重树搜索时间 O(b^d)。本实现另保留最多 O(V) 条查重记录，栈深 O(d)。");

  s=slide(p,"浏览器内的计算与交互","约40秒。TypeScript保存地图与状态，求解代码和画面显示分离。主线程维护棋盘、提示、按钮和回放，Worker执行搜索并报告进度。取消通过终止Worker实现，旧任务结果不会污染新关卡。静态文件用Vite构建并部署Cloudflare Pages，游戏和求解在访问者浏览器执行。解路径回放应用真实动作并进入撤销记录，搜索回放只展示样本局面，游戏进度保持原状。\n来源：src/app.ts、src/worker.ts、src/board-view.ts、vite.config.ts。");
  table(s,[["模块","职责"],["游戏规则","合法移动、规范状态、胜利判定"],["主线程","棋盘渲染、键盘触屏、撤销与播放"],["Web Worker","搜索计算、真实进度、统一结果"],["静态部署","Vite 构建，Cloudflare Pages 分发"]],64,164,1152,340,[274,878],27);
  text(s,"搜索回放查看探索过程，解路径回放执行通关动作",64,560,1152,80,29,C.green,true);

  s=slide(p,"实验条件与统计口径","约40秒。三张固定地图乘三种策略乘七次正式重复，共63次。每组先预热，运行时轮换策略顺序。随机DFS每次使用独立记录的种子，保证结果能够复现。所有策略默认200000次扩展和5秒，IDDFS最大深度100。正式计时关闭轨迹采集，不包含界面动画和渲染。报告使用相同Node运行时的中位数。未完成的耗时需与完成状态一并解释。\n来源：scripts/benchmark.ts、public/experiment/runs.csv与summary.json。");
  text(s,"63 次正式测量",64,157,680,90,53,C.green,true);
  text(s,"3 张固定地图 × 3 种策略 × 7 次重复",64,264,1152,54,32);
  table(s,[["控制条件","设置"],["计时环境","Windows x64，Node.js 22.22.3，i7-11800H"],["单次预算","200,000 次扩展，5 秒"],["结果口径","解步数、扩展数、耗时取中位数"],["随机复现","DFS 每次记录方向洗牌种子"]],64,360,1152,244,[272,880],24);
  note(s,"计时关闭搜索轨迹采集，排除动画与渲染。IDDFS 深度上限为 100。");

  s=slide(p,"随机回溯的首解明显长于最短解","约40秒。随机回溯解长为七次中位数，括号内是最小值到最大值。第一关最短4步，随机首解中位30步。第二关12步对370步，第三关26步对4003步。这反映随机DFS优先沿分支深入，可能先找到很长但合法的方案。实际应用逐步回放验证了每条成功路线，长路径不经事后缩短。第三关IDDFS默认预算中未完成，表格保留这一状态。\n来源：public/experiment/summary.json；全部成功路线经scripts/benchmark.ts逐步验证。");
  table(s,[["关卡","BFS 最短解","随机回溯首解","IDDFS 最短解"],["初入仓库","4 步","30 步（6–40）","4 步"],["交叉通道","12 步","370 步（201–490）","12 步"],["回廊仓区","26 步","4,003 步（634–5,022）","预算内未完成"]],64,175,1152,340,[238,222,430,262],25);
  text(s,"随机回溯在本次 21 次试验中均返回合法通关路径",64,558,1152,56,28,C.green,true);
  note(s,"随机回溯报告中位数与范围。BFS、IDDFS 的成功结果均保证最少移动步数。");

  s=slide(p,"第二关的搜索开销","约45秒。选第二关比较开销，因为三种策略都在默认预算内完成。扩展数BFS1771，随机回溯10132，IDDFS4490。耗时中位数约1.76、9.47、4.98毫秒。相同设备上本次BFS既有更短解也有更少扩展。随机DFS和IDDFS还保存查重表，单看栈峰值无法代表总内存。此结论适用于当前地图样本与实现。\n来源：public/experiment/summary.json，crossing-aisles各7次。");
  const summary=JSON.parse(await fs.readFile(base+"/public/experiment/summary.json","utf8"));
  const group=summary.rows.filter(r=>r.levelId==="crossing-aisles");
  const entries=["bfs","dfs","iddfs"].map(a=>group.find(r=>r.algorithm===a));
  const names=["BFS","随机回溯","IDDFS"];
  text(s,"扩展局面",64,145,540,45,26,C.green,true);
  text(s,"搜索耗时",680,145,536,45,26,C.green,true);
  chart(s,"扩展数",names,entries.map(r=>r.expandedMedian),54,214,574,316);
  chart(s,"耗时（ms）",names,entries.map(r=>Number(r.elapsedMsMedian.toFixed(3))),670,214,548,316,C.orange);
  text(s,"BFS 1,771 次扩展\nIDDFS 4,490 次扩展",64,565,540,75,24);
  text(s,"本图均为成功求解的中位数\n计算耗时与回放耗时分开",680,565,536,75,24);

  s=slide(p,"第三关的预算反馈与重试","约50秒。第三关默认IDDFS在深度上限24的那一轮达到200000次累计扩展，七次实验都未完成。界面显示明确原因、扩展进度和计算耗时，并提供提高预算重试。另一次正确性验证用500000次扩展和12秒预算，累计320834次后得到26步最短解。区分搜索未完成与已证明无解是系统稳定性的一部分。截图展示当前实际界面的达限提示，时间为截图当次浏览器测量。\n来源：src/app.ts、src/core/search.ts、docs/experiment.md。");
  await image(s,"limit.png",64,157,548,470);
  text(s,"默认预算",670,161,520,45,27,C.muted,true);
  text(s,"200,000 次扩展",670,214,540,65,39,C.orange,true);
  text(s,"七次均达到上限，保留实际统计。",670,290,540,58,25);
  text(s,"提高预算后的单独验证",670,390,540,47,27,C.muted,true);
  text(s,"320,834 次扩展\n26 步最短解",670,446,540,135,39,C.green,true);
  note(s,"提高预算单独设置为 500,000 次扩展、12 秒。该验证不计入默认预算实验。");

  s=slide(p,"单箱随机关卡与验证","约40秒。生成7×7棋盘，包含一个箱子、一个目标以及少量内墙。候选经过同一套BFS规则验证，接受最短4至18步的棋盘。最多尝试24次，失败后转入已知可解且有随机朝向的备用布局。换一关重新生成，R重置当前棋盘。18项自动测试覆盖规则、三种搜索、资源状态和生成器，另外抽查1000个种子验证可解性。\n来源：src/core/random-level.ts；tests/engine.test.ts、tests/random-dfs.test.ts、tests/random-level.test.ts。");
  await image(s,"random.png",64,153,535,475);
  body(s,"7 × 7 单箱地图","候选用 BFS 验证，接受最短 4–18 步的布局。",657,162,554,29);
  body(s,"18 项自动测试通过","覆盖合法动作、搜索最优性、资源状态与随机生成。",657,347,554,29);
  text(s,"桌面与触屏浏览器均已走通主要交互",657,566,554,70,26,C.green,true);

  s=slide(p,"现场演示与后续工作","约40秒并进入网页演示。先用第一关随机回溯展示分支下探、撤回，再用BFS和最短解回溯比较4步最短结果。第二关运行当前局面对比，强调单位移动代价。第三关先展示默认预算提示，再提高预算重试。最后生成单箱地图让现场听众试解。后续可增加更强死锁检测和紧凑状态编码，仍需在相同规则下重新实验。汇报前在本机打开已部署的网页地址。\n来源：docs/experiment.md、README.md。",true);
  text(s,"演示顺序",64,164,500,50,31,C.paper,true);
  text(s,"第一关观察随机回溯\n同一局面对照 BFS 最短解\n第三关查看上限与重试\n生成单箱关卡现场试解",64,239,680,245,29,C.paper);
  text(s,"当前结论",825,164,390,50,31,C.paper,true);
  text(s,"首解质量与搜索开销\n取决于策略和关卡结构。",825,241,390,112,27,"#C8E1D2");
  text(s,"后续改进",825,425,390,50,31,C.paper,true);
  text(s,"死锁剪枝\n更紧凑的状态编码",825,502,390,100,27,"#C8E1D2");
  return p.slides.items.length;
}
