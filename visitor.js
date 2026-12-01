/* 3clouds anonymous visit analytics; no tracking until explicit consent. */
(() => {
  'use strict';
  const endpoint='/api/calendar-admin';
  const consentKey='3clouds-analytics-consent-v1', browserKey='3clouds-analytics-browser-v1', sessionKey='3clouds-analytics-session-v1', adminKey='3clouds-analytics-admin-exclude-v1';
  const pages=new Set(['index','rooms','amenities','attractions','food','gallery','rules']);
  const base=location.pathname.split('/').pop().replace(/\.html$/i,'') || 'index';
  if(!pages.has(base))return;
  let current=null, consent='', browserId='', sessionId='';
  const id=()=>crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  function get(k){try{return localStorage.getItem(k)||'';}catch{return '';}}
  function set(k,v){try{localStorage.setItem(k,v);return true;}catch{return false;}}
  function remove(k){try{localStorage.removeItem(k);}catch{}}
  function blocked(){return get(adminKey)==='1'||navigator.globalPrivacyControl===true;}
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
    if(blocked()||get(consentKey)!=='yes')return;
    const body=JSON.stringify({action:'visitor_track',phase,eventId:event.id,browserId:event.browser,sessionId:event.session,page:event.page,seconds});
    // keepalive allows a small final update during navigation; no retries or heartbeat.
    fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
  }
  function stopClock(){if(current&&current.since!==null){current.ms+=performance.now()-current.since;current.since=null;}}
  function resumeClock(){if(current&&current.since===null&&document.visibilityState==='visible')current.since=performance.now();}
  function update(){if(!current)return;stopClock();const seconds=Math.min(86400,Math.floor(current.ms/1000));if(seconds!==current.sent){current.sent=seconds;transmit(current,'finish',seconds);}}
  function begin(){
    if(blocked()||get(consentKey)!=='yes'||!ids())return;
    current={id:id(),browser:browserId,session:sessionId,page:page(),ms:0,since:null,sent:0};resumeClock();transmit(current,'start',0);
  }
  function change(){if(current&&current.page===page())return;update();current=null;begin();}
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')update();else resumeClock();});
  addEventListener('pagehide',()=>{update();current=null;});
  addEventListener('pageshow',e=>{if(e.persisted&&!current)begin();});
  addEventListener('hashchange',change);
  addEventListener('storage',e=>{if(e.key===consentKey||e.key===adminKey){if(blocked()||get(consentKey)!=='yes'){current=null;}else if(!current)begin();}});
  const style=document.createElement('style');style.textContent=`.vc-notice{position:fixed;bottom:12px;left:12px;right:12px;margin:auto;max-width:640px;z-index:2147483000;padding:15px 18px;background:#fff;color:#38342d;border:1px solid #ded5c7;border-radius:12px;box-shadow:0 4px 24px #0002;font:14px/1.65 Arial,"Microsoft JhengHei",sans-serif;text-align:left}.vc-notice[hidden]{display:none!important}.vc-notice p{margin:0 0 9px}.vc-notice button,.vc-settings{font:inherit;cursor:pointer;border:1px solid #b9aa96;border-radius:7px;padding:6px 13px;background:#fff;color:#50483f}.vc-notice button+button{margin-left:8px}.vc-notice .vc-yes{background:#806744;color:#fff;border-color:#806744}.vc-settings{padding:2px 7px;margin:6px;background:transparent;color:inherit;font-size:12px}.vc-settings:focus-visible,.vc-notice button:focus-visible{outline:2px solid #806744;outline-offset:2px}`;document.head.append(style);
  function mount(){
    const notice=document.createElement('aside');notice.className='vc-notice';notice.setAttribute('aria-label','網站瀏覽統計設定');notice.hidden=true;
    const p=document.createElement('p');p.textContent='為改善網站內容，本網站經您同意後記錄公開 IP、匿名瀏覽識別碼、瀏覽頁面、時間及估計停留時間，由網站管理者透過 Vercel、Supabase 處理，原則上保存 30 天。可隨時在頁尾變更選擇，不影響網站使用。';
    const contact=document.createElement('p');contact.textContent='如需查詢、更正或刪除相關資料，請透過網站的聯絡方式聯繫管理者。';
    const yes=document.createElement('button');yes.type='button';yes.className='vc-yes';yes.textContent='同意統計';
    const no=document.createElement('button');no.type='button';no.textContent='不同意';
    notice.append(p,contact,yes,no);document.body.append(notice);
    const settings=document.createElement('button');settings.type='button';settings.className='vc-settings';settings.textContent='瀏覽隱私設定';(document.querySelector('footer')||document.body).append(settings);
    settings.addEventListener('click',()=>{notice.hidden=!notice.hidden;});
    yes.addEventListener('click',()=>{notice.hidden=true;if(!blocked()&&set(consentKey,'yes')&&!current)begin();});
    no.addEventListener('click',()=>{set(consentKey,'no');remove(browserKey);try{sessionStorage.removeItem(sessionKey);}catch{}current=null;notice.hidden=true;});
    consent=get(consentKey);if(!consent&&!blocked())notice.hidden=false;
    if(consent==='yes')begin();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
