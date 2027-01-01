"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const el = tag => document.createElement(tag);
  const hues = "black blue red magenta green cyan yellow white".split(" ");
  const rgb = (h, bright) => [2,4,1].map(bit => h & bit ? (bright ? 255 : 192) : 0);
  const palette = Array.from({length:16}, (_,i) => rgb(i & 7, i >= 8));
  const paint = (h,b) => 'rgb(' + rgb(h,b).join(',') + ')';
  const describe = ([p,s,b]) => [b?'bright':'dim', hues[p], hues[s]].join(' ');
  const offset = address => address - 0x4000 + 27;
  // Tweak-F1.py masks, stored in the blitter's bottom-up cell order.
  const side = {width:10, height:2, bits:0x6c18, attrs:0x6cb8, number:5,
    mask:'11011112010101011021', primary:'00001110000000000010'};
  const top = {width:11, height:5, bits:0x7edc, attrs:0x8094, number:30,
    mask:'0000111000010011110111111101101111001111011100001110000',
    primary:'0000000000000001110110000000001100000111011000000000000'};
  let ram;
  const numberInk = p => p===0 ? 6 : p<=2 ? 7 : 0;
  // Each starting-grid plate has four 8x8 cells, bottom row first.
  // Its ink and paper are reversed relative to the small body number.
  function drawPlate(canvas,n,[p,,bright]) {
    canvas.width=canvas.height=16;
    canvas.hidden=!ram;
    if (!ram) return;
    const ctx=canvas.getContext('2d'), pixels=ctx.createImageData(16,16);
    const start=offset(0x8fd3)+(n-1)*36;
    const paper=palette[p+(bright?8:0)], ink=palette[numberInk(p)+(bright?8:0)];
    for(let y=0;y<16;y++) for(let x=0;x<16;x++){
      const cell=(y<8?2:0)+(x>>3);
      const bit=ram[start+8*cell+(y&7)] & (128>>(x&7));
      const i=4*(16*y+x);
      pixels.data.set(bit?ink:paper,i);
      pixels.data[i+3]=255;
    }
    ctx.putImageData(pixels,0,0);
  }
  function attributes(view, team, [p,s,b]) {
    const start = offset(view.attrs) + team * view.mask.length;
    return ram.slice(start,start+view.mask.length).map((a,i) => {
      if (i===view.number) return p | (numberInk(p)<<3) | (b?64:0);
      const mask = view===side && team===1 && i===11 ? 0 : +view.mask[i];
      if (mask) {
        const primary = view.primary[i]==='1', h = primary?p:s;
        a = (a & ~64) | (primary && b?64:0);
        if (mask&1) a = (a & ~7) | h;
        if (mask&2) a = (a & ~56) | (h<<3);
      }
      if (view===top) {
        if ([4,5,6,48,49,50].includes(i)) a = (a & ~71) | s;
        if ([15,16,17,28,37,38,39].includes(i)) a = (a & ~56) | ((a&7)<=2?56:0);
      }
      return a;
    });
  }
  function draw(canvas, view, n, pair) {
    const w=canvas.width=view.width*8, h=canvas.height=view.height*8;
    const ctx=canvas.getContext('2d');
    const [p,s,b]=pair;
    if (!ram) {
      // Swatches still work when a local page cannot fetch its sibling snapshot.
      ctx.fillStyle=paint(p,b); ctx.fillRect(0,0,w,h);
      ctx.fillStyle=paint(s,false); ctx.fillRect(0,0,w/3,h);
      ctx.fillStyle=paint(numberInk(p),b); ctx.font='bold 11px monospace';
      ctx.fillText(n, w/2,h/2+4);
      return;
    }
    const image=ctx.createImageData(w,h);
    attributes(view, Math.floor((n-1)/2), pair).forEach((a,i) => {
      const base = i===view.number ? offset(0x7dc8)+(n-1)*8 : offset(view.bits)+i*8;
      const left=i%view.width*8, y0=h-8-Math.floor(i/view.width)*8;
      for(let y=0;y<8;y++) for(let x=0;x<8;x++) {
        const hue = ram[base+y] & (128>>x) ? a&7 : (a>>3)&7;
        const pos=((y+y0)*w+left+x)*4;
        image.data.set(palette[hue+(a&64?8:0)],pos);
        image.data[pos+3]=255;
      }
    });
    ctx.putImageData(image,0,0);
  }

  const initial = {
    names:['McLaren','Williams','Ferrari','Benetton','Jordan','Tyrrell'],
    pairs:[[7,2,true],[1,6,true],[2,2,true],[4,6,false],[5,4,false],[0,0,false]],
    year:'1991'
  };
  const copy = obj => JSON.parse(JSON.stringify(obj));
  let state=copy(initial), baseline=copy(initial), active=0, mode='all';
  const history=[], cards=[], cars=[];
  function remember(){
    history.push(copy(state));
    if(history.length>100) history.shift();
  }
  function message(text='',error=false){
    $('message').textContent=text;
    $('message').className=error?'error':'';
  }
  function label(i){return state.names[i].trim() || 'Team '+(i+1)}
  function choose(i){
    active=i; message(); refresh();
  }
  function buildTeams(){
    for(let i=0;i<6;i++) {
      const card=el('div'); card.className='card';
      card.innerHTML='<div class="bar"><small></small><input maxlength="8" spellcheck="false"><code></code></div><button><canvas></canvas><canvas></canvas></button>';
      const input=card.querySelector('input'), button=card.querySelector('button');
      card.querySelector('small').textContent=(2*i+1)+' / '+(2*i+2);
      input.setAttribute('aria-label','Label for team '+(i+1));
      input.onfocus=()=>{choose(i);input.select()};
      input.oninput=()=>{remember();state.names[i]=input.value;refresh(false)};
      button.onclick=()=>choose(i);
      cards.push({card,button,input}); $('teams').append(card);
    }
    // Pair the two cars of each team in a staggered comparison.
    for(const n of [1,2,3,4,5,6,7,8,9,10,11,12]){
      const btn=el('button'),c=el('canvas');
      const plate=el('canvas');
      plate.className='plate';
      btn.append(c,plate);btn.onclick=()=>choose((n-1)>>1);
      cars.push({n,btn,c,plate});$('track').append(btn);
    }
  }
  function matrix(){
    const table=$('palette'); table.replaceChildren();
    for(let s=-1;s<7;s++){
      const header=el('strong');header.textContent=hues[s]||'Primary';
      header.style.setProperty('--paint',s<0?'transparent':paint(s,false));table.append(header);
    }
    for(const b of [false,true]){
      if(mode!=='all' && mode!==(b?'bright':'dim')) continue;
      for(let p=0;p<(b?8:7);p++){
        const row=el('span');row.textContent=(b?'bright ':'dim ')+hues[p];
        row.style.setProperty('--paint',paint(p,b));table.append(row);
        for(let s=0;s<7;s++){
          const pair=[p,s,b],btn=el('button'),c=el('canvas');
          btn.dataset.secondary=hues[s];btn.title=describe(pair);btn.setAttribute('aria-label',btn.title);
          btn.append(c);draw(c,side,2*active+1,pair);
          btn.onclick=()=>{
            if(describe(state.pairs[active])!==btn.title){
              remember();state.pairs[active]=pair;
            }
            message();refresh(false);
          };
          table.append(btn);
        }
      }
    }
  }
  function step(delta){
    const y=$('palette').getBoundingClientRect().top;
    choose((active+delta+6)%6);
    window.scrollBy(0,$('palette').getBoundingClientRect().top-y);
  }
  $('prev').onclick=()=>step(-1);
  $('next').onclick=()=>step(1);
  function refresh(rebuild=true){
    $('current').textContent=label(active)+' · '+describe(state.pairs[active]);
    draw($('mini'),side,2*active+1,state.pairs[active]);
    $('undo').disabled=!history.length;
    $('target').textContent=label(active);
    $('year').value=state.year;
    cards.forEach(({card,input,button},i)=>{
      if(input.value!==state.names[i]) input.value=state.names[i];
      card.classList.toggle('selected',active===i);
      button.setAttribute('aria-pressed',active===i);
      button.setAttribute('aria-label','Select '+label(i));
      card.querySelector('code').textContent=describe(state.pairs[i]);
      button.querySelectorAll('canvas').forEach((c,j)=>draw(c,side,2*i+j+1,state.pairs[i]));
    });
    for(const {n,btn,c,plate} of cars){
      const team=(n-1)>>1;btn.title=label(team)+' #'+n;
      btn.setAttribute('aria-label',btn.title);btn.setAttribute('aria-pressed',active===team);
      draw(c,top,n,state.pairs[team]);
      drawPlate(plate,n,state.pairs[team]);
    }
    if(rebuild) matrix();
    const selected=describe(state.pairs[active]);
    for(const btn of $('palette').querySelectorAll('button'))btn.setAttribute('aria-pressed',btn.title===selected);
    const groups=new Map();
    state.pairs.forEach(([p,s,b],i)=>{
      const key=describe([p,s,b&&p!==0]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(label(i));
    });
    const duplicates=[...groups.values()].filter(g=>g.length>1).map(g=>g.join(' / '));
    $('warning').textContent=duplicates.length?'Matching body colours — '+duplicates.join(' · '):'';
  }
  function parseColour(line){
    let parts=line.toLowerCase().replace(/[-,/]+/g,' ').trim().split(/\s+/);
    const explicit=['dim','bright'].includes(parts[0]) && parts.length>1;
    const bright=!explicit || parts.shift()==='bright';
    if(parts.length===1) parts.push(parts[0]);
    const [p,s]=parts.map(v=>/^[0-7]$/.test(v)?Number(v):hues.indexOf(v==='purple'?'magenta':v));
    if(parts.length!==2 || p<0 || s<0) throw Error('Unknown colour combination “'+line+'”.');
    if(p===7 && !(explicit && bright)) throw Error('White primary requires “bright white” and a secondary colour.');
    if(s===7) throw Error('Secondary paint cannot be white.');
    return [p,s,bright];
  }
  async function importFiles(files){
    const changes={},years=new Set();
    for(const f of files){
      const match=f.name.match(/^(teams|colou?rs)(?:[_-](\d{4}))?\.txt$/i);
      if(!match) throw Error('Use colors_YYYY.txt or teams_YYYY.txt.');
      const field=match[1].toLowerCase()==='teams'?'names':'pairs';
      if(changes[field]) throw Error('Choose only one file of each kind.');
      if(match[2])years.add(match[2]);
      const rows=(await f.text()).split(/\r\n?|\n/).map(x=>x.trim()).filter(x=>x && !x.startsWith('#'));
      if(!rows.length || rows.length>6)throw Error(f.name+' needs one to six entries.');
      changes[field]=rows.map(x=>{
        if(field==='pairs')return parseColour(x);
        if(!/^[ -~]{1,8}$/.test(x))throw Error('Use up to eight ASCII characters per team.');
        return x;
      });
    }
    if(years.size>1)throw Error('Choose files from the same season.');
    remember();
    for(const k in changes){
      state[k].splice(0,changes[k].length,...changes[k]);
      baseline[k]=copy(state[k]);
    }
    if(years.size)state.year=baseline.year=[...years][0];
    message('Imported '+files.map(f=>f.name).join(' and ')+'.');refresh();
  }
  $('files').onchange=async e=>{
    const files=[...e.target.files];e.target.value='';
    if(files.length)try{await importFiles(files)}catch(err){message(err.message,true)}
  };
  $('load').onclick=()=>$('files').click();
  $('year').oninput=e=>{state.year=e.target.value;message()};
  $('save').onclick=()=>{
    if(!/^[1-9]\d{3}$/.test(state.year)){message('Enter a four-digit year.',true);$('year').focus();return}
    const link=el('a');link.download='colors_'+state.year+'.txt';
    const lines=state.pairs.map(describe).join('\n')+'\n';
    link.href=URL.createObjectURL(new Blob([lines],{type:'text/plain'}));
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    message('Download requested for '+link.download+'. Team labels stay in the designer.');
  };
  $('grid').onclick=()=>{
    $('track').hidden=!$('track').hidden;
    $('grid').setAttribute('aria-pressed',!$('track').hidden);
  };
  $('reset').onclick=()=>{remember();state=copy(baseline);message('Restored the starting colours and labels.');refresh()};
  $('undo').onclick=()=>{if(history.length){state=history.pop();message();refresh()}};
  for(const btn of $('filter').children)btn.onclick=()=>{
    mode=btn.dataset.mode;
    for(const other of $('filter').children)other.setAttribute('aria-pressed',btn===other);
    refresh();
  };
  function loadSnapshot(buffer){
    const a=new Uint8Array(buffer);
    if(a.length!==49179 || !Array.from({length:12},(_,i)=>i).every(i=>{
      const addr=offset(0x7db0)+2*i;
      return a[addr]+256*a[addr+1]===0x7dc8+i*8;
    }))throw Error('Choose the 48K MOD-BN base snapshot.');
    ram=a;$('source').hidden=true;refresh();
  }
  $('browse').onclick=()=>$('snapshot').click();
  $('snapshot').onchange=async e=>{
    const f=e.target.files[0];e.target.value='';
    if(f)try{loadSnapshot(await f.arrayBuffer());cacheGraphics();message()}catch(err){message(err.message,true)}
  };
  $('scale').onchange=()=>{
    document.body.dataset.scale=$('scale').value;
    follow();
  };
  buildTeams();refresh();
  const floating=$('floating');
  function follow(){
    const box=$('palette').getBoundingClientRect();
    floating.hidden=box.top>120 || box.bottom<80;
  }
  window.addEventListener('scroll',follow,{passive:true});
  window.addEventListener('resize',follow);
  follow();
  // Only reference graphics are retained. The source snapshot is never modified.
  const snapshotName='F1-2026-MOD-BN.sna';
  const remote='https://raw.githubusercontent.com/Niceno/Formula-One-2026-MOD-BN/main/'+snapshotName;
  const localPage=location.protocol==='file:';
  const cacheKey='MOD-BN:graphics:v1:'+location.pathname;
  const ranges=[[0x6c18,160+120],[0x7db0,24+96],[0x7edc,440+330],[0x8fd3,36*12]];
  function cacheGraphics(){
    try {
      const parts=ranges.map(([address,size])=>{
        const i=offset(address);
        return String.fromCharCode(...ram.subarray(i,i+size));
      });
      localStorage.setItem(cacheKey,btoa(parts.join('')));
    } catch { /* The live snapshot also works with storage disabled. */ }
  }
  function restoreGraphics(){
    try {
      const saved=localStorage.getItem(cacheKey);
      if(!saved)return;
      const bytes=Uint8Array.from(atob(saved),c=>c.charCodeAt(0));
      if(bytes.length!==ranges.reduce((n,r)=>n+r[1],0))return;
      const a=new Uint8Array(49179);
      let i=0;
      for(const [address,size] of ranges){
        a.set(bytes.subarray(i,i+size),offset(address));i+=size;
      }
      loadSnapshot(a.buffer);
    } catch { /* Fall through to automatic loading. */ }
  }
  async function autoLoad(){
    restoreGraphics();
    if(!ram)$('progress').hidden=false;
    for(const url of (localPage?[remote]:[snapshotName,remote])){
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),9000);
      try {
        const response=await fetch(url,{signal:controller.signal,credentials:'omit',
          referrerPolicy:'no-referrer',cache:'no-cache'});
        if(!response.ok)continue;
        loadSnapshot(await response.arrayBuffer());
        cacheGraphics();
        break;
      } catch { /* Keep cached graphics or try the next source. */ }
      finally { clearTimeout(timer); }
    }
    $('progress').hidden=true;
    $('source').hidden=!!ram;
  }
  autoLoad();
})();
