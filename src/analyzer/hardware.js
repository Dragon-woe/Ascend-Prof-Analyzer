// Peak rates per logical device. Use msmodeling tensor_cast/device.py mma_ops
// and memory_bandwidth_bytes_ps, without efficiency or interconnect factors.
const DEVICE_PROFILES = (()=>{
  const rows=[];
  function add(id,label,tib,fp16,bf16,hf32,int8,fp8=0,fp4=0){
    rows.push({id,label,tib,peaks:{FP16:fp16,BF16:bf16,HF32:hf32,INT8:int8,FP8:fp8,FP4:fp4}});
  }
  const chip425=[378,378,189,756,756,1512],chip486=[432,432,216,865,865,1730];
  add('ATLAS_350_425T_112G','950PR · Atlas 350 · 112G',1.4,...chip425);
  add('ATLAS_350_425T_84G','950PR · Atlas 350 · 84G',1.4,...chip425);
  add('ATLAS_850_486T_112G','950PR · Atlas 850 · 112G',1.4,...chip486);
  add('ATLAS_850_486T_128G','950PR · Atlas 850 · 128G',1.6,...chip486);
  add('ATLAS_850E_425T_96G','950DT · Atlas 850E · 425T · 96G',4,...chip425);
  add('ATLAS_850E_486T_96G','950DT · Atlas 850E · 486T · 96G',4,...chip486);
  add('ATLAS_950_486T_128G','Atlas 950 · 486T · 128G',1.6,...chip486);
  add('ATLAS_950_486T_96G','Atlas 950 · 486T · 96G',4,...chip486);
  add('ATLAS_950_486T_144G','Atlas 950 · 486T · 144G',4,...chip486);
  const high=[376,353.9,99.5,752],low=[280,245.8,75,560];
  add('ATLAS_800_A2_376T_64G','910B · Atlas A2 · 376T · 64G',1.6,...high);
  add('ATLAS_800_A2_313T_64G','910B · Atlas A2 · 313T · 64G',1.6,313,294.9,83,626);
  add('ATLAS_800_A2_280T_64G','910B · Atlas A2 · 280T · 64G',1.6,...low);
  add('ATLAS_800_A2_280T_32G_PCIE','910B · Atlas A2 · 280T · 32G',.8,...low);
  add('ATLAS_800_A3_752T_128G_DIE','910C · Atlas A3 · 752T · 单 Die',1.6,...high);
  add('ATLAS_800_A3_560T_128G_DIE','910C · Atlas A3 · 560T · 单 Die',1.6,...low);
  // Supplementary reference used by the comparison model, outside the Atlas registry.
  add('H20_96G_HYPOTHESIS','H20 · 96G · 仿真假设',4,148,148,44,0);
  return rows;
})();
const DEVICE_INFO_FILE=/^(?:info\.json(?:\.\d+)?|profiler_info(?:_\d+)?\.json|device_info\.json)$/i;
function readDeviceInfo(obj,path){
  const list=obj.DeviceInfo||obj.deviceInfo||[obj];
  const entries=Array.isArray(list)?list:[list];
  return entries.filter(Boolean).map(x=>({
    path,id:x.id??x.device_id,cores:Number(x.ai_core_num)||0,vectors:Number(x.aiv_num)||0,
    name:String(x.soc_version||x.socVersion||x.chip_name||x.chipName||x.deviceName||x.device_name||x.npu_name||obj.soc_version||obj.socVersion||'').slice(0,100),
    mhz:Number(x.aic_frequency)||0,flops:obj.config?.common_config?.with_flops
  })).filter(x=>x.name||x.cores||x.flops!==undefined);
}
function deviceChoice(name,cores,blocks=0){
  const n=String(name||'').toUpperCase().replace(/[\s-]/g,'').replace('280T_64G_PCIE','280T_64G');
  const exact=DEVICE_PROFILES.find(p=>p.id===n.replace(/_(ROCE|FM16)$/,''));
  const pick=(id,reason)=>({id,reason});
  if(exact)return pick(exact.id,'元数据与 msmodeling 档位一致');
  if(/^(NVIDIA_?)?H20(?!\d)/.test(n))return pick('H20_96G_HYPOTHESIS','仿真参考值，请核对实际峰值');
  if(/ATLAS_?350/.test(n))return pick('ATLAS_350_425T_112G','按 Atlas 350 参考档');
  if(/950|ATLAS_?850/.test(n)){
    const small=cores===28||(!cores&&blocks===28);
    if(cores&&![28,32].includes(cores))return pick('','核数未匹配已收录的档位，请手选或填写峰值');
    const dt=/950DT|850E/.test(n);
    const id=dt?(small?'ATLAS_850E_425T_96G':'ATLAS_850E_486T_96G'):
      (small?'ATLAS_350_425T_112G':'ATLAS_850_486T_112G');
    return pick(id,(!cores&&blocks===28?'AI_CORE 最大 Block Num 为 28，仅作参考。':'')+
      (!/950PR|950DT|850E/.test(n)?'未区分 PR / DT，暂按 PR。':'')+'档位与带宽为推定，可切换');
  }
  if(/910C|910_?93|800_?A3/.test(n))return pick(cores===20?'ATLAS_800_A3_560T_128G_DIE':'ATLAS_800_A3_752T_128G_DIE','按 A3 单 Die 推定，请核对逻辑设备');
  if(/910B|800_?A2/.test(n))return pick(n.includes('910B4')?'ATLAS_800_A2_280T_32G_PCIE':cores===20?'ATLAS_800_A2_313T_64G':'ATLAS_800_A2_376T_64G','按 A2 参考档推定，请核对版本');
  return pick('','缺少可识别的设备型号，选择设备档位或填写峰值');
}
function identifyDevice(detail,meta){
  const db=detail.db,st=detail.store,hw=db?.hardware||{};
  const root=p=>String(p).replace(/\\/g,'/').replace(/\/(?:ASCEND_PROFILER_OUTPUT|PROF_[^/]+)\/.*$|\/(?:profiler_info(?:_\d+)?|device_info)\.json$/i,'');
  const scope=meta.filter(m=>root(detail.path)===root(m.path)||(!detail.path.includes('/')&&!m.path.includes('/')));
  const id=st.deviceId??hw.id;
  const found=scope.filter(m=>m.id==null||id==null||String(m.id)===String(id));
  const item=found.find(m=>m.cores)||{};
  const names=[hw.name,st.chip,...found.map(x=>x.name)].filter(Boolean);
  const name=names.find(x=>/ATLAS_|950(PR|DT)/i.test(x))||names[0]||'';
  const cores=item.cores||0;
  const facts=[hw.name?'NPU_INFO · '+hw.name:'',name!==hw.name?name:'',
    cores?cores+' Cube':'',item.vectors?item.vectors+' Vector':'',item.mhz?item.mhz+' MHz':'',
    found.some(x=>x.flops===false)?'with_flops=false':''].filter(Boolean);
  return {...deviceChoice(name,cores,hw.blocks||st.maxBlocks),facts:facts.join(' · ')};
}
