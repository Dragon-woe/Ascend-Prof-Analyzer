/* ---------- 背景动效 ---------- */
function bgfx(){
  const cv=$('#bgfx'),g=cv.getContext('2d');
  let W=0,H=0;
  const pts=[];
  const resize=()=>{W=cv.width=innerWidth;H=cv.height=innerHeight;};
  resize();addEventListener('resize',resize);
  for(let i=0;i<46;i++)pts.push({x:Math.random()*W,y:Math.random()*H,vx:(Math.random()-.5)*.22,vy:(Math.random()-.5)*.22,r:Math.random()*1.6+.5});
  const loop=()=>{
    g.clearRect(0,0,W,H);
    for(const p of pts){
      p.x+=p.vx;p.y+=p.vy;
      if(p.x<0||p.x>W)p.vx*=-1;if(p.y<0||p.y>H)p.vy*=-1;
      g.fillStyle='rgba(34,211,238,.45)';g.beginPath();g.arc(p.x,p.y,p.r,0,7);g.fill();
    }
    for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++){
      const a=pts[i],b=pts[j],d=Math.hypot(a.x-b.x,a.y-b.y);
      if(d<150){g.strokeStyle=`rgba(34,211,238,${(1-d/150)*.14})`;g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();}
    }
    requestAnimationFrame(loop);
  };
  loop();
}

/* ---------- 启动 ---------- */
$$('#nav button').forEach(b=>b.onclick=()=>go(b.dataset.p));
$('#btn-add').onclick=()=>$('#file').click();
$('#btn-dir').onclick=()=>$('#dir').click();
$('#dir').onchange=async e=>{
  const list=Array.from(e.target.files).map(f=>({file:f,path:f.webkitRelativePath||f.name}));
  e.target.value='';
  await ingestAll(list);
};
$('#btn-demo').onclick=loadDemo;
$('#btn-clear').onclick=()=>{resetState();renderAll();go('import');toast('已清空全部数据');};
$('#btn-export').onclick=exportReport;
$('#file').onchange=async e=>{
  const list=Array.from(e.target.files).map(f=>({file:f,path:f.webkitRelativePath||f.name}));
  e.target.value='';
  await ingestAll(list);
};
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('drop',e=>e.preventDefault());
addEventListener('resize',()=>{if(S.cur==='timeline')drawTimeline();});
bgfx();
renderAll();
/* URL 参数：?demo=1 示例数据 · ?page=structure|ops|inspect|comm|timeline|opt 初始页 · ?tlzoom=4&tloff=-0.3 时间轴初始视图 */
try{
  const q=new URLSearchParams(location.search);
  if(q.get('demo'))loadDemo();
  const tz=parseFloat(q.get('tlzoom'));
  if(tz>0){TL.zoom=clamp(tz,1,4000);TL.off=clamp(parseFloat(q.get('tloff'))||0,1-TL.zoom,0);}
  if(q.get('page'))go(q.get('page'));
}catch(e){}
