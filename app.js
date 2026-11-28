/* 입원예정환자 주간보고 - 화면 동작 + 구글시트 동기화 */
const REPORT_WEEKS = 2;                 // 보고서에 넣는 지난 주 수
const LS = { cache: "admitForecast.v1", key: "admitForecast.key", url: "admitForecast.apiUrl",
             pend: "admitForecast.pending", ver: "admitForecast.version" };
const DOW = ["일","월","화","수","목","금","토"];

const ls = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};
function apiUrl(){ return (ls.get(LS.url) || (window.APP_CONFIG||{}).API_URL || "").trim(); }
const cloud = () => !!apiUrl();

let state;

/* ===== 날짜 / 주차 ===== */
function parse(d){ const [y,m,dd]=d.split("-").map(Number); return new Date(y,m-1,dd); }
function fmt(dt){ return dt.getFullYear()+"-"+String(dt.getMonth()+1).padStart(2,"0")+"-"+String(dt.getDate()).padStart(2,"0"); }
function addDays(d,n){ const t=parse(d); t.setDate(t.getDate()+n); return fmt(t); }
function thisMonday(){ const d=new Date(); d.setDate(d.getDate()-((d.getDay()+6)%7)); return fmt(d); }
// 주차: 그 주의 목요일이 속한 달 기준 (엑셀 기존 표기와 동일)
function weekInfo(monday){
  const thu = parse(addDays(monday,3));
  const m = thu.getMonth(); let n = 0;
  const d = new Date(thu); while(d.getMonth()===m){ n++; d.setDate(d.getDate()-7); }
  return { month: m+1, week: n, label: `${m+1}월 ${n}주차` };
}
function dayLabel(monday,i){ const t=parse(addDays(monday,i)); return `${t.getMonth()+1}/${t.getDate()}(${DOW[t.getDay()]})`; }
function rangeLabel(monday){
  const a=parse(monday), b=parse(addDays(monday,6));
  return `${a.getMonth()+1}. ${a.getDate()}. ~ ${b.getMonth()+1}. ${b.getDate()}.`;
}
const blankRows = () => Array.from({length:7},()=>["","",""]);
const emptyState = () => ({ current:{monday:thisMonday(), census:"", extraNote:"", extraNote2:"", rows:blankRows()}, history:[] });
function valid(s){ return s && s.current && Array.isArray(s.current.rows) && Array.isArray(s.history); }

/* ===== 계산 ===== */
const n = v => (v===""||v==null||isNaN(v)) ? 0 : Number(v);
function calc(r){ const a=n(r[0]),b=n(r[1]),c=n(r[2]); const gen=a-b, day=b+c; return {gen,day,tot:gen+day}; }
const num = v => (v===""||v==null) ? "" : Number(v).toLocaleString("ko-KR");
function escapeHtml(s){ return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }

/* ===================== 저장 / 동기화 ===================== */
const sync = { version:null, dirty:false, inflight:false, timer:null, retry:null };
const syncEl = document.getElementById("sync");
function setStatus(kind, text){ syncEl.className="sync "+kind; syncEl.textContent=text; }
const hhmm = () => { const d=new Date(); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };

function save(){
  ls.set(LS.cache, JSON.stringify(state));          // 이 PC 임시 보관(오프라인 대비)
  if(!cloud()){ setStatus("ok","이 PC에만 저장됨"); return; }
  ls.set(LS.pend, "1");                              // 새로고침해도 다음에 이어서 저장
  sync.dirty = true; setStatus("busy","저장 대기…");
  clearTimeout(sync.timer); sync.timer = setTimeout(push, 1000);
}

async function api(method, body){
  const key = ls.get(LS.key) || "";
  let res;
  if(method==="GET"){
    res = await fetch(apiUrl()+(apiUrl().includes("?")?"&":"?")+"key="+encodeURIComponent(key)+"&t="+Date.now(), {cache:"no-store"});
  }else{
    // text/plain 으로 보내야 Apps Script 에서 사전요청(CORS) 없이 받음
    res = await fetch(apiUrl(), {method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body:JSON.stringify(Object.assign({key}, body))});
  }
  if(!res.ok) throw new Error("http "+res.status);
  return res.json();
}

