/* 3clouds anonymous visit analytics; non-popup analytics; respect prior opt-out and Global Privacy Control. */
(() => {
  'use strict';
  const endpoint='/api/calendar-admin';
  const consentKey='3clouds-analytics-consent-v1', browserKey='3clouds-analytics-browser-v1', sessionKey='3clouds-analytics-session-v1', adminKey='3clouds-analytics-admin-exclude-v1';
  const pages=new Set(['index','rooms','amenities','attractions','food','gallery','rules']);
  const base=location.pathname.split('/').pop().replace(/\.html$/i,'') || 'index';
  if(!pages.has(base))return;
  let current=null, browserId='', sessionId='';
  const id=()=>crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  function get(k){try{return localStorage.getItem(k)||'';}catch{return '';}}
  function set(k,v){try{localStorage.setItem(k,v);return true;}catch{return false;}}
  function remove(k){try{localStorage.removeItem(k);}catch{}}
  function blocked(){return get(adminKey)==='1'||navigator.globalPrivacyControl===true||get(consentKey)==='no';}
  function page(){if(base==='index'){const h=location.hash.toLowerCase();if(h==='#price')return 'price';if(h==='#calendar')return 'calendar';}return base;}
  function ids(){
    try{
      let b=JSON.parse(get(browserKey)||'null');
      if(!b||Date.now()-b.at>=30*86400000){b={id:id(),at:Date.now()};if(!set(browserKey,JSON.stringify(b)))return false;}
      browserId=b.id;
      let s=JSON.parse(sessionStorage.getItem(sessionKey)||'null');
      if(!s||s.browser!==browserId||Date.now()-s.at>30*60000)s={id:id(),browser:browserId,at:Date.now()};
      s.at=Date.now();sessionStorage.setItem(sessionKey,JSON.stringify(s));sessionId=s.id;return true;
    }catch{return false;}
  }
  function transmit(event,phase,seconds){
    if(blocked())return;
    const body=JSON.stringify({action:'visitor_track',phase,eventId:event.id,browserId:event.browser,sessionId:event.session,page:event.page,seconds});
    // keepalive allows a small final update during navigation; no retries or heartbeat.
    fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
  }
  function stopClock(){if(current&&current.since!==null){current.ms+=performance.now()-current.since;current.since=null;}}
  function resumeClock(){if(current&&current.since===null&&document.visibilityState==='visible')current.since=performance.now();}
  function update(){if(!current)return;stopClock();const seconds=Math.min(86400,Math.floor(current.ms/1000));if(seconds!==current.sent){current.sent=seconds;transmit(current,'finish',seconds);}}
  function begin(){
    if(blocked()||!ids())return;
    current={id:id(),browser:browserId,session:sessionId,page:page(),ms:0,since:null,sent:0};resumeClock();transmit(current,'start',0);
  }
  function change(){if(current&&current.page===page())return;update();current=null;begin();}
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')update();else resumeClock();});
  addEventListener('pagehide',()=>{update();current=null;});
  addEventListener('pageshow',e=>{if(e.persisted&&!current)begin();});
  addEventListener('hashchange',change);
  addEventListener('storage',e=>{if(e.key===consentKey||e.key===adminKey){if(blocked()){current=null;}else if(!current)begin();}});
  const style=document.createElement('style');
  style.textContent=`.vc-privacy{margin:10px auto 0;max-width:640px;text-align:center;font:12px/1.65 Arial,"Microsoft JhengHei",sans-serif;color:inherit}.vc-privacy summary{cursor:pointer;text-decoration:underline;text-underline-offset:3px;display:inline-block}.vc-privacy-content{margin:10px auto;padding:12px 14px;border:1px solid #b9aa96;border-radius:8px;text-align:left}.vc-privacy-content p{margin:0 0 8px}.vc-privacy-content button{font:inherit;cursor:pointer;border:1px solid #b9aa96;border-radius:6px;padding:5px 10px;background:#fff;color:#50483f}.vc-privacy summary:focus-visible,.vc-privacy-content button:focus-visible{outline:2px solid #806744;outline-offset:2px}`;
  document.head.append(style);
  function mount(){
    const details=document.createElement('details');details.className='vc-privacy';
    const summary=document.createElement('summary');summary.textContent='隱私權與瀏覽統計';
    const content=document.createElement('div');content.className='vc-privacy-content';
    const p=document.createElement('p');p.textContent='為改善網站內容，本網站記錄公開 IP、匿名瀏覽識別碼、瀏覽頁面、時間及估計停留時間，由網站管理者透過 Vercel、Supabase 處理，原則上保存 30 天。瀏覽器本機儲存用於辨識瀏覽紀錄及保存您的選擇。您可在此停止統計，不影響網站使用。';
    const contact=document.createElement('p');contact.textContent='如需查詢、更正、停止蒐集或刪除相關資料，請透過網站的聯絡方式聯繫管理者。';
    const status=document.createElement('p');status.setAttribute('role','status');
    const toggle=document.createElement('button');toggle.type='button';
    function render(){const excluded=get(adminKey)==='1'||navigator.globalPrivacyControl===true;const off=get(consentKey)==='no';status.textContent=excluded?'此瀏覽器已排除統計。':off?'瀏覽統計已停用。':'瀏覽統計已啟用。';toggle.textContent=off?'重新啟用統計':'停止瀏覽統計';toggle.disabled=excluded;}
    toggle.addEventListener('click',()=>{
      if(get(consentKey)==='no'){if(set(consentKey,'yes')&&!current)begin();}
      else if(set(consentKey,'no')){current=null;remove(browserKey);try{sessionStorage.removeItem(sessionKey);}catch{}}
      render();
    });
    addEventListener('storage',e=>{if(e.key===consentKey||e.key===adminKey)render();});
    content.append(p,contact,status,toggle);details.append(summary,content);(document.querySelector('footer')||document.body).append(details);
    render();if(!blocked()&&!current)begin();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
