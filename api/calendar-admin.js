'use strict';
/**
 * 湖內三層雲可訂房日曆：Vercel Serverless 管理 API
 * Token 只從 Vercel 環境變數讀取，絕不交給瀏覽器。
 * 日期 stay 允許：open / closed / no_checkin / booked；退房為獨立欄位。
 */
const crypto = require('node:crypto');
const OWNER = 'shouben16-maker';
const REPO = '3clouds';
const BRANCH = 'main';
const COOKIE = '__Host-3clouds_calendar';
const SESSION_SECONDS = 8 * 60 * 60;
const FILE_URL = `https://api.github.com/repos/${OWNER}/${REPO}/contents/calendar-data.json`;

function respond(res, code, data, extra = {}) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  Object.entries(extra).forEach(([name, value]) => res.setHeader(name, value));
  return res.status(code).json(data);
}
function configured() {
  return Boolean(process.env.GITHUB_CALENDAR_TOKEN &&
    process.env.CALENDAR_ADMIN_PASSWORD && process.env.CALENDAR_ADMIN_PASSWORD.length >= 12 &&
    process.env.CALENDAR_SESSION_SECRET && process.env.CALENDAR_SESSION_SECRET.length >= 32);
}
function hash(v) { return crypto.createHash('sha256').update(v).digest(); }
function same(a, b) { return crypto.timingSafeEqual(hash(a), hash(b)); }
function makeMac(text) {
  return crypto.createHmac('sha256', process.env.CALENDAR_SESSION_SECRET)
    .update('3clouds-calendar-v1:').update(text).digest('hex');
}
function newSession() {
  const timestamp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const content = `${timestamp}.${crypto.randomBytes(16).toString('hex')}`;
  return `${content}.${makeMac(content)}`;
}
function authorized(req) {
  if (!configured()) return false;
  const cookie = (req.headers.cookie || '').split(';').map(v => v.trim())
    .find(v => v.startsWith(COOKIE + '='));
  if (!cookie) return false;
  const value = cookie.slice(COOKIE.length + 1);
  const match = /^(\d{10})\.([a-f\d]{32})\.([a-f\d]{64})$/.exec(value);
  if (!match || Number(match[1]) < Math.floor(Date.now() / 1000)) return false;
  const raw = match[1] + '.' + match[2];
  return same(match[3], makeMac(raw));
}
function verifyOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  try {
    const src = new URL(origin);
    return src.host === req.headers.host &&
      (src.protocol === 'https:' || (src.protocol === 'http:' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(src.host)));
  } catch { return false; }
}
function parseBody(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body);
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
}
function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
async function github(method, payload) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 12000);
  try {
    const url = FILE_URL + (method === 'GET' ? `?ref=${BRANCH}` : '');
    const r = await fetch(url, {
      method, signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${process.env.GITHUB_CALENDAR_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(method === 'PUT' ? {'Content-Type':'application/json'} : {})
      },
      ...(payload ? {body: JSON.stringify(payload)} : {})
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(r.status === 401 || r.status === 403 ? 'GitHub Token 權限不足或已失效。' :
        r.status === 409 || r.status === 422 ? 'GitHub 房況已被更新或提交衝突，請重新載入最新資料。' :
        r.status === 404 ? '找不到指定的 GitHub 檔案或儲存庫。' : 'GitHub 暫時無法完成操作。');
      err.status = r.status;
      throw err;
    }
    return json;
  } finally { clearTimeout(timeout); }
}
function validateCalendar(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.dates !== 'object' ||
      !data.dates || Array.isArray(data.dates) || !data.settings || typeof data.settings !== 'object') return false;
  if (![1,2,3,4,5].includes(data.settings.monthsAhead) || ![0,1].includes(data.settings.startMonthOffset)) return false;
  if (Object.keys(data.dates).length > 730) return false;
  for (const [date, entry] of Object.entries(data.dates)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const d = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== date) return false;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    if (Object.keys(entry).some(k => !['stay','checkout'].includes(k))) return false;
    if (entry.stay !== undefined && !['open','closed','no_checkin','booked'].includes(entry.stay)) return false;
    if (entry.checkout !== undefined && !['open','closed'].includes(entry.checkout)) return false;
  }
  return true;
}
const defaultData = {version:1,settings:{monthsAhead:4,startMonthOffset:1},dates:{}};