async function push(force){
  if(!cloud()) return;
  if(sync.inflight){ sync.dirty = true; return; }
  sync.inflight = true; sync.dirty = false; clearTimeout(sync.retry);
  setStatus("busy","저장 중…");
  let forceNext = false;
  try{
    const r = await api("POST", {state, baseVersion:sync.version, force:!!force});
    if(r.ok){
      sync.version = r.version; ls.set(LS.ver, r.version);
      if(!sync.dirty) ls.del(LS.pend);
      setStatus("ok","구글시트에 저장됨 "+hhmm());
    }
    else if(r.error==="conflict"){
      const useServer = confirm("다른 팀원이 먼저 수정한 내용이 있습니다.\n\n[확인] 팀원이 저장한 최신 데이터를 불러오기 (내 화면의 최근 변경은 버림)\n[취소] 내 화면 내용으로 덮어쓰기");
      if(useServer){ sync.dirty = false; applyServer(r); toast("최신 데이터를 불러왔습니다"); }
      else { sync.version = r.version; forceNext = true; }
    }
    else if(r.error==="key"){ setStatus("err","비밀번호 확인 필요"); sync.dirty = true; openSetup("팀 비밀번호가 맞지 않습니다."); }
    else { throw new Error(r.error||"save"); }
  }catch(e){
    sync.dirty = true; setStatus("err","저장 실패 · 재시도 중");
    sync.retry = setTimeout(()=>push(), 10000);
  }finally{
    sync.inflight = false;
  }
  if(forceNext) return push(true);
  if(sync.dirty && syncEl.classList.contains("ok")) push();
}

function applyServer(r){
  sync.version = r.version || null;
  state = valid(r.state) ? r.state : emptyState();

  ls.set(LS.cache, JSON.stringify(state));
  if(sync.version) ls.set(LS.ver, sync.version); else ls.del(LS.ver);
  ls.del(LS.pend);
  renderInput(); renderReport();
  setStatus("ok", r.state ? "최신 상태 "+hhmm() : "구글시트가 비어 있음");
}

async function pull(silent){
  if(!cloud()) return;
  if(sync.dirty || sync.inflight){ if(!silent) toast("저장 중인 내용이 있어 잠시 후 다시 눌러 주세요"); return; }
  if(!ls.get(LS.key)){ openSetup(); return; }
  if(!silent) setStatus("busy","불러오는 중…");
  try{
    const r = await api("GET");
    if(r.ok){
      // 불러오는 사이에 사용자가 이미 입력을 시작했으면 화면을 덮어쓰지 않음
      if(sync.dirty || sync.inflight){
        if(!sync.version && r.version === ls.get(LS.ver)) sync.version = r.version;   // 같은 데이터에서 시작한 입력이면 그대로 저장
        return;
      }
      if(silent && r.version === sync.version) return;   // 변경 없음
      applyServer(r);
      if(!r.state) toast("구글시트가 비어 있습니다. '백업 불러오기'로 초기 데이터 파일을 올려 주세요");
      else if(!silent) toast("최신 데이터를 불러왔습니다");
    }else if(r.error==="key"){ setStatus("err","비밀번호 확인 필요"); openSetup("팀 비밀번호가 맞지 않습니다."); }
    else throw new Error(r.error);
  }catch(e){
    setStatus("err","연결 실패");
    if(!silent) toast("구글시트에 연결하지 못했습니다. 인터넷 연결이나 연결 설정을 확인하세요");
  }
}

