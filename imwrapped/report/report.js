/* iMessage Wrapped report: builds the story slides from a stats object and exports them as PNGs.
 *
 * Two ways to run:
 *  - Self-contained download: window.__WRAPPED_DATA__ (stats) and window.__WRAPPED_FONTS__ (base64 woff2)
 *    are set by an inline script before this one.
 *  - On the website: report.html loads this file, and the parent page sends the stats with
 *    postMessage({type: "wrapped-data", stats}).
 *
 * `?export=N` shows slide N alone at full size (used by the command-line export.py).
 * Makes no network requests except fetching the site's own font files (website mode only).
 */
(function () {
"use strict";

const $ = s => document.querySelector(s);
const fmt = n => n == null ? "–" : Number(n).toLocaleString("en-US");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function nm(s){ if(!s) return "Unknown"; const d=s.replace(/\D/g,"");
  if(/^\d{10}$/.test(s)) return `(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}`;
  if(/^\+?\d+$/.test(s)) return "+"+d; return s; }
const first = s => { const n=nm(s); return /^[(+\d]/.test(n)||n.includes("@") ? n : n.split(" ")[0]; };
function dur(s){ if(s==null) return ["–",""]; if(s<60) return [Math.round(s),"sec"]; if(s<3600) return [(s/60).toFixed(1),"min"]; return [(s/3600).toFixed(1),"hr"]; }
const MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
const WD=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const HR=h=>h===0?"12am":h<12?h+"am":h===12?"12pm":(h-12)+"pm";
const dateFmt=s=>new Date(s+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"});
const emo=e=>[...e].length===1&&e.codePointAt(0)<0x1F000?e+"️":e;
const argmax=a=>a.reduce((b,v,i)=>v>a[b]?i:b,0);
const tot=a=>a.map(d=>d.sent+d.received);
const pct=(a,b)=>b?Math.round(100*a/b):0;

const THEMES={
  violet:{bg:"#141127",glow:"#5b2fff",acc:"#d4ff3f"},
  navy:  {bg:"#0d1b33",glow:"#1f6bff",acc:"#8fe3ff"},
  plum:  {bg:"#2a0d20",glow:"#ff2d7e",acc:"#ffb3d6"},
  forest:{bg:"#0e2620",glow:"#10b981",acc:"#c8ff9e"},
  night: {bg:"#07070f",glow:"#3b2cff",acc:"#b9b2ff"},
  ember: {bg:"#2b1206",glow:"#ff5a0a",acc:"#ffc27a"},
  lime:  {bg:"#d4ff3f",glow:"#f4ffc4",acc:"#14110d",fg:"#14110d",light:1},
};

// ------------------------------------------------------------------ fonts
const FONT_FACES = [
  { key:"latin", file:"BricolageGrotesque-latin.woff2",
    range:"U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  { key:"ext", file:"BricolageGrotesque-latin-ext.woff2",
    range:"U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF" },
];
const fontFaceCSS = b64 => FONT_FACES.map(f => b64[f.key] ? `@font-face{font-family:"Bricolage";font-weight:300 800;font-display:block;src:url(data:font/woff2;base64,${b64[f.key]}) format("woff2");unicode-range:${f.range}}` : "").join("\n");

// Base64 copies of the fonts, needed to embed them in exported PNGs.
let fontB64 = window.__WRAPPED_FONTS__ || null;
const fontsReady = fontB64
  ? Promise.resolve().then(() => { // download mode: register the embedded fonts
      const st = document.createElement("style"); st.textContent = fontFaceCSS(fontB64); document.head.appendChild(st); })
  : Promise.all(FONT_FACES.map(f => fetch("../fonts/" + f.file).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null)))
      .then(bufs => { // website mode: fetched once at page load, then registered from memory (no later requests)
        fontB64 = {};
        bufs.forEach((b, i) => { if (!b) return; const f = FONT_FACES[i];
          fontB64[f.key] = b64(new Uint8Array(b));
          try { document.fonts.add(new FontFace("Bricolage", b, { weight: "300 800", unicodeRange: f.range, display: "block" })); } catch {} });
        return Promise.all([...document.fonts].map(f => f.load().catch(() => null))); });
function b64(bytes){ let s=""; for(let i=0;i<bytes.length;i+=0x8000) s+=String.fromCharCode.apply(null, bytes.subarray(i,i+0x8000)); return btoa(s); }

// ------------------------------------------------------------------ state
const params=new URLSearchParams(location.search);
["sat","sab","sal","sar"].forEach(k=>params.has(k)&&document.documentElement.style.setProperty("--"+k,params.get(k)+"px"));
let D=null, S=[], slides=[], bars=[], cur=-1, exportN=null;

// ------------------------------------------------------------------ building blocks
const legend=`<div class="legend r" style="--d:2"><span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--them)"></i>Them</span></div>`;
function hbars(items,{single=null,start=1,d0=2,big=false}={}){
  const max=Math.max(1,...items.map(d=>single?d.n:d.sent+d.received));
  return `<div class="hb${big?" big":""}">${items.map((d,i)=>{const t=single?d.n:d.sent+d.received;
    const tip=single?`${d.label}\n${fmt(t)}`:`${d.label}\nYou sent: ${fmt(d.sent)}\nThey sent: ${fmt(d.received)}\nTotal: ${fmt(t)}`;
    const segs=single?`<span class="mk" style="flex:1;background:var(--${single})"></span>`
      :`<span class="mk" style="flex:${d.sent} 1 0;background:var(--you)"></span><span class="mk" style="flex:${d.received} 1 0;background:var(--them)"></span>`;
    return `<div class="hb-row r" style="--d:${i+d0}" data-tip="${esc(tip)}"><span class="hb-pos">${i+start}</span><span class="hb-name">${esc(d.label)}</span>
      <div class="hb-bar"><div class="hb-track" style="--d:${i};width:calc((100% - 16cqw) * ${(t/max).toFixed(4)})">${segs}</div><b>${fmt(t)}</b></div></div>`;}).join("")}</div>`;
}
function rank(rows,meta,{start=1,d0=2}={}){
  return `<ol class="rank">${rows.map((r,i)=>`<li class="r" style="--d:${i+d0}"><span class="pos">${i+start}</span><span class="nm">${esc(r.label??nm(r.name))}</span><span class="mt">${meta(r)}</span></li>`).join("")}</ol>`;
}
function monthsChart(mb,bm){
  const W=1000,H=560,pad=70,bw=(W-pad)/12,max=Math.max(1,...mb),sy=v=>v/max*(H-80);
  let s=`<svg viewBox="0 0 ${W} ${H+56}" role="img" aria-label="Messages by month">`;
  [.5,1].forEach(f=>{const y=H-sy(max*f);const v=max*f;s+=`<line x1="${pad}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--ink3)" stroke-width="2"/><text x="${pad-14}" y="${y+11}" font-size="30" text-anchor="end">${v>=1000?Math.round(v/1000)+"k":Math.round(v)}</text>`;});
  D.by_month.forEach((d,i)=>{const x=pad+i*bw+bw*.14,w=bw*.72,hs=sy(d.sent),hr=sy(d.received);
    s+=`<g data-tip="${MONTHS[i]}\nYou sent: ${fmt(d.sent)}\nThey sent: ${fmt(d.received)}\nTotal: ${fmt(d.sent+d.received)}"><rect x="${pad+i*bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>
     <g class="col" style="--d:${i}"><rect class="mk" x="${x}" y="${H-hs}" width="${w}" height="${hs}" rx="9" fill="var(--you)"/>
     <rect class="mk" x="${x}" y="${H-hs-hr}" width="${w}" height="${Math.max(hr-5,0)}" rx="9" fill="var(--them)"/></g>
     ${i===bm?`<text x="${x+w/2}" y="${H-hs-hr-16}" font-size="32" font-weight="700" text-anchor="middle" style="fill:var(--ink)">${fmt(d.sent+d.received)}</text>`:""}
     <text x="${x+w/2}" y="${H+44}" font-size="30" text-anchor="middle" ${i===bm?'style="fill:var(--ink)" font-weight="700"':""}>${MONTHS[i][0]}</text></g>`;});
  return s+"</svg>";
}
function heatChart(){
  const W=1000,lab=70,cw=(W-lab)/24,ch=cw*1.9,m=D.heat,max=Math.max(1,...m.flat());
  let s=`<svg viewBox="0 0 ${W} ${7*ch+50}" role="img" aria-label="Messages by weekday and hour">`;
  m.forEach((row,r)=>{s+=`<text x="${lab-14}" y="${r*ch+ch/2+10}" font-size="28" text-anchor="end">${WD[r].slice(0,2)}</text>`;
    row.forEach((v,h)=>{const k=v/max;
      s+=`<rect class="mk" data-tip="${WD[r]} ${HR(h)}–${HR((h+1)%24)}\n${fmt(v)} messages" x="${lab+h*cw+2}" y="${r*ch+2}" width="${cw-4}" height="${ch-4}" rx="8" fill="var(--acc)" fill-opacity="${(0.06+0.94*Math.pow(k,1.15)).toFixed(3)}"/>`;});});
  [0,6,12,18].forEach(h=>s+=`<text x="${lab+h*cw+cw/2}" y="${7*ch+40}" font-size="28" text-anchor="middle">${HR(h)}</text>`);
  return s+"</svg>";
}

// ------------------------------------------------------------------ slides
function buildSlides(){
  S=[];
  const add=(theme,html,extra="")=>S.push({theme,html,extra});
  const T=D.totals, H=D.haha||{}, R=D.reply||{};
  const mb=tot(D.by_month), wb=tot(D.by_weekday);
  const bm=argmax(mb), bw=argmax(wb);
  const peak=argmax(D.heat.flat()), pr=Math.floor(peak/24), ph=peak%24;
  const days=Math.max(1,Math.round((new Date(D.range_end+"T12:00")-new Date(D.year+"-01-01T12:00"))/864e5)+1);
  const people=(D.top_people||[]).map(d=>({...d,label:nm(d.name)}));
  const groups=(D.top_groups||[]).map(d=>({...d,label:d.name.split(", ").map(nm).join(", ")}));
  const st=(D.streaks||[])[0], ng=(D.night||[])[0], lor=(D.left_on_read||[])[0];
  const fc=H.funny_count||[], fa=H.fans_count||[];
  const tapGiven=(D.tap_me||[]).map(([k,n])=>({label:k,n})), tapGot=(D.tap_them||[]).map(([k,n])=>({label:k,n}));
  const hahaGiven=((D.tap_me||[]).find(([k])=>k.includes("Haha"))||[0,0])[1];

  add("violet",`<div class="body">
    <div class="r" style="font-size:14cqw;line-height:1;margin-bottom:3cqw" aria-hidden="true">💬</div>
    <div class="h r" style="--d:1;font-size:17.5cqw;line-height:.86;letter-spacing:-.045em">iMessage<br>Wrapped</div>
    <div class="mega r" style="--d:2;font-size:13.5cqw;line-height:1">${D.year}</div>
    <div class="h r" style="--d:3;font-size:8.5cqw;margin-top:4cqw">Your year in <em>texts</em>.</div>
    <p class="p r" style="--d:4">${fmt(T.messages)} messages, ${fmt(T.people)} people and ${fmt(T.groups)} group chats. Let's get into it.</p>
   </div>`,"--gx:85%;--gy:-25cqw");

  add("navy",`<div class="body">
    <div class="kicker r">The grand total</div>
    <div class="mega r fit" style="--d:1">${fmt(T.messages)}</div>
    <div class="h r" style="--d:2">messages, or about <em>${fmt(Math.round(T.messages/days))}</em> a day.</div>
    <div class="duo r" style="--d:3;margin-top:3cqw">
     <div class="tile"><div class="n">${fmt(T.sent)}</div><div class="l"><i class="sw" style="background:var(--you)"></i>sent by you · ${pct(T.sent,T.messages)}%</div></div>
     <div class="tile"><div class="n">${fmt(T.received)}</div><div class="l"><i class="sw" style="background:var(--them)"></i>sent to you · ${pct(T.received,T.messages)}%</div></div>
    </div>
    <p class="p r" style="--d:4">${T.received>T.sent&&T.sent?`You're more of a <b>listener</b>. For every text you sent, ${(T.received/T.sent).toFixed(1)} came back.`:`You carry the conversation: you sent more than you got.`}</p>
   </div>`);

  if(people.length){ const p1=people[0];
    add("plum",`<div class="body" style="gap:3.2cqw">
      <div class="kicker r">Your #1 person</div>
      <div class="h r fit" style="--d:1;font-size:13cqw">${esc(p1.label)}</div>
      <p class="p r" style="--d:1"><b>${fmt(p1.sent+p1.received)}</b> one-on-one messages this year.</p>
      ${legend}
      ${hbars(people.slice(0,5),{big:true})}
     </div>`,"--gx:10%;--gy:-45cqw"); }

  if(groups.length){ const g0=groups[0];
    add("forest",`<div class="body" style="gap:3.2cqw">
      <div class="kicker r">Group chat of the year</div>
      <div class="h r fit" style="--d:1;font-size:13cqw">${esc(g0.label)}</div>
      <p class="p r" style="--d:1"><b>${fmt(g0.sent+g0.received)}</b> messages from ${g0.members} people, and <b>${fmt(g0.sent)}</b> of them were yours.</p>
      ${legend}
      ${hbars(groups.slice(0,5),{big:true})}
     </div>`,"--gx:90%"); }

  add("violet",`<div class="body">
    <div class="kicker r">Peak season</div>
    <div class="h r" style="--d:1;font-size:14cqw"><em>${MONTHS[bm]}</em><br>was your month.</div>
    <p class="p r" style="--d:2"><b>${fmt(mb[bm])}</b> messages. Your busiest single day was <b>${dateFmt(T.busiest_day[0])}</b>, with <b>${fmt(T.busiest_day[1])}</b>.</p>
    ${legend}
    <div class="r" style="--d:3;margin-top:2cqw">${monthsChart(mb,bm)}</div>
   </div>`,"--gx:15%");

  add("navy",`<div class="body">
    <div class="kicker r">Prime time</div>
    <div class="h r" style="--d:1"><em>${WD[pr]}s</em> around <em>${HR(ph)}</em>.</div>
    <p class="p r" style="--d:2">That's when your phone never stops.
      The busiest hour of the week: <b>${fmt(D.heat[pr][ph])}</b> message${D.heat[pr][ph]===1?"":"s"} between ${HR(ph)} and ${HR((ph+1)%24)} on ${WD[pr]}s.
      ${bw===pr
        ?`${WD[bw]}s were the busiest day overall too, with <b>${fmt(wb[bw])}</b>.`
        :`The busiest day overall was ${WD[bw]}, with <b>${fmt(wb[bw])}</b>.`}</p>
    <div class="r" style="--d:3;margin-top:2cqw">${heatChart()}</div>
    <div class="legend r" style="--d:4;align-items:center;gap:1.6cqw">Quiet ${[.06,.25,.5,.75,1].map(o=>`<i style="background:var(--acc);opacity:${o};margin:0"></i>`).join("")} Busy</div>
   </div>`,"--gx:75%;--gy:95cqh");

  if(ng) add("night",`<div class="body">
    <div class="kicker r">Latest-night texter 🌙</div>
    <div class="h r fit" style="--d:1;font-size:13cqw">${esc(nm(ng.name))}</div>
    <p class="p r" style="--d:2">sent you <b>${fmt(ng.n)}</b> messages between midnight and 5am. That's ${ng.share}% of everything they sent you.</p>
    ${D.night.length>1?`<div class="r" style="--d:3;margin-top:1cqw">${rank(D.night.slice(1),r=>`<b>${fmt(r.n)}</b>`,{start:2,d0:3})}</div>`:""}
    <p class="p r" style="--d:8">You're guilty too: <b>${fmt(T.my_night_msgs)}</b> of your own texts went out after midnight.</p>
   </div>`,"--gx:85%;--gy:-55cqw");

  if(st&&st.days>=2) add("ember",`<div class="body">
    <div class="kicker r">Longest streak 🔥</div>
    <div class="mega r" style="--d:1;font-size:44cqw">${st.days}</div>
    <div class="h r" style="--d:2">days in a row with <em>${esc(nm(st.name))}</em>.</div>
    <p class="p r" style="--d:3">${dateFmt(st.from)} through ${dateFmt(st.to)}, without missing a day.</p>
    ${D.streaks.length>1?`<div class="r" style="--d:4;margin-top:1cqw">${rank(D.streaks.slice(1),r=>`<b>${r.days}</b> days`,{start:2,d0:4})}</div>`:""}
   </div>`,"--gx:50%;--gy:-65cqw");

  if(R.mine_median_s!=null&&R.theirs_median_s!=null){ const [myN,myU]=dur(R.mine_median_s), [thN,thU]=dur(R.theirs_median_s);
    add("forest",`<div class="body">
      <div class="kicker r">Reply speed ⏱</div>
      <div class="h r" style="--d:1;font-size:13cqw">${R.mine_median_s>R.theirs_median_s?`They're <em>faster</em> than you.`:`You're the <em>fast</em> one.`}</div>
      <div class="duo r" style="--d:2">
       <div class="tile"><div class="n">${myN}<span style="font-size:5cqw;font-weight:600;letter-spacing:0;margin-left:1.2cqw">${myU}</span></div><div class="l"><i class="sw" style="background:var(--you)"></i>your typical reply</div></div>
       <div class="tile"><div class="n">${thN}<span style="font-size:5cqw;font-weight:600;letter-spacing:0;margin-left:1.2cqw">${thU}</span></div><div class="l"><i class="sw" style="background:var(--them)"></i>their typical reply</div></div>
      </div>
      <p class="p r" style="--d:3">Median reply time in one-on-one chats, across <b>${fmt(R.n_mine+R.n_theirs)}</b> back-and-forths. Gaps longer than 12 hours don't count as replies.</p>
     </div>`,"--gx:15%;--gy:75cqh"); }

  if((D.emoji_me||[]).length) add("plum",`<div class="body">
    <div class="kicker r">Your emoji of the year</div>
    <div class="emo-hero r" style="--d:1">${emo(D.emoji_me[0][0])}</div>
    <p class="p r" style="--d:2;text-align:center">You sent it <b>${fmt(D.emoji_me[0][1])}</b> times.</p>
    ${D.emoji_me.length>1?`<div class="emo-row r" style="--d:3">${D.emoji_me.slice(1,6).map(([e,n])=>`<div><span>${emo(e)}</span><small>${fmt(n)}</small></div>`).join("")}</div>`:""}
    ${(D.emoji_them||[]).length?`<div class="kicker r" style="--d:4;margin-top:3cqw;color:var(--ink2)">What they sent you</div>
    <div class="emo-row r" style="--d:5">${D.emoji_them.slice(0,5).map(([e,n])=>`<div><span>${emo(e)}</span><small>${fmt(n)}</small></div>`).join("")}</div>`:""}
   </div>`,"--gx:50%;--gy:5cqh");

  if(tapGiven.length||tapGot.length) add("violet",`<div class="body" style="gap:3.4cqw">
    <div class="kicker r">Tapbacks</div>
    <div class="h r" style="--d:1">${hahaGiven?`You laughed <em>${fmt(hahaGiven)}</em> times.`:`You reacted <em>${fmt(T.tapbacks_sent)}</em> times.`}</div>
    <p class="p r" style="--d:2">That's out of <b>${fmt(T.tapbacks_sent)}</b> tapbacks you gave, and you got <b>${fmt(T.tapbacks_received)}</b> back.</p>
    ${tapGiven.length?`<div class="kicker r" style="--d:3;color:var(--ink2);margin-top:2cqw">You gave</div>${hbars(tapGiven.slice(0,3),{single:"you",d0:3})}`:""}
    ${tapGot.length?`<div class="kicker r" style="--d:6;color:var(--ink2);margin-top:2cqw">You got</div>${hbars(tapGot.slice(0,3),{single:"them",d0:7})}`:""}
   </div>`,"--gx:80%;--gy:-40cqw");

  if(lor) add("navy",`<div class="body">
    <div class="kicker r">Left on read 👀</div>
    <div class="h r" style="--d:1;font-size:14cqw">Sorry, <em>${esc(first(lor.name))}</em>.</div>
    <p class="p r" style="--d:2">You read their last message and didn't reply, not even with a tapback, for at least a day. It happened <b>${lor.n}</b> time${lor.n===1?"":"s"}.</p>
    <div class="r" style="--d:3;margin-top:1cqw">${rank(D.left_on_read.slice(0,5),r=>`<b>${r.n}</b>×`,{d0:3})}</div>
   </div>`,"--gx:85%");

  if(fc.length) add("ember",`<div class="body" style="gap:4.2cqw">
    <div class="kicker r">The Haha Awards 😂</div>
    <div class="h r" style="--d:1">The <em>funniest</em> people you know.</div>
    ${fc.slice(0,3).map((r,i)=>`<div class="bub r" style="--d:${i+2}"><div class="who"><span>#${i+1} &nbsp;${esc(nm(r.name))} · <b>${fmt(r.n)}</b> hahas</span></div>
      ${r.line?`<div class="msg">${esc(r.line)}<span class="ha">😂</span></div>`:""}</div>`).join("")}
    <p class="p r" style="--d:6">Counted from your haha and 😂 reactions. ${(H.funny_rate||[])[0]?`Best hit rate: <b>${esc(nm(H.funny_rate[0].name))}</b>, with ${H.funny_rate[0].rate.toFixed(1)} hahas per 100 messages.`:""}</p>
   </div>`,"--gx:15%;--gy:-50cqw");

  if(fa.length) add("plum",`<div class="body">
    <div class="kicker r">The Haha Awards 😂</div>
    <div class="h r" style="--d:1;font-size:13cqw">Your biggest <em>fans</em>.</div>
    <p class="p r" style="--d:2">These people laughed at your texts the most.</p>
    <div class="r" style="--d:3">${rank(fa,r=>`<b>${fmt(r.n)}</b> hahas`,{d0:3})}</div>
    <p class="p r" style="--d:8">${(H.fans_rate||[])[0]?`Easiest crowd: <b>${esc(nm(H.fans_rate[0].name))}</b>, who laughed at ${H.fans_rate[0].rate.toFixed(1)}% of your messages they saw.`:""}</p>
   </div>`,"--gx:85%;--gy:80cqh");

  // Your own most-reacted messages, drawn as sent iMessage bubbles with the tapback badge.
  const TT=D.top_texts||{};
  const hits=[["laugh","Most laughs","😂","laugh"],["heart","Most hearts","❤️","heart"]].filter(([k])=>TT[k]&&TT[k].text);
  if(hits.length) add("night",`<div class="body" style="gap:5cqw">
    <div class="kicker r">Your greatest hits</div>
    <div class="h r" style="--d:1">The texts that <em>landed</em>.</div>
    ${hits.map(([k,label,icon,word],i)=>{const t=TT[k];
      const to=t.group?t.to.split(", ").map(nm).join(", "):first(t.to);
      return `<div class="bub mine r" style="--d:${i*2+2}"><div class="who"><span>${label} · <b>${fmt(t.n)}</b> ${word}${t.n===1?"":"s"}</span></div>
        <div class="msg"><span class="tx">${esc(t.text)}</span><span class="ha">${icon}</span></div>
        <div class="who sub">to ${esc(to)} · ${dateFmt(t.date)}</div></div>`;}).join("")}
   </div>`,"--gx:20%;--gy:-40cqw");

  const sumCells=[`<div><div class="lab">Messages</div><div class="big">${fmt(T.messages)}</div></div>`];
  if((D.emoji_me||[]).length) sumCells.push(`<div><div class="lab">Top emoji</div><div class="big" style="letter-spacing:.05em">${D.emoji_me.slice(0,3).map(([e])=>emo(e)).join("")}</div></div>`);
  if(st&&st.days>=2) sumCells.push(`<div><div class="lab">Longest streak</div><div class="big">${st.days} days</div><div class="sm">with ${esc(first(st.name))}</div></div>`);
  if(fc.length) sumCells.push(`<div><div class="lab">Funniest</div><div class="big fit">${esc(first(fc[0].name))}</div><div class="sm">${fmt(fc[0].n)} hahas</div></div>`);
  else sumCells.push(`<div><div class="lab">Busiest month</div><div class="big">${MONTHS[bm].slice(0,3)}</div></div>`);
  const lists=[people.length?`<div><div class="lab">Top people</div><ol>${people.slice(0,5).map((p,i)=>`<li><span>${i+1}</span>${esc(p.label)}</li>`).join("")}</ol></div>`:"",
               groups.length?`<div><div class="lab">Top group chats</div><ol>${groups.slice(0,5).map((p,i)=>`<li><span>${i+1}</span>${esc(p.label)}</li>`).join("")}</ol></div>`:""].filter(Boolean);
  add("lime",`<div class="body" style="gap:7cqw">
    <div class="h title r" style="font-size:15cqw">My ${D.year}<br>in texts.</div>
    ${lists.length?`<div class="grid r" style="--d:1">${lists.join("")}</div>`:""}
    <div class="grid r" style="--d:2">${sumCells.join("")}</div>
   </div>`,"--gx:90%;--gy:-50cqw");
}

// ------------------------------------------------------------------ layout helpers
function fitBody(slide){ // scale a slide's content down if it is taller than the space between the paddings
  const b=slide.querySelector(".body"); if(!b) return;
  b.style.zoom=1; b.style.justifyContent="flex-start";
  let z=1; while(b.scrollHeight>b.clientHeight+1&&z>.6){z-=.02;b.style.zoom=z;}
  b.style.justifyContent="";
}
function fit(root){ // shrink single-line headlines until they fit the column
  root.querySelectorAll(".fit").forEach(el=>{
    if(!el.dataset.fs) el.dataset.fs=parseFloat(el.style.fontSize)||(parseFloat(getComputedStyle(el).fontSize)/root.closest(".story").clientWidth*100);
    let s=+el.dataset.fs; const w=el.parentElement.clientWidth; el.style.fontSize=s+"cqw";
    while(el.scrollWidth>w+1&&s>4){s-=.25;el.style.fontSize=s+"cqw";}});
  fitBody(root);
}
function slideHTML(s,i){ const t=THEMES[s.theme];
  return `<section class="slide${t.light?" sum":""}" aria-label="Slide ${i+1} of ${S.length}" style="--bg:${t.bg};--glow:${t.glow};--acc:${t.acc};${t.fg?`--fg:${t.fg};`:""}${s.extra}">${s.html}</section>`; }

function show(i){i=Math.max(0,Math.min(S.length-1,i)); if(i===cur) return; cur=i;
  slides.forEach((s,k)=>s.classList.toggle("active",k===i));
  bars.forEach((b,k)=>b.className=k<=i?"done":"");
  const t=THEMES[S[i].theme];
  $("#stage").style.setProperty("--stage",t.bg); $("#story").classList.toggle("light",!!t.light);
  const meta=document.querySelector('meta[name=theme-color]'); if(meta) meta.content=t.bg;
  $("#hint").style.opacity=i===0?1:0;
  fit(slides[i]);
  if(exportN===null&&window.parent===window) history.replaceState(null,"","#"+(i+1));
}

// ------------------------------------------------------------------ data tables
function table(title,head,rows){return `<h3>${title}</h3><table><tr>${head.map((h,i)=>`<th class="${i?"n":""}">${h}</th>`).join("")}</tr>${rows.map(r=>`<tr>${r.map((c,i)=>`<td class="${i?"n":""}">${typeof c==="number"?fmt(c):esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;}
function buildTables(){
  const H=D.haha||{}, R=D.reply||{};
  const people=(D.top_people||[]).map(d=>({...d,label:nm(d.name)}));
  const groups=(D.top_groups||[]).map(d=>({...d,label:d.name.split(", ").map(nm).join(", ")}));
  $("#dataBody").innerHTML=[
    table("Top people",["Person","You sent","They sent","Total"],people.map(d=>[d.label,d.sent,d.received,d.sent+d.received])),
    table("Top group chats",["Group","Members","You sent","Others sent","Total"],groups.map(d=>[d.label,d.members,d.sent,d.received,d.sent+d.received])),
    table("By month",["Month","You sent","They sent"],D.by_month.map((d,i)=>[MONTHS[i],d.sent,d.received])),
    table("By weekday",["Day","You sent","They sent"],D.by_weekday.map((d,i)=>[WD[i],d.sent,d.received])),
    table("By hour",["Hour","You sent","They sent"],D.by_hour.map((d,h)=>[HR(h),d.sent,d.received])),
    table("Latest-night texters (midnight–5am)",["Person","Messages","% of theirs"],(D.night||[]).map(r=>[nm(r.name),r.n,r.share+"%"])),
    table("Streaks",["Person","Days","From","To"],(D.streaks||[]).map(r=>[nm(r.name),r.days,r.from,r.to])),
    table("Reply time (1:1, gaps ≤ 12h)",["","Median","Mean","Replies"],[["You",dur(R.mine_median_s).join(" "),dur(R.mine_mean_s).join(" "),R.n_mine],["Them",dur(R.theirs_median_s).join(" "),dur(R.theirs_mean_s).join(" "),R.n_theirs]]),
    table("Emoji you sent",["Emoji","Count"],(D.emoji_me||[]).map(([e,n])=>[emo(e),n])),
    table("Emoji sent to you",["Emoji","Count"],(D.emoji_them||[]).map(([e,n])=>[emo(e),n])),
    table("Tapbacks given",["Tapback","Count"],D.tap_me||[]),
    table("Tapbacks received",["Tapback","Count"],D.tap_them||[]),
    table("Left on read",["Person","Times","% of their messages"],(D.left_on_read||[]).map(r=>[nm(r.name),r.n,r.rate+"%"])),
    table("Funniest people (by count)",["Person","Hahas","Per 100 of their msgs"],(H.funny_count||[]).map(r=>[nm(r.name),r.n,r.rate])),
    table("Funniest people (by rate, ≥50 msgs)",["Person","Hahas","Per 100 of their msgs"],(H.funny_rate||[]).map(r=>[nm(r.name),r.n,r.rate])),
    table("Your most-reacted messages",["","Reactions","To","Date","Message"],
      [["laugh","Most laughs"],["heart","Most hearts"]].filter(([k])=>(D.top_texts||{})[k]).map(([k,l])=>{const t=D.top_texts[k];return [l,t.n,t.group?t.to:nm(t.to),t.date,t.text];})),
    table("Biggest fans (by count)",["Person","Hahas","Per 100 of your msgs they saw"],(H.fans_count||[]).map(r=>[nm(r.name),r.n,r.rate])),
    table("Biggest fans (by rate, ≥50 msgs)",["Person","Hahas","Per 100 of your msgs they saw"],(H.fans_rate||[]).map(r=>[nm(r.name),r.n,r.rate])),
  ].join("")+`<p style="margin-top:24px;color:#888;font-size:12px">Generated ${esc(D.generated)}. Tapbacks are not counted as messages. ${fmt(H.edges)} haha reactions were linked to messages (${fmt(H.unlinked)} couldn't be).</p>`;
}

// ------------------------------------------------------------------ start
function start(stats){
  D=stats; cur=-1;
  buildSlides();
  exportN=params.has("export")?Math.max(0,Math.min(S.length-1,parseInt(params.get("export"))-1)):null;
  if(exportN!==null) document.documentElement.classList.add("export");
  $("#slides").innerHTML=S.map(slideHTML).join("");
  $("#prog").innerHTML=S.map(()=>"<i></i>").join("");
  slides=[...document.querySelectorAll("#slides .slide")]; bars=[...document.querySelectorAll("#prog i")];
  buildTables();
  show(exportN ?? (window.parent===window ? (parseInt(location.hash.slice(1))-1||0) : 0));
  fontsReady.then(()=>document.fonts.ready).then(()=>{fit(slides[cur]);document.documentElement.dataset.ready=1;});
  window.__slideCount=S.length; document.documentElement.dataset.slides=S.length;
}

// ------------------------------------------------------------------ interaction (registered once)
$("#story").addEventListener("click",e=>{if(e.target.closest("button")||!S.length)return;
  const r=e.currentTarget.getBoundingClientRect(); show(cur+((e.clientX-r.left)<r.width*.3?-1:1));});
addEventListener("keydown",e=>{if(!S.length)return;if($("#data").classList.contains("open")){if(e.key==="Escape")$("#data").classList.remove("open");return}
  if(["ArrowRight"," ","PageDown"].includes(e.key)){e.preventDefault();show(cur+1)} if(["ArrowLeft","PageUp"].includes(e.key))show(cur-1);
  if(e.key==="Home")show(0); if(e.key==="End")show(S.length-1);});
addEventListener("resize",()=>{if(slides[cur])fit(slides[cur]);});
const tip=$("#tip");
document.addEventListener("pointermove",e=>{if(e.pointerType!=="mouse")return;const t=e.target.closest("[data-tip]");
  if(!t){tip.style.opacity=0;return}tip.textContent=t.dataset.tip;tip.style.opacity=1;
  const w=tip.offsetWidth;tip.style.left=Math.min(e.clientX+14,innerWidth-w-8)+"px";tip.style.top=(e.clientY+16)+"px";});
$("#dataBtn").onclick=e=>{e.stopPropagation();$("#data").classList.add("open")};
$("#dataX").onclick=()=>$("#data").classList.remove("open");
$("#pngBtn").onclick=async e=>{e.stopPropagation();const b=e.currentTarget;b.disabled=true;const t=b.textContent;b.textContent="Saving…";
  try{ download(await slidePNG(cur), `imessage-wrapped-${String(cur+1).padStart(2,"0")}.png`); }
  catch(err){ alert("Sorry, this slide couldn't be saved as an image: "+err.message); }
  finally{ b.disabled=false; b.textContent=t; }};
// "All slides" (a zip of every slide as a PNG) only when the report is opened on its own, e.g. the
// command line's wrapped_2026.html. Inside the website, the page has its own download buttons.
if(window.parent===window){ const zb=$("#zipBtn"); zb.hidden=false;
  zb.onclick=async e=>{e.stopPropagation();if(!S.length)return;const b=e.currentTarget;b.disabled=true;const t=b.textContent;
    try{ download(await slidesZip((i,n)=>{b.textContent=i<n?`Slide ${i+1}/${n}…`:"Zipping…";}), `imessage-wrapped-${D.year}-slides.zip`); }
    catch(err){ alert("Sorry, the slides couldn't be saved as images: "+err.message); }
    finally{ b.disabled=false; b.textContent=t; }}; }

// ------------------------------------------------------------------ PNG export
// Each slide is drawn by the browser itself: the slide's HTML and CSS go inside an SVG
// <foreignObject>, which is loaded as an image from a data: URL and painted onto a canvas.
// No libraries, no network. Then the slide is placed as a card over a blurred copy of itself.
const W=1080, Hh=1920;
function cssText(){ // all of this document's CSS rules, as text
  let out="";
  for(const sh of document.styleSheets){ let rules; try{ rules=sh.cssRules; }catch{ continue; }
    for(const r of rules){ if(r.type!==CSSRule.FONT_FACE_RULE) out+=r.cssText+"\n"; } }
  return fontFaceCSS(fontB64||{})+"\n"+out;
}
async function renderSlideFlat(i){
  await fontsReady; await document.fonts.ready;
  const outer=document.createElement("div");
  outer.style.cssText=`position:fixed;left:-${W*3}px;top:0;width:${W}px;height:${Hh}px;overflow:hidden;pointer-events:none`;
  const host=document.createElement("div"); host.className="export";
  host.style.cssText=`width:${W}px;height:${Hh}px;position:relative;overflow:hidden`;
  host.innerHTML=`<div class="story" style="width:${W}px;height:${Hh}px">${slideHTML(S[i],i)}</div>`;
  outer.appendChild(host); document.body.appendChild(outer);
  try{
    const slide=host.querySelector(".slide"); slide.classList.add("active");
    fit(slide);
    // The CSS (with the fonts as data: URLs) goes only into the serialized copy, never into this
    // page, where the Content-Security-Policy would block data: fonts.
    const style=document.createElement("style"); style.textContent=cssText();
    const ser=new XMLSerializer();
    const xhtml=ser.serializeToString(host).replace(/^<div[^>]*>/, m=>m+ser.serializeToString(style));
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}"><foreignObject x="0" y="0" width="${W}" height="${Hh}">${xhtml}</foreignObject></svg>`;
    const img=new Image(); img.decoding="sync";
    img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
    await img.decode();
    const c=document.createElement("canvas"); c.width=W; c.height=Hh;
    const ctx=c.getContext("2d"); ctx.drawImage(img,0,0,W,Hh);
    return c;
  } finally { outer.remove(); }
}
function blurInto(ctx, src, radius){ // blurred, enlarged copy of src; uses ctx.filter where supported
  const zoom=1.25, dw=W*zoom, dh=Hh*zoom, dx=(W-dw)/2, dy=(Hh-dh)/2;
  ctx.save(); ctx.filter=`blur(${radius}px) brightness(.78) saturate(1.25)`;
  if(ctx.filter&&ctx.filter!=="none"){ ctx.drawImage(src,dx,dy,dw,dh); ctx.restore(); return; }
  ctx.restore(); // fallback (older Safari): blur by shrinking a lot and scaling back up smoothly
  let cur=src, w=W, h=Hh;
  for(const f of [4,4,3]){ const n=document.createElement("canvas"); n.width=Math.max(1,Math.round(w/f)); n.height=Math.max(1,Math.round(h/f));
    const nx=n.getContext("2d"); nx.imageSmoothingQuality="high"; nx.drawImage(cur,0,0,n.width,n.height); cur=n; w=n.width; h=n.height; }
  ctx.imageSmoothingQuality="high"; ctx.drawImage(cur,dx,dy,dw,dh);
  ctx.fillStyle="rgba(0,0,0,.22)"; ctx.fillRect(0,0,W,Hh);
}
async function slideCanvas(i,{card=0.84,blur=60}={}){
  const flat=await renderSlideFlat(i);
  const c=document.createElement("canvas"); c.width=W; c.height=Hh; const ctx=c.getContext("2d");
  blurInto(ctx,flat,blur);
  const cw=Math.round(W*card), ch=Math.round(Hh*card), x=Math.round((W-cw)/2), y=Math.round((Hh-ch)/2);
  ctx.save(); ctx.shadowColor="rgba(0,0,0,.55)"; ctx.shadowBlur=72; ctx.shadowOffsetY=18;
  ctx.fillStyle="#000"; ctx.fillRect(x,y,cw,ch); ctx.restore();
  ctx.imageSmoothingQuality="high"; ctx.drawImage(flat,x,y,cw,ch);
  return c;
}
const toBlob=c=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error("The browser couldn't create the image.")),"image/png"));
async function slidePNG(i,opts){ return toBlob(await slideCanvas(i,opts)); }

// minimal ZIP writer (stored, no compression: PNGs are already compressed)
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
const crc32=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;};
function zip(files){ // files: [{name, data: Uint8Array}]
  const enc=new TextEncoder(), parts=[], central=[]; let off=0;
  for(const f of files){ const name=enc.encode(f.name), crc=crc32(f.data), n=f.data.length;
    const h=new DataView(new ArrayBuffer(30)); h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint16(8,0,true);
    h.setUint32(14,crc,true); h.setUint32(18,n,true); h.setUint32(22,n,true); h.setUint16(26,name.length,true);
    parts.push(new Uint8Array(h.buffer),name,f.data);
    const c=new DataView(new ArrayBuffer(46)); c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true);
    c.setUint32(16,crc,true); c.setUint32(20,n,true); c.setUint32(24,n,true); c.setUint16(28,name.length,true); c.setUint32(42,off,true);
    central.push(new Uint8Array(c.buffer),name); off+=30+name.length+n; }
  const csize=central.reduce((a,b)=>a+b.length,0);
  const e=new DataView(new ArrayBuffer(22)); e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true);
  e.setUint32(12,csize,true); e.setUint32(16,off,true);
  return new Blob([...parts,...central,new Uint8Array(e.buffer)],{type:"application/zip"});
}
async function slidesZip(onProgress){
  const files=[];
  for(let i=0;i<S.length;i++){ onProgress&&onProgress(i,S.length);
    files.push({name:`imessage-wrapped-${String(i+1).padStart(2,"0")}.png`, data:new Uint8Array(await (await slidePNG(i)).arrayBuffer())}); }
  onProgress&&onProgress(S.length,S.length);
  return zip(files);
}
function download(blob,name){
  let w=window; // inside the website's iframe, download from the parent page (Safari ignores iframe downloads)
  try{ if(window.parent!==window&&window.parent.document) w=window.parent; }catch{}
  const u=w.URL.createObjectURL(blob); const a=w.document.createElement("a"); a.href=u; a.download=name;
  w.document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>w.URL.revokeObjectURL(u),60000); }

window.WrappedReport={ start, slidePNG, slidesZip, download, get slideCount(){ return S.length; } };

// ------------------------------------------------------------------ boot
if(window.__WRAPPED_DATA__) start(window.__WRAPPED_DATA__);
addEventListener("message",e=>{ if(e.origin===location.origin&&e.data&&e.data.type==="wrapped-data") start(e.data.stats); });
})();