// Visit analytics: server-only Supabase credentials. Existing calendar storage is untouched.
const VISITOR_PAGES = new Set(['index','rooms','amenities','attractions','food','gallery','rules','price','calendar']);
const VISITOR_ID = /^(?:[a-f\d]{32}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})$/i;
const net = require('node:net');
function visitorIp(req) {
  // Only Vercel-provided forwarding headers; never trust IP sent in the body.
  const raw = req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '';
  const ip = typeof raw === 'string' ? raw.split(',')[0].trim() : '';
  return net.isIP(ip) ? ip : null;
}
async function visitorRpc(name, body) {
  const url = (process.env.VISITOR_SUPABASE_URL || '').trim();
  const key = (process.env.VISITOR_SUPABASE_SERVICE_ROLE_KEY || '').trim();
  function failure(message, status=502) { const e=new Error(message);e.status=status;return e; }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || !key) {
    throw failure('訪客資料庫尚未設定。請確認兩組 VISITOR_SUPABASE 環境變數。',503);
  }
  const secret=key.startsWith('sb_secret_');
  const legacy=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key);
  if(!secret&&!legacy) throw failure('訪客資料庫金鑰格式錯誤：需使用 service_role 或 sb_secret_ 伺服器端金鑰。',503);
  if(legacy){
    let role;
    try{role=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8')).role;}catch{}
    if(role!=='service_role')throw failure('訪客資料庫金鑰角色錯誤：請使用 service_role，不可使用 anon。',503);
  }
  let r;
  try{
    r=await fetch(url.replace(/\/$/,'')+'/rest/v1/rpc/'+name,{
      method:'POST',headers:{apikey:key,...(legacy?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(8000)
    });
  }catch{
    console.warn('[visitor-db]',name,'network_error');
    throw failure('訪客資料庫連線失敗：請確認 Project URL、專案狀態及網路連線。');
  }
  if(!r.ok){
    const info=await r.json().catch(()=>({}));
    const raw=info?.code;
    const code=typeof raw==='string'&&/^(?:PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(raw)?raw:'';
    const label=`HTTP ${r.status}${code?' / '+code:''}`;
    console.warn('[visitor-db]',name,label);
    let hint='請確認資料庫與 Data API 狀態。';
    if(r.status===401||r.status===403||code==='42501')hint='請確認金鑰、專案是否相符及 SQL 權限。';
    else if(code==='PGRST202'||r.status===404)hint='請確認 SQL 函式存在、Data API 已啟用及 schema cache。';
    throw failure(`訪客資料庫操作失敗（${label}）。${hint}`);
  }
  return r.json();
}
async function trackVisitor(req,res,input){
  if(authorized(req))return respond(res,200,{ok:true,excluded:true});
  const {phase,eventId,browserId,sessionId,page,seconds}=input;
  if(!['start','finish'].includes(phase)||![eventId,browserId,sessionId].every(v=>typeof v==='string'&&VISITOR_ID.test(v))||!VISITOR_PAGES.has(page)||!Number.isInteger(seconds)||seconds<0||seconds>86400|| (phase==='start'&&seconds!==0))return respond(res,400,{error:'瀏覽紀錄格式錯誤。'});
  try{
    await visitorRpc('clouds_visit_record',{p_event:eventId,p_browser:browserId,p_session:sessionId,p_page:page,p_ip:visitorIp(req),p_seconds:seconds,p_start:phase==='start'});
    return respond(res,200,{ok:true});
  }catch(e){return respond(res,e.status||502,{error:'訪客紀錄暫時無法儲存。'});}
}
// Only these two specific suspected automated IPs are hidden when the manager enables filtering.
// No visitor data is removed from Supabase. Mixed-IP sessions are hidden wholesale to avoid
// accidentally displaying excluded-IP events through a shared browser session.
const SUSPECTED_BOT_IPS = new Set(['13.57.148.235', '54.183.149.156']);
function hiddenVisitorSession(group) {
  const addresses = [
    ...(Array.isArray(group?.ips) ? group.ips : []).map(item => typeof item === 'string' ? item : item?.ip),
    ...(Array.isArray(group?.events) ? group.events : []).map(item => item?.ip)
  ];
  return addresses.some(ip => typeof ip === 'string' && SUSPECTED_BOT_IPS.has(ip.trim()));
}
async function readVisitors(req,res,input){
  const q=req.method==='POST'?input:(req.query||{});
  const days=Number(q.days||1), offset=Number(q.offset||0), ip=typeof q.ip==='string'?q.ip.trim():'';
  const note=typeof q.note==='string'?q.note.trim():'';
  if(![1,7,30].includes(days)||!Number.isInteger(offset)||offset<0||offset>100000||(ip&&!net.isIP(ip)))
    return respond(res,400,{error:'請確認統計區間、頁碼及完整有效的 IPv4 或 IPv6 位址。'});
  if(note.length>200)return respond(res,400,{error:'備註查詢最多 200 字。'});
  const excluded = q.excludeSuspectedBots === true;
  if (q.excludeSuspectedBots !== undefined && typeof q.excludeSuspectedBots !== 'boolean')
    return respond(res,400,{error:'疑似機器人排除選項格式錯誤。'});
  try {
    const params={p_days:days,p_ip:ip||null,p_note:note};
    if (!excluded) {
      return respond(res,200,await visitorRpc('clouds_visit_report_v2',{...params,p_offset:offset}));
    }
    // The existing v2 SQL RPC knows IP notes and IP search. Use it for records and
    // filter entire sessions BEFORE returning them; raw sessions will never reach the UI.
    // Scan several raw pages to fill 20 visible entries even when bots dominate page 1.
    // A raw cursor avoids skipping legitimate entries between differently filtered pages.
    let rawOffset=offset, rawTotal=0, base=null;
    const sessions=[];
    for(let request=0;request<15 && sessions.length<20;request++){
      const report=await visitorRpc('clouds_visit_report_v2',{...params,p_offset:rawOffset});
      if(!report||!Array.isArray(report.sessions)||!Number.isFinite(Number(report.total)))
        throw Object.assign(new Error('訪客資料回傳格式不正確。'),{status:502});
      if(!base)base=report;
      rawTotal=Number(report.total);
      if(!report.sessions.length)break;
      for(const group of report.sessions){
        rawOffset++;
        if(!hiddenVisitorSession(group))sessions.push(group);
        if(sessions.length===20)break;
      }
      if(rawOffset>=rawTotal)break;
    }
    const totals=await visitorRpc('clouds_visit_exclusion_totals_v1',{
      p_days:days,p_excluded_ips:[...SUSPECTED_BOT_IPS]
    });
    if(!base||!totals||!Number.isFinite(Number(totals.views))||
        !Number.isFinite(Number(totals.visitors))||!totals.page_totals||
        typeof totals.page_totals!=='object'||totals.exclusion_applied!==true){
      return respond(res,502,{error:'排除統計回傳格式不正確，請確認 Supabase SQL 已安裝。'});
    }
    return respond(res,200,{
      ...base,sessions,
      views:totals.views,visitors:totals.visitors,page_totals:totals.page_totals,
      exclusion_applied:true,
      filterCursor:true,nextOffset:rawOffset,hasMore:rawOffset<rawTotal
    });
  }catch(e){return respond(res,e.status||502,{error:e.status?e.message:'訪客資料庫連線失敗。'});}
}
async function saveVisitorNote(req,res,input){
  const ip=typeof input.ip==='string'?input.ip.trim():'';
  const note=typeof input.note==='string'?input.note.trim():null;
  if(!net.isIP(ip)||note===null||note.length>200)return respond(res,400,{error:'請確認 IP 與備註格式（最多 200 字）。'});
  try{return respond(res,200,await visitorRpc('clouds_visit_note_save',{p_ip:ip,p_note:note}));}
  catch(e){return respond(res,e.status||502,{error:e.status?e.message:'備註儲存失敗。'});}
}

module.exports = async function handler(req, res) {
  if (!['GET','POST'].includes(req.method)) return respond(res,405,{error:'不支援的請求方式。'},{Allow:'GET, POST'});
  if (!configured()) return respond(res,503,{error:'後台尚未完成 Vercel 安全環境變數設定。請先設定 Token、管理密碼與 Session Secret。'});
  if (req.method === 'POST' && !verifyOrigin(req)) return respond(res,403,{error:'安全驗證失敗，請從原網站開啟後台。'});
  let input;
  try { input = req.method === 'POST' ? parseBody(req) : {}; } catch { return respond(res,400,{error:'請求格式錯誤。'}); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return respond(res,400,{error:'請求格式錯誤。'});
  const action = req.method === 'GET' ? ((req.query||{}).action || 'session') : input.action;
  if (action === 'visitor_track' && req.method === 'POST') return trackVisitor(req,res,input);
  if (action === 'login' && req.method === 'POST') {
    const input = parseBody(req);
    if (typeof input.password !== 'string' || input.password.length > 256 || !same(input.password, process.env.CALENDAR_ADMIN_PASSWORD)) {
      return respond(res,401,{error:'管理密碼不正確。'});
    }
    return respond(res,200,{ok:true},{'Set-Cookie':cookieHeader(newSession(), SESSION_SECONDS)});
  }
  if (action === 'session' && req.method === 'GET') return respond(res,200,{authenticated:authorized(req)});
  if (action === 'logout' && req.method === 'POST')
    return respond(res,200,{ok:true},{'Set-Cookie':cookieHeader('',0)});
  if (!authorized(req)) return respond(res,401,{error:'登入已過期，請重新登入。'});
  if (action === 'visitor_report') return readVisitors(req,res,input);
  if (action === 'visitor_note_save' && req.method === 'POST') return saveVisitorNote(req,res,input);
  if (action === 'read' && req.method === 'GET') {
    try {
      const result = await github('GET');
      const raw = Buffer.from(result.content.replace(/\s/g,''),'base64').toString('utf8');
      const data = JSON.parse(raw);
      return respond(res,200,{data,sha:result.sha});
    } catch (e) {
      if (e.status === 404) return respond(res,200,{data:defaultData,sha:null});
      return respond(res,502,{error:e.message === 'The operation was aborted' ? 'GitHub 連線逾時。' : (e.message || 'GitHub 讀取失敗。')});
    }
  }
  if (action === 'publish' && req.method === 'POST') {
    const input = parseBody(req);
    if (!validateCalendar(input.data))
      return respond(res,400,{error:'房況資料格式不正確：請確認日期狀態使用新版後台（含不開放入住），並重新載入最新資料。'});
    if (JSON.stringify(input.data).length > 60000)
      return respond(res,400,{error:'房況資料量超過上限，請縮小修改範圍。'});
    if (!(input.sha === null || (typeof input.sha === 'string' && /^[a-f0-9]{40}$/.test(input.sha))))
      return respond(res,400,{error:'房況版本驗證失敗，請重新載入 GitHub 最新房況。'});
    try {
      const commit = {
        message:'Update 三層雲可訂房日曆',
        content:Buffer.from(JSON.stringify(input.data,null,2)+'\n','utf8').toString('base64'),
        branch:BRANCH
      };
      if (input.sha) commit.sha = input.sha;
      const result = await github('PUT',commit);
      return respond(res,200,{ok:true,sha:result.content?.sha || null});
    } catch (e) {
      if ([409,422].includes(e.status)) return respond(res,409,{error:'其他管家可能已發布新版房況。你目前的草稿未被覆蓋，請先與搭檔確認，再重新載入最新資料。'});
      return respond(res,502,{error:e.message || 'GitHub 更新失敗。'});
    }
  }
  return respond(res,404,{error:'找不到這個後台功能。'});
};