/* 연결 설정 창 */
const dlg = document.getElementById("dlgSetup");
function openSetup(msg){
  document.getElementById("setKey").value = ls.get(LS.key) || "";
  document.getElementById("setUrl").value = ls.get(LS.url) || "";
  if(msg) toast(msg);
  if(!dlg.open) dlg.showModal();
}
document.getElementById("btnSetup").addEventListener("click",()=>openSetup());
document.getElementById("setCancel").addEventListener("click",()=>dlg.close());
document.getElementById("setOk").addEventListener("click",()=>{
  const k=document.getElementById("setKey").value.trim(), u=document.getElementById("setUrl").value.trim();
  if(k) ls.set(LS.key,k); else ls.del(LS.key);
  if(u) ls.set(LS.url,u); else ls.del(LS.url);
  dlg.close();
  if(!cloud()){ setStatus("ok","이 PC에만 저장됨"); toast("연결 주소가 없어 이 PC에만 저장합니다"); return; }
  sync.dirty=false; pull();
});
document.getElementById("btnPull").addEventListener("click",()=>pull());
// 다른 창에 갔다가 돌아오면 팀원 변경사항 확인
window.addEventListener("focus",()=>{ if(cloud() && ls.get(LS.key)) pull(true); });
window.addEventListener("beforeunload",e=>{ if(sync.dirty||sync.inflight){ e.preventDefault(); e.returnValue=""; } });

/* ===================== 입력 표 ===================== */
const inBody = document.getElementById("inBody");
function renderInput(){
  const cur = state.current;
  document.getElementById("monday").value = cur.monday;
  document.getElementById("census").value = cur.census ?? "";
  document.getElementById("extraNote").value = cur.extraNote || "";
  document.getElementById("extraNote2").value = cur.extraNote2 || "";
  document.getElementById("weekLabel").textContent = weekInfo(cur.monday).label;
  inBody.innerHTML = "";
  for(let i=0;i<7;i++){
    const tr=document.createElement("tr");
    tr.innerHTML = `<td style="white-space:nowrap">${dayLabel(cur.monday,i)}</td>`+
      [0,1,2].map(j=>`<td><input type="number" inputmode="numeric" data-i="${i}" data-j="${j}" value="${cur.rows[i][j] ?? ""}"></td>`).join("")+
      `<td class="calc" id="g${i}"></td><td class="calc" id="d${i}"></td><td class="calc tot" id="t${i}"></td>`;
    inBody.appendChild(tr);
  }
  updateCalc();
}
function updateCalc(){
  state.current.rows.forEach((r,i)=>{ const c=calc(r);
    document.getElementById("g"+i).textContent=num(c.gen);
    document.getElementById("d"+i).textContent=num(c.day);
    document.getElementById("t"+i).textContent=num(c.tot); });
}
inBody.addEventListener("input", e=>{
  const t=e.target; if(!t.dataset.i) return;
  state.current.rows[+t.dataset.i][+t.dataset.j] = t.value===""? "" : Number(t.value);
  updateCalc(); save(); renderReport();
});
inBody.addEventListener("paste", e=>{
  const t=e.target; if(!t.dataset.i) return;
  const text=(e.clipboardData||window.clipboardData).getData("text");
  if(!/[\t\n]/.test(text.trim())) return;
  e.preventDefault();
  const lines=text.replace(/\r/g,"").split("\n").filter(l=>l.trim()!=="");
  const i0=+t.dataset.i, j0=+t.dataset.j;
  lines.forEach((line,di)=>{ line.split("\t").forEach((v,dj)=>{
    const i=i0+di, j=j0+dj; if(i<7&&j<3){ const x=v.replace(/,/g,"").trim(); state.current.rows[i][j]= x===""? "" : Number(x); }
  });});
  save(); renderInput(); renderReport(); toast("붙여넣기 완료");
});
inBody.addEventListener("keydown", e=>{
  if(e.key!=="Enter") return; const t=e.target; if(!t.dataset.i) return; e.preventDefault();
  const nx=inBody.querySelector(`input[data-i="${+t.dataset.i+1}"][data-j="${t.dataset.j}"]`)
        || inBody.querySelector(`input[data-i="0"][data-j="${+t.dataset.j+1}"]`);
  if(nx){ nx.focus(); nx.select(); }
});
document.getElementById("monday").addEventListener("change", e=>{
  if(!e.target.value) return;
  let d=parse(e.target.value); const off=(d.getDay()+6)%7; d.setDate(d.getDate()-off);
  state.current.monday=fmt(d); save(); renderInput(); renderReport();
});
document.getElementById("census").addEventListener("input", e=>{ state.current.census = e.target.value===""? "" : Number(e.target.value); save(); renderReport(); });
document.getElementById("extraNote").addEventListener("input", e=>{ state.current.extraNote=e.target.value; save(); renderReport(); });
document.getElementById("extraNote2").addEventListener("input", e=>{ state.current.extraNote2=e.target.value; save(); renderReport(); });

