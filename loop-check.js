// cycle-loop-core.mjs — deterministic loop observation core (offline prototype for default-off candidate patch).
// Zero dependencies. Pure state machine. Never throws on malformed input.
export const LOOP_TEXT = Object.freeze({
  exact_repeat: '[loop-check] fact: identical tool calls with identical arguments repeated recently with no file edit in between.',
  overlap_reread: '[loop-check] fact: overlapping line ranges of the same file re-read repeatedly with no file edit in between.',
  error_repeat: '[loop-check] fact: identical error signature repeated in recent tool steps with no file edit in between.',
  ab_osc: '[loop-check] fact: two identical tool calls alternated repeatedly in recent steps with no file edit in between.'
});
export const DEFAULT_LOOP_CONFIG = Object.freeze({
  enabled: false, windowSize: 6, cooldownSteps: 20, maxPerSession: 5, minArgRepeat: 3, minConsecWindows: 1, clearRingOnTurn: true
});
function countMax(arr, keyFn){ const m=new Map(); let best=0, bestKey=''; for(const x of arr){ const k=keyFn(x); if(!k)continue; const v=(m.get(k)||0)+1; m.set(k,v); if(v>best){best=v;bestKey=k;} } return {count:best,key:bestKey}; }
function overlapClusterMax(win){
  const byF=new Map(); for(const r of win){ if(!r.isRead||!r.file)continue; const o=typeof r.offset==='number'?r.offset:1, e=typeof r.endOffset==='number'?r.endOffset:(o+(r.limit||200)-1); (byF.get(r.file)||byF.set(r.file,[]).get(r.file)).push([o,e]); }
  let best=0, bestFile='';
  for(const [f,ivs] of byF){ if(ivs.length<3)continue; const pts=[]; for(const [a,b] of ivs){ pts.push([a,1],[b+1,-1]); } pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]); let cur=0,mx=0; for(const [,d] of pts){cur+=d;if(cur>mx)mx=cur;} if(mx>best){best=mx;bestFile=f;} }
  return {max:best,file:bestFile};
}
export function detectLoopCode(recent, opts={}){
  if(!Array.isArray(recent) || recent.length < (opts.windowSize||6)) return null;
  const win=recent.slice(-(opts.windowSize||6));
  const edits=win.filter(x=>x.isEdit).length;
  if(edits>0) return null; // edit in between = state-changing attempt, not a frozen loop
  const argRep=countMax(win,x=>x.argHash);
  if(argRep.count >= (opts.minArgRepeat||3)) return 'exact_repeat';
  const ov=overlapClusterMax(win);
  if(ov.max >= 3) return 'overlap_reread';
  const errRep=countMax(win,x=>x.isError?x.errSig:'');
  if(errRep.count >= 2) return 'error_repeat';
  let ab=0; for(let i=2;i<win.length;i++){ if(win[i].argHash===win[i-2].argHash && win[i].argHash!==win[i-1].argHash) ab++; }
  if(ab>=3) return 'ab_osc';
  return null;
}
export function createLoopMonitor(config={}){
  const cfg={...DEFAULT_LOOP_CONFIG, ...(config||{})};
  const states=new Map();
  const getS=(key)=>{ let s=states.get(key); if(!s){ s={ring:[],sinceLast:9999,total:0,lastCode:null,consec:0}; states.set(key,s); } return s; };
  return {
    config:cfg,
    onTurnStart(key='default'){ if(cfg.clearRingOnTurn){ const s=getS(key); s.ring=[]; s.lastCode=null; s.consec=0; } },
    onToolStep(key, step){
      try{
        if(!step || step.kind==='turn') { if(step && step.kind==='turn') this.onTurnStart(key); return null; }
        if(step.kind && step.kind!=='tool') return null;
        const s=getS(key); s.sinceLast++;
        if(!cfg.enabled) return null;
        s.ring.push(step); if(s.ring.length>cfg.windowSize) s.ring.shift();
        if(s.sinceLast<cfg.cooldownSteps || s.total>=cfg.maxPerSession) return null;
        const code=detectLoopCode(s.ring,cfg);
        if(!code){ s.consec=0; s.lastCode=null; return null; }
        s.consec=(s.lastCode===code?s.consec:0)+1; s.lastCode=code;
        if(s.consec<cfg.minConsecWindows) return null;
        s.consec=0; s.lastCode=null; s.sinceLast=0; s.total++;
        return { code, text: LOOP_TEXT[code], sessionTotal:s.total };
      }catch{ return null; }
    },
    _state:key=>getS(key)
  };
}
export function extractToolFingerprint(name, args, isError, contentText) {
  try {
    const a = typeof args === 'string' ? JSON.parse(args) : (args || {})
    const file = String(a.file_path || a.path || '').toLowerCase().replace(/\\/g, '/')
    const offset = typeof a.offset === 'number' ? a.offset : null
    const limit = typeof a.limit === 'number' ? a.limit : (name === 'read' ? 200 : null)
    const cmd = typeof a.command === 'string' ? a.command.replace(/\s+/g, ' ').slice(0, 80) : ''
    const pattern = typeof a.pattern === 'string' ? a.pattern.slice(0, 50) : ''
    const sigObj = (file || offset !== null) ? { name, file, offset, limit, pattern } : (cmd ? { name, cmd } : { name, pattern, raw: JSON.stringify(a).slice(0, 80) })
    let h = 0; const s = JSON.stringify(sigObj)
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0
    const errNorm = String(contentText || '').replace(/\d+/g, '#').slice(0, 120)
    return { kind: 'tool', name, file, offset, limit, endOffset: offset !== null ? offset + (limit || 200) - 1 : null, cmd, argHash: String(h), isEdit: name === 'write' || name === 'edit' || name === 'apply_patch', isRead: name === 'read', isError: !!isError, errSig: isError ? errNorm : '' }
  } catch { return null }
}