/* ===================== 보고서 (엑셀 G6:L18 모양) ===================== */
function renderReport(){
  const cur=state.current;
  const weeks=state.history.slice(0,REPORT_WEEKS);
  while(weeks.length<REPORT_WEEKS) weeks.push(null);
  const calcs=cur.rows.map(calc);
  const span=4+weeks.length;
  const wCols=weeks.map(()=>`<col style="width:72px">`).join("");

  const h1=weeks.map(w=>`<th class="R">${w?weekInfo(w.monday).month+"월":""}</th>`).join("");
  const h2=weeks.map(w=>`<th class="R">${w?weekInfo(w.monday).week+"주차":""}</th>`).join("");

  let body="";
  for(let i=0;i<7;i++){
    body+=`<tr><td class="d L">${dayLabel(cur.monday,i)}</td><td>${num(calcs[i].gen)}</td><td>${num(calcs[i].day)}</td><td class="R">${num(calcs[i].tot)}</td>`+
      weeks.map(w=>`<td class="R">${w?num(w.totals[i]):""}</td>`).join("")+`</tr>`;
  }
  const notes=[];
  if(state.history[0]) notes.push(`* ${weekInfo(state.history[0].monday).label} : ${rangeLabel(state.history[0].monday)}`);
  if(cur.extraNote) notes.push(`* ${escapeHtml(cur.extraNote)}`);
  if(cur.extraNote2) notes.push(`* ${escapeHtml(cur.extraNote2)}`);

  document.getElementById("report").innerHTML=`
  <table class="xl">
    <colgroup><col style="width:87px"><col style="width:73px"><col style="width:72px"><col style="width:89px">${wCols}</colgroup>
    <tbody class="hd">
      <tr class="peach"><td>현재재원환자</td><td style="text-align:right">${cur.census===""||cur.census==null?"":num(cur.census)+"명"}</td><td colspan="${span-2}" style="text-align:left;padding-left:10px">* 월요일 07:30 기준</td></tr>
      <tr class="box1"><td colspan="${span}">입원예정환자</td></tr>
      <tr class="box2"><td colspan="${span}">(단위:명)</td></tr>
    </tbody>
    <tbody>
      <tr><th rowspan="2" class="L">입원예정일</th><th colspan="2">구분</th><th rowspan="2" class="R">합계</th>${h1}</tr>
      <tr><th>일반병동</th><th>Day care</th>${h2}</tr>
    </tbody>
    <tbody class="bd">${body}</tbody>
    <tbody>${notes.map(t=>`<tr class="note"><td colspan="${span}">${t}</td></tr>`).join("")}</tbody>
  </table>`;
  renderHistory();
}

/* ===================== 과거 데이터 ===================== */
const histEl=document.getElementById("hist");
function renderHistory(){
  const edit=document.getElementById("optEdit").checked;
  histEl.className="hist"+(edit?" edit":"");
  let h=`<thead><tr><th>주차</th><th>기간</th>${["월","화","수","목","금","토","일"].map(d=>`<th>${d}</th>`).join("")}<th>합계</th></tr></thead><tbody>`;
  state.history.forEach((w,k)=>{
    const sum=w.totals.reduce((s,x)=>s+n(x),0);
    h+=`<tr class="${k<REPORT_WEEKS?'rep':''}"><td class="w">${weekInfo(w.monday).label}${k<REPORT_WEEKS?'<span class="badge">보고</span>':''}</td><td class="w">${rangeLabel(w.monday)}</td>`+
      w.totals.map((v,i)=>`<td><input type="number" data-k="${k}" data-i="${i}" value="${v??""}" ${edit?"":"readonly tabindex=-1"}></td>`).join("")+
      `<td><b>${num(sum)}</b></td></tr>`;
  });
  histEl.innerHTML=h+"</tbody>";
}
histEl.addEventListener("change",e=>{
  const t=e.target; if(t.dataset.k==null || t.readOnly) return;
  state.history[+t.dataset.k].totals[+t.dataset.i]= t.value===""? "" : Number(t.value);
  save(); renderReport(); toast("수정했습니다");
});
document.getElementById("optEdit").addEventListener("change",renderHistory);

/* ===================== 이미지 ===================== */
async function toCanvas(){
  if(!window.html2canvas) throw new Error("nolib");
  await document.fonts.ready;
  return html2canvas(document.getElementById("report"),{scale:2,backgroundColor:"#ffffff"});
}
document.getElementById("btnCopy").addEventListener("click", async()=>{
  try{
    const cv=await toCanvas();
    const blob=await new Promise(r=>cv.toBlob(r,"image/png"));
    await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);
    toast("이미지 복사 완료 — 카톡/메일에서 Ctrl+V");
  }catch(e){
    toast(e.message==="nolib" ? "이미지 기능을 불러오지 못했습니다. Win+Shift+S로 캡처하세요" : "복사가 안 되면 'PNG 저장'을 쓰거나 Win+Shift+S로 캡처하세요");
  }
});
document.getElementById("btnPng").addEventListener("click", async()=>{
  try{ const cv=await toCanvas(); const a=document.createElement("a");
    a.href=cv.toDataURL("image/png"); a.download=`입원예정환자_${state.current.monday}.png`; a.click();
  }catch(e){ toast("이미지 저장 실패 — Win+Shift+S로 캡처하세요"); }
});

/* ===================== 주간 마감 ===================== */
document.getElementById("btnRoll").addEventListener("click",()=>{
  const cur=state.current, wi=weekInfo(cur.monday);
  const empty=cur.rows.every(r=>r.every(x=>x===""||x==null));
  if(empty){ toast("이번 주 입력값이 비어 있습니다"); return; }
  if(state.history[0] && state.history[0].monday===cur.monday){ toast("이미 마감된 주입니다"); return; }
  if(!confirm(`${wi.label}(${rangeLabel(cur.monday)})를 마감하고 다음 주로 넘길까요?`)) return;
  // 합계뿐 아니라 예정/데이/입원·재원환자·비고까지 같이 보관 → 언제 어디서 취소해도 그대로 복구
  state.history.unshift({monday:cur.monday, totals:cur.rows.map(r=>calc(r).tot),
    rows:JSON.parse(JSON.stringify(cur.rows)), census:cur.census, extraNote:cur.extraNote||"", extraNote2:cur.extraNote2||""});
  state.current={monday:addDays(cur.monday,7), census:cur.census, extraNote:"", extraNote2:"", rows:blankRows()};
  save(); renderInput(); renderReport(); toast(`${wi.label} 마감 완료 → ${weekInfo(state.current.monday).label} 시작`);
});
document.getElementById("btnUndo").addEventListener("click",()=>{
  const last=state.history[0], cur=state.current;
  if(!last){ toast("취소할 마감이 없습니다"); return; }
  if(addDays(last.monday,7)!==cur.monday){ toast("바로 직전 주만 마감 취소할 수 있습니다"); return; }
  const started=cur.rows.some(r=>r.some(x=>x!==""&&x!=null)) || cur.extraNote || cur.extraNote2;
  if(started){ toast(`${weekInfo(cur.monday).label}에 이미 입력한 값이 있어 취소할 수 없습니다. 이번 주 칸을 먼저 비워 주세요`); return; }
  // 보관된 세부값이 있고 합계와 맞으면 그대로, 없으면(예전 데이터·과거 표에서 수정한 경우) 합계만 복구
  const full = Array.isArray(last.rows) && last.rows.length===7 && last.rows.every((r,i)=>calc(r).tot===n(last.totals[i]));
  if(!confirm(`${weekInfo(last.monday).label} 마감을 취소하고 그 주 입력 화면으로 돌아갈까요?`+(full?"":"\n(이 주는 세부값이 보관되어 있지 않아 합계만 복구됩니다)"))) return;
  state.history.shift();
  state.current={monday:last.monday, census:(last.census!==undefined?last.census:cur.census),
    extraNote:last.extraNote||"", extraNote2:last.extraNote2||"",
    rows: full ? JSON.parse(JSON.stringify(last.rows)) : last.totals.map(t=>[t,0,0])};
  save(); renderInput(); renderReport(); toast(full ? "마감을 취소했습니다 (입력값 그대로 복구)" : "마감 취소 (합계만 복구)");
});

/* ===================== 백업 ===================== */
function download(name, text, type){ const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([text],{type})); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); }
document.getElementById("btnExport").addEventListener("click",()=>download(`입원예정환자_백업_${fmt(new Date())}.json`, JSON.stringify(state,null,1), "application/json"));
document.getElementById("btnImport").addEventListener("click",()=>document.getElementById("fileIn").click());
document.getElementById("fileIn").addEventListener("change",async e=>{
  const f=e.target.files[0]; if(!f) return;
  try{ const s=JSON.parse(await f.text()); if(!valid(s)) throw 0;
    if(!confirm(cloud() ? "백업 파일 내용으로 팀 구글시트 데이터를 바꿀까요?\n(바꾸기 전 내용은 구글시트 '_변경이력'에 남습니다)" : "백업 파일로 현재 데이터를 덮어쓸까요?")) return;
    state=s; save(); renderInput(); renderReport(); toast("불러오기 완료");
  }catch(_){ toast("올바른 백업 파일이 아닙니다"); }
  e.target.value="";
});
document.getElementById("btnCsv").addEventListener("click",()=>{
  const rows=[["주차","월요일","월","화","수","목","금","토","일","합계"]];
  const cur=state.current;
  rows.push([weekInfo(cur.monday).label+"(입력중)",cur.monday,...cur.rows.map(r=>calc(r).tot),cur.rows.reduce((s,r)=>s+calc(r).tot,0)]);
  state.history.forEach(w=>rows.push([weekInfo(w.monday).label,w.monday,...w.totals,w.totals.reduce((s,x)=>s+n(x),0)]));
  download(`입원예정환자_주별_${fmt(new Date())}.csv`,"﻿"+rows.map(r=>r.join(",")).join("\r\n"),"text/csv");
});

let tt; function toast(m){ const t=document.getElementById("toast"); t.textContent=m; t.classList.add("show"); clearTimeout(tt); tt=setTimeout(()=>t.classList.remove("show"),3000); }

/* ===================== 시작 ===================== */
(function start(){
  let cached=null; try{ cached=JSON.parse(ls.get(LS.cache)); }catch(e){}
  state = valid(cached) ? cached : emptyState();
  renderInput(); renderReport();
  if(!cloud()){ setStatus("ok","이 PC에만 저장됨"); return; }
  if(!ls.get(LS.key)){ setStatus("err","연결 설정 필요"); openSetup(); return; }
  if(ls.get(LS.pend) && valid(cached)){
    // 지난번에 저장이 끝나기 전에 창을 닫았거나 새로고침한 경우 → 이어서 저장
    sync.version = ls.get(LS.ver) || null; sync.dirty = true;
    toast("저장이 덜 된 내용을 구글시트에 이어서 저장합니다");
    push();
  }else{
    sync.version = ls.get(LS.ver) || null;   // 불러오는 동안 입력해도 충돌 없이 저장되도록
    pull();
  }
})();

/* ===================== 저장 버튼 ===================== */
document.getElementById("btnSave").addEventListener("click", async()=>{
  if(!cloud()){ ls.set(LS.cache, JSON.stringify(state)); setStatus("ok","이 PC에만 저장됨"); toast("이 PC에 저장했습니다"); return; }
  clearTimeout(sync.timer);
  if(!sync.dirty && !sync.inflight && syncEl.classList.contains("ok")){ toast("이미 구글시트에 저장되어 있습니다 ✓"); return; }
  sync.dirty = true;
  await push();
  for(let i=0;i<40 && (sync.inflight||sync.dirty) && !syncEl.classList.contains("err");i++) await new Promise(r=>setTimeout(r,250));
  toast(syncEl.classList.contains("ok") ? "저장 완료 ✓ 새로고침하거나 창을 닫아도 됩니다" : "저장하지 못했습니다. 오른쪽 위 상태를 확인하세요");
});
