const STAGE_SIZE = 100;
const CUSTOM_BASE = 100000;   // マイ単語のIDはここから採番（既存の単語番号・学習記録と衝突しない）
const NUM_STAGES = Math.ceil(WORDS.length / STAGE_SIZE);
const DAILY_GOAL = 100;
const AREA_NAMES = ["はじまりの島","緑の森","湖の町","雪の山","太陽の丘","星降る谷","虹の岬","深緑の森","青い湖畔","古の遺跡","風の高原","満月の丘","霧の谷","黄金の平原","静寂の森","波音の浜","氷結の峰","光の回廊","夢見の丘","終わりなき草原","蒼穹の塔","銀河の橋","刻の遺跡","世界の果て"];

let state = null;
function defaultState(){
  return { stats:{}, exp:0, coins:0, todayCount:0, todayDate:new Date().toDateString(),
    totalStudied:0, totalMastered:0, unlockedStage:0, activeStage:0,
    splitMode:false, splitStats:{}, answerMode:'choice',
    customWords:[], nextCustomId:CUSTOM_BASE, theme:'auto',
    tickets:3, gacha:{ counts:{}, pity:0, totalPulls:0 }, equippedDecos:[], missions:null, loginBonus:null, game:null };
}
function load(){
  try{ const raw = localStorage.getItem('wordOdysseySave'); state = raw ? JSON.parse(raw) : defaultState(); }
  catch(e){ state = defaultState(); }
  if(state.activeStage===undefined) state.activeStage = state.unlockedStage;
  if(state.splitMode===undefined) state.splitMode = false;
  if(!state.splitStats) state.splitStats = {};
  if(state.answerMode!=='card') state.answerMode = 'choice';
  if(!Array.isArray(state.customWords)) state.customWords = [];
  state.customWords = state.customWords.filter(c=>c && typeof c.w==='string' && typeof c.full==='string' && c.id>=CUSTOM_BASE);
  if(!(state.nextCustomId>=CUSTOM_BASE)) state.nextCustomId = CUSTOM_BASE;
  state.customWords.forEach(c=>{ if(c.id>=state.nextCustomId) state.nextCustomId = c.id+1; });
  if(!['auto','light','dark'].includes(state.theme)) state.theme = 'auto';
  if(!(state.tickets>=0)) state.tickets = 3;
  if(!state.gacha || typeof state.gacha!=='object') state.gacha = { counts:{}, pity:0, totalPulls:0 };
  if(!state.gacha.counts) state.gacha.counts = {};
  if(!(state.gacha.pity>=0)) state.gacha.pity = 0;
  if(!(state.gacha.totalPulls>=0)) state.gacha.totalPulls = 0;
  if(!Array.isArray(state.gacha.milestonesClaimed)) state.gacha.milestonesClaimed = [];
  if(!Array.isArray(state.equippedDecos)) state.equippedDecos = [];
  state.equippedDecos = state.equippedDecos.filter(id=>GACHA_ITEMS.some(i=>i.id===id)).slice(0,3);
  ensureMissions();
  ensureLoginBonus();
  ensureGame();
  ensureShop();
  ensureExtras();
  ensureCurrentEvent();
  if(state.todayDate !== new Date().toDateString()){ state.todayDate = new Date().toDateString(); state.todayCount = 0; }
  const keepSaved = state.savedSession;   // save()で消えないよう退避（restoreSessionで戻す）
  save();
  state.savedSession = keepSaved;
}
function save(){
  syncMastered();
  if(state) state.savedSession = serializeSession();
  try{ localStorage.setItem('wordOdysseySave', JSON.stringify(state)); }catch(e){}
}
// 定着数はカウンタではなく学習記録から数え直す（削除・復元でもずれない）
function syncMastered(){
  if(!state) return;
  let n = 0;
  WORDS.forEach((w,i)=>{ if((state.stats[i]||{}).mastered) n++; });
  state.customWords.forEach(c=>{ if((state.stats[c.id]||{}).mastered) n++; });
  state.totalMastered = n;
}
function totalWords(){ return WORDS.length + state.customWords.length; }
function wordByIdx(idx){
  if(idx>=CUSTOM_BASE){ const c = state.customWords.find(c=>c.id===idx); return c ? {...c, idx:c.id, custom:true} : null; }
  return WORDS[idx] ? {...WORDS[idx], idx} : null;
}
function allWords(){
  return WORDS.map((w,i)=>({...w, idx:i}))
    .concat(state.customWords.map(c=>({...c, idx:c.id, custom:true})));
}
function invalidateCaches(){ _sensePool = null; _dictMap = null; }

// レベルアップに必要なEXPはレベルが上がるほど増える（Lv.1→2:100、以降+20ずつ、上限1000）
function expNeedForLevel(lv){ return Math.min(1000, 100 + (lv-1)*20); }
function expForLevel(lv){   // そのレベルに到達する累計EXP
  const n = lv-1;
  if(n<=45) return 100*n + 10*n*(n-1);
  return 100*45 + 10*45*44 + (n-45)*1000;
}
function level(){ let lv = 1; while(state.exp >= expForLevel(lv+1)) lv++; return lv; }
function expInLevel(){ return state.exp - expForLevel(level()); }   // 今のレベル内での進み具合
function expProgressPct(){ return Math.min(100, Math.round(expInLevel() / expNeedForLevel(level()) * 100)); }
function stageWords(s){ return WORDS.slice(s*STAGE_SIZE, s*STAGE_SIZE+STAGE_SIZE).map((w,i)=>({...w, idx:s*STAGE_SIZE+i})); }
function stageMasteredCount(s){ return stageWords(s).reduce((n,w)=>n+((state.stats[w.idx]||{}).mastered?1:0),0); }
function pick(arr){ return arr[Math.floor(Math.random()*arr.length)]; }
function formatMeaning(text){
  const t = esc(text);
  // 改行するのは品詞が変わる [名][形][副][自][他][前][接][助][動][熟] の前だけ（[植] などは改行しない）
  return t.replace(/\s*(\[[^\]]+\])/g, (m, tag, off)=>{
    if(!/^\[[名形副自他前接助動熟]\]$/.test(tag)) return m;
    return t.slice(0, off).trim()==='' ? tag : '<br>'+tag;
  });
}
// ---- 意味の分割（①②③…） ----
const CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
const POS_TAGS = '自他名形副前接助動熟';
const _senseCache = {};
let _sensePool = null;

// full 文字列を「番号つきの意味」ごとに分割する。分割できない（番号が2つ未満）場合は null
function splitSenses(full){
  // 1) トークン化（括弧の外にある [品詞] と ①②… だけを区切りとして扱う）
  const toks = []; let depth = 0, buf = '';
  const flush = ()=>{ if(buf){ toks.push({t:'text', v:buf}); buf=''; } };
  for(let i=0;i<full.length;i++){
    const ch = full[i];
    if(ch==='('||ch==='（'){ depth++; buf+=ch; continue; }
    if(ch===')'||ch==='）'){ buf+=ch; if(depth>0) depth--; continue; }
    if(depth===0 && ch==='['){
      const m = /^\[([^\]]+)\]/.exec(full.slice(i));
      if(m && m[1].length===1 && POS_TAGS.includes(m[1])){ flush(); toks.push({t:'tag', v:m[0]}); i += m[0].length-1; continue; }
    }
    if(depth===0 && CIRC.includes(ch)){ flush(); toks.push({t:'num', n:CIRC.indexOf(ch)+1, v:ch}); continue; }
    buf+=ch;
  }
  flush();
  // 2) ①から順番に並んだ番号だけを「意味の区切り」とみなす（本文中の「第①の」などは無視）
  if(!toks.some(t=>t.t==='num' && t.n===1) && toks.some(t=>t.t==='num' && t.n===2)){
    toks.splice(toks[0] && toks[0].t==='tag' ? 1 : 0, 0, {t:'num', n:1, v:'①'}); // ①が省略されているケース
  }
  let expected = 1;
  toks.forEach(t=>{
    if(t.t==='num'){ if(t.n===expected){ t.marker=true; expected++; } else { t.t='text'; } }
  });
  if(expected-1 < 2) return null;
  // 3) 意味ごとに組み立てる
  const senses = []; let pos = '', lead = '', cur = null;
  const close = ()=>{ if(cur){ senses.push(cur); cur=null; } };
  toks.forEach(t=>{
    if(t.t==='tag'){ close(); pos=t.v; lead=''; }
    else if(t.t==='num' && t.marker){ close(); cur={no:t.n, pos, lead:lead.trim(), text:''}; }
    else { if(cur) cur.text+=t.v; else lead+=t.v; }
  });
  close();
  // 4) 末尾の「（①②ともに〈可算〉）」のような注記は全ての意味に付ける
  let note = '';
  const last = senses[senses.length-1];
  const nm = /\s*[（(]\s*[①-⑳]*\s*(ともに|いずれも)\s*([^）)]*)[）)]\s*$/.exec(last.text);
  if(nm){ note = '（'+nm[1]+nm[2]+'）'; last.text = last.text.slice(0, nm.index); }
  return senses.map(s=>{
    const body = ((s.lead? s.lead+' ' : '') + s.text.trim()).trim() + (note? ' '+note : '');
    return { no:s.no, text:(s.pos? s.pos+' ' : '') + body };
  });
}
function getSenses(idx){
  if(!(idx in _senseCache)){ const w = wordByIdx(idx); _senseCache[idx] = w ? splitSenses(w.full) : null; }
  return _senseCache[idx];
}
// 出題単位を作る。split=true のとき、複数の意味をもつ単語は意味ごとに別の問題になる
function buildItems(words, split){
  const items = [];
  words.forEach(w=>{
    const ss = split ? getSenses(w.idx) : null;
    if(ss){ ss.forEach((s,k)=>items.push({...w, k, n:ss.length, key:w.idx+':'+k, choice:s.text})); }
    else items.push({...w, k:null, n:1, key:null, choice:w.full});
  });
  return items;
}
// 分割モードの選択肢（ダミー）用：全単語を意味1つ単位にしたプール
function getSensePool(){
  if(!_sensePool){
    _sensePool = [];
    allWords().forEach(w=>{
      const i = w.idx, ss = getSenses(i);
      if(ss) ss.forEach(s=>_sensePool.push({idx:i, text:s.text}));
      else _sensePool.push({idx:i, text:w.full});
    });
  }
  return _sensePool;
}
function allSensesMastered(idx, n){
  for(let k=0;k<n;k++){ if(!(state.splitStats[idx+':'+k]||{}).mastered) return false; }
  return true;
}
// ---- 間違えた問題だけを復習するモード ----
// 「間違えた問題」＝ 直近の回答が不正解（または「わからない」）のままの問題。正解すると一覧から外れる
function weakItems(split){
  const items = [];
  const bad = st => !!st && /[XD]$/.test(st.hist||'');
  allWords().forEach(base=>{
    const idx = base.idx;
    const ss = split ? getSenses(idx) : null;
    if(ss){
      const hasSenseStats = ss.some((_,k)=>state.splitStats[idx+':'+k]);
      ss.forEach((s,k)=>{
        const st = state.splitStats[idx+':'+k];
        // 意味ごとの記録があればそれを使い、通常モードでだけ間違えた単語は全ての意味を対象にする
        const hit = hasSenseStats ? bad(st) : bad(state.stats[idx]);
        if(hit) items.push({...base, k, n:ss.length, key:idx+':'+k, choice:s.text});
      });
    } else if(bad(state.stats[idx])){
      items.push({...base, k:null, n:1, key:null, choice:base.full});
    }
  });
  return items;
}
function startWeakSession(){
  const split = !!state.splitMode;
  const items = weakItems(split);
  if(items.length===0){ toast('間違えた問題はまだありません'); return; }
  session = { kind:'weak', stage:state.activeStage, round:1, queue: shuffle(items.slice()), review:[], total: items.length, answered:0, correct:0, split, weak:true, card: state.answerMode==='card', combo:0, maxCombo:0 };
  showScreen('study');
  nextQuestion();
}
// ---- カード式（タップで答えを見る → 右: 正解 / 左: 間違い）----
const SWIPE_TH = 90;           // この距離(px)以上動かしたらスワイプ確定
let _drag = null;
function cardEl(){ return document.getElementById('swipeCard'); }
function setOverlay(dx){
  const c = cardEl(); if(!c) return;
  if(dx>50) c.dataset.d = 'ok'; else if(dx<-50) c.dataset.d = 'ng'; else delete c.dataset.d;
}
function resetCardUI(){
  const c = cardEl(); if(!c) return;
  const card = !!(session && session.card);
  c.classList.toggle('cardmode', card);
  const scr = document.getElementById('screen-study'); if(scr) scr.classList.toggle('cardfill', card);
  c.classList.remove('revealed');
  c.style.transition = 'none'; c.style.transform = ''; c.style.opacity = '';
  setOverlay(0);
  document.getElementById('cardMean').style.display = 'none';
  document.getElementById('cardNoteText').style.display = 'none';
  document.getElementById('explainBox').style.display = 'none';
  document.getElementById('cardHint').style.display = 'none';
  document.getElementById('cardBtns').style.display = card ? 'flex' : 'none';
  document.getElementById('cardNote').style.display = card ? 'block' : 'none';
  document.getElementById('ngBtn').disabled = true; document.getElementById('okBtn').disabled = true;
  document.getElementById('studyChoices').style.display = card ? 'none' : '';
  if(session){ session.revealed = false; session.locked = false; }
  _drag = null;
}
function revealCard(){
  if(!session || !session.card || session.revealed || session.locked) return;
  session.revealed = true;
  const w = session.current;
  const c = cardEl();
  c.classList.add('revealed');
  const m = document.getElementById('cardMean');
  m.innerHTML = formatMeaning(w.choice); m.style.display = 'block';
  const nt = document.getElementById('cardNoteText');
  if(w.note){ nt.textContent = w.note; nt.style.display = 'block'; } else nt.style.display = 'none';
  document.getElementById('studyPrompt').textContent = '覚えていた？';
  document.getElementById('cardHint').style.display = 'none';
  document.getElementById('ngBtn').disabled = false; document.getElementById('okBtn').disabled = false;
}
function setCardDrag(dx){
  const c = cardEl();
  c.style.transition = 'none';
  c.style.transform = 'translateX('+dx+'px) rotate('+(dx/18)+'deg)';
  setOverlay(dx);
}
function releaseCard(){
  const c = cardEl();
  c.style.transition = 'transform .2s ease-out';
  c.style.transform = '';
  setOverlay(0);
}
function flyCard(ok){
  if(!session || session.locked) return;
  const s = session; s.locked = true;
  const c = cardEl();
  const dist = (window.innerWidth || 400) * (ok ? 1 : -1);
  c.style.transition = 'transform .22s ease-in, opacity .22s ease-in';
  c.style.transform = 'translateX('+dist+'px) rotate('+(ok?25:-25)+'deg)';
  c.style.opacity = '0';
  setOverlay(ok ? SWIPE_TH : -SWIPE_TH);
  document.getElementById('ngBtn').disabled = true; document.getElementById('okBtn').disabled = true;
  setTimeout(()=>{
    if(session!==s) return;
    answer(ok, {classList:{add(){}}});
    nextQuestion();
  }, 230);
}
function cardAnswer(ok){
  if(!session || !session.card || !session.revealed || session.locked) return;
  flyCard(ok);
}
function initSwipe(){
  const el = cardEl(); if(!el) return;
  el.addEventListener('pointerdown', e=>{
    if(!session || !session.card || session.locked) return;
    _drag = { x:e.clientX, y:e.clientY, dx:0, moved:false, id:e.pointerId };
    try{ el.setPointerCapture(e.pointerId); }catch(_){}
  });
  el.addEventListener('pointermove', e=>{
    if(!_drag || e.pointerId!==_drag.id || !session || session.locked) return;
    const dx = e.clientX-_drag.x, dy = e.clientY-_drag.y;
    if(Math.abs(dx)>8 || Math.abs(dy)>8) _drag.moved = true;
    if(!session.revealed) return;
    _drag.dx = dx; setCardDrag(dx);
  });
  const end = e=>{
    if(!_drag || e.pointerId!==_drag.id) return;
    const d = _drag; _drag = null;
    if(!session || !session.card || session.locked) return;
    if(!session.revealed){ if(!d.moved && e.type==='pointerup') revealCard(); return; }
    if(e.type==='pointerup' && Math.abs(d.dx)>=SWIPE_TH) flyCard(d.dx>0); else releaseCard();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // パソコン用：カード式はSpace/Enterで答え、→正解・←間違い。4択は1〜4キー、Enterで次へ
  document.addEventListener('keydown', e=>{
    const scr = document.getElementById('screen-study');
    if(!session || !scr || !scr.classList.contains('active')) return;
    if(/INPUT|TEXTAREA/.test((e.target||{}).tagName||'')) return;
    if(session.card){
      if(e.key===' ' || e.key==='Enter'){ e.preventDefault(); revealCard(); }
      else if(e.key==='ArrowRight') cardAnswer(true);
      else if(e.key==='ArrowLeft') cardAnswer(false);
    } else {
      const next = document.getElementById('studyNextBtn');
      if((e.key==='Enter' || e.key===' ') && next.style.display!=='none'){ e.preventDefault(); nextQuestion(); return; }
      const n = parseInt(e.key, 10);
      if(n>=1 && n<=4){
        const btns = document.querySelectorAll('#studyChoices .choice:not(.dunno)');
        if(btns[n-1] && !btns[n-1].disabled) btns[n-1].click();
      }
    }
  });
}

function undo(){
  if(!session || session.locked || !session.snap){ toast('戻せる回答がありません'); return; }
  const s = session.snap;
  state = JSON.parse(s.state); save();
  session.queue = s.queue; session.review = s.review; session.round = s.round;
  session.answered = s.answered; session.correct = s.correct||0; session.current = s.cur; session.snap = null;
  session.answeredCurrent = false; save();
  invalidateCaches();
  renderQuestion();
  if(session.card) revealCard();   // カード式は答えを表示した状態に戻す
}
function setAnswerMode(m){
  state.answerMode = m==='card' ? 'card' : 'choice';
  // 続きのセッションにも回答方式の変更を即反映する
  if(session) session.card = state.answerMode==='card';
  save(); renderMode();
}
function discardSession(){
  if(!session) return;
  const n = Array.isArray(session.chests) ? session.chests.length : 0;
  document.getElementById('discardNote').textContent =
    '学習の続きをやめて、最初からにします。' + (n ? '溜まっている宝箱'+n+'個の中身は受け取ります。' : '');
  document.getElementById('discardModal').style.display = 'flex';
}
function closeDiscard(){
  document.getElementById('discardModal').style.display = 'none';
}
function confirmDiscard(){
  closeDiscard();
  if(!session) return;
  if(Array.isArray(session.chests) && session.chests.length){
    pendingChests = session.chests;
    const rewards = applyChestRewards();
    toast('宝箱の中身を受け取った：'+rewards.map(c=>c.label).join('、'));
  }
  session = null; save(); renderHome();
  toast('続きをやめました');
}
function setMode(split){
  state.splitMode = !!split; save(); renderMode();
}
function renderMode(){
  document.querySelectorAll('#modeSeg button').forEach(b=>{
    const on = (b.dataset.mode==='split')===state.splitMode;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
  });
  const words = stageWords(state.activeStage);
  const desc = document.getElementById('homeModeDesc');
  if(desc && state.splitMode){
    const n = buildItems(words, true).length;
    desc.textContent = '①②…と番号が付いた意味を1つずつ出題します（このエリア：'+words.length+'語 → '+n+'問）';
  } else if(desc) {
    desc.textContent = '1語につき、すべての意味をまとめて出題します';
  }
  document.querySelectorAll('#answerSeg button').forEach(b=>{
    const on = b.dataset.ans===state.answerMode;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
  });
  const ad = document.getElementById('answerDesc');
  if(ad) ad.textContent = state.answerMode==='card'
    ? 'タップで答えを見て、覚えていたら右へ・間違えたら左へスワイプします'
    : '4つの選択肢から意味を選びます';
  const wb = document.getElementById('weakBtn');
  if(wb){ const n = weakItems(state.splitMode).length; document.getElementById('weakCount').textContent = n+'問'; wb.disabled = n===0; }
}
function toast(msg){
  const wrap=document.getElementById('toast');
  const t=document.createElement('div');
  t.className='toast-item'; t.textContent=msg;
  wrap.appendChild(t);
  while(wrap.children.length>4) wrap.firstChild.remove();
  requestAnimationFrame(()=>t.classList.add('show'));
  setTimeout(()=>{ t.classList.remove('show'); setTimeout(()=>t.remove(), 300); }, 2200);
}
function shuffle(a){ for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }

// ---- 世界の景色（エリアごとのテーマ） ----
// sky/hill/sea はグラデーションの色、motif はそのエリアらしい飾り、accent はマップやカードの色
const AREA_THEMES = [
  { sky:['#6fc3e8','#cdeefb','#eaf8ff'], hill:['#8fd0a4','#57b87f'], sea:['#4fb3d9','#2f8fc4'], tree:['#3fa66b','#2c8354'], accent:'#2c9a68', motif:'island' },   // はじまりの島
  { sky:['#7fc8a9','#c8ecd9','#eefaf2'], hill:['#5da87c','#35784f'], sea:['#4fb3a9','#2f8f7c'], tree:['#2c8354','#1f6b43'], accent:'#35784f', motif:'forest' },   // 緑の森
  { sky:['#7ab8e8','#d2ecfb','#f0f9ff'], hill:['#93cf9e','#5da86e'], sea:['#5bb8e8','#3387c4'], tree:['#3fa66b','#2c8354'], accent:'#3387c4', motif:'lake' },     // 湖の町
  { sky:['#a8c8e8','#e2f0fb','#ffffff'], hill:['#dfeef8','#bcd9ee'], sea:['#8fc4e8','#5b9bd0'], tree:['#4a7a94','#35617a'], accent:'#5b9bd0', motif:'snow' },     // 雪の山
  { sky:['#ffb44a','#ffe3a8','#fff6da'], hill:['#a8d878','#6db84f'], sea:['#4fb3d9','#2f8fc4'], tree:['#57a84f','#3f8a3a'], accent:'#e8a13a', motif:'sunny' },    // 太陽の丘
  { sky:['#1c2450','#3a3f7a','#6a6ab0'], hill:['#3a4a6e','#27355a'], sea:['#2c3a6e','#1c2450'], tree:['#2c3a5e','#1f2a47'], accent:'#7c6bd9', motif:'night' },    // 星降る谷
  { sky:['#8fd0f0','#d8f2fb','#ffffff'], hill:['#93d8a8','#57b87f'], sea:['#4fb3d9','#2f8fc4'], tree:['#3fa66b','#2c8354'], accent:'#e4573d', motif:'rainbow' },  // 虹の岬
  { sky:['#4a8a7a','#a8d8c8','#e2f4ec'], hill:['#35784f','#1f5c3a'], sea:['#2f8f7c','#1f6b5c'], tree:['#1f6b43','#175434'], accent:'#1f6b43', motif:'deepforest' },// 深緑の森
  { sky:['#6ab0e8','#c8e8fb','#eef8ff'], hill:['#8fd0a4','#57a87f'], sea:['#3fa8e0','#2478b8'], tree:['#3fa66b','#2c8354'], accent:'#2478b8', motif:'lake' },     // 青い湖畔
  { sky:['#e8c88f','#f7e8c8','#fff8ea'], hill:['#c8b078','#a8905a'], sea:['#7ab8c8','#4f94a8'], tree:['#8a9a5a','#6b7a43'], accent:'#a8905a', motif:'ruins' },    // 古の遺跡
  { sky:['#8fd8e8','#dcf6fb','#ffffff'], hill:['#a8dc9e','#6db87f'], sea:['#4fb3d9','#2f8fc4'], tree:['#57b87f','#3fa66b'], accent:'#3fa8b8', motif:'wind' },     // 風の高原
  { sky:['#232a5e','#4a4a8a','#8a8ac0'], hill:['#44507e','#303a63'], sea:['#33427a','#232a5e'], tree:['#33426e','#27355a'], accent:'#8fa8e8', motif:'moon' },       // 満月の丘
  { sky:['#b8c8cc','#e2ecee','#f4f8f8'], hill:['#8aa89e','#5f8577'], sea:['#7aa8b0','#527f8a'], tree:['#4a6e62','#37544a'], accent:'#5f8577', motif:'fog' },       // 霧の谷
  { sky:['#ffc46b','#ffe9b8','#fff8e2'], hill:['#e8c86b','#c9a83f'], sea:['#4fb3d9','#2f8fc4'], tree:['#b89a3f','#947a2c'], accent:'#c9a83f', motif:'gold' },     // 黄金の平原
  { sky:['#9ac8b8','#dcf0e6','#f2faf5'], hill:['#6da88a','#477a5f'], sea:['#5ba894','#3a7f6e'], tree:['#35785a','#275c44'], accent:'#477a5f', motif:'quiet' },    // 静寂の森
  { sky:['#6fd0e8','#cdf2fb','#ffffff'], hill:['#f2dc9e','#e8c87a'], sea:['#3fc0d9','#1f96b8'], tree:['#3fa66b','#2c8354'], accent:'#1f96b8', motif:'beach' },    // 波音の浜
  { sky:['#b8dcf2','#eaf6fd','#ffffff'], hill:['#eaf6fd','#c4e2f2'], sea:['#a8d4ee','#6fb0dc'], tree:['#5b8aa8','#42708f'], accent:'#6fb0dc', motif:'ice' },      // 氷結の峰
  { sky:['#ffe9a8','#fff6da','#ffffff'], hill:['#b8e0a8','#7fc46b'], sea:['#6fc8d9','#3f9fb8'], tree:['#57a84f','#3f8a3a'], accent:'#e8b84a', motif:'light' },    // 光の回廊
  { sky:['#c8a8e8','#ecdffb','#fdf4ff'], hill:['#a8c8a8','#7aa87f'], sea:['#8f9ae0','#6573c4'], tree:['#6b8a6e','#52755a'], accent:'#a87fd0', motif:'dream' },    // 夢見の丘
  { sky:['#7ac8e8','#d2f0fb','#f0fbff'], hill:['#9ede8a','#63b84f'], sea:['#4fb3d9','#2f8fc4'], tree:['#4fa84f','#388a3a'], accent:'#63b84f', motif:'prairie' },  // 終わりなき草原
  { sky:['#5b9be8','#bcdcfb','#eaf6ff'], hill:['#8fb8d8','#5f8fb8'], sea:['#3f8fc4','#2470a8'], tree:['#4a7a94','#35617a'], accent:'#5b9be8', motif:'tower' },    // 蒼穹の塔
  { sky:['#141a45','#2c2a6e','#5a4a9e'], hill:['#2c3468','#1f2650'], sea:['#232a5e','#141a45'], tree:['#232a52','#1a2045'], accent:'#7c6bd9', motif:'galaxy' },   // 銀河の橋
  { sky:['#d8b078','#f2e2bc','#fff6e2'], hill:['#b89a68','#947a4a'], sea:['#6fa8b8','#487f94'], tree:['#7a8a52','#5f6e3d'], accent:'#947a4a', motif:'ruins' },    // 刻の遺跡
  { sky:['#2c3a6e','#5a7ab0','#a8c8e8'], hill:['#4a6e7a','#33525e'], sea:['#33527a','#223a5e'], tree:['#33525e','#27404a'], accent:'#3fd9a4', motif:'edge' },     // 世界の果て
];
function areaTheme(stage){ return AREA_THEMES[stage % AREA_THEMES.length]; }
const NIGHT_MOTIFS = ['night','moon','galaxy','edge'];

function motifSVG(theme){
  const stars = [[40,30],[90,18],[150,38],[210,22],[280,34],[330,16],[120,58],[240,56],[60,66],[300,64]]
    .map(([x,y],i)=>`<circle class="twinkle" style="animation-delay:${i*0.35}s" cx="${x}" cy="${y}" r="${i%3===0?2.4:1.6}" fill="#fff"/>`).join('');
  switch(theme.motif){
    case 'island': return `<path d="M330 132 C328 112 334 100 344 92" stroke="#7a5230" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M344 92 C330 80 316 82 308 92 M344 92 C346 76 358 70 368 74 M344 92 C356 82 370 84 376 94" stroke="#2c9a68" stroke-width="5" fill="none" stroke-linecap="round"/>`;
    case 'forest': case 'deepforest': case 'quiet':
      return [[70,120],[330,118],[290,128]].map(([x,y])=>`<path d="M${x} ${y-44} L${x+16} ${y} L${x-16} ${y} Z" fill="${theme.tree[1]}"/><path d="M${x} ${y-58} L${x+12} ${y-28} L${x-12} ${y-28} Z" fill="${theme.tree[0]}"/>`).join('')
        + (theme.motif==='deepforest' ? [[120,96],[200,84],[260,102],[160,112]].map(([x,y],i)=>`<circle class="twinkle" style="animation-delay:${i*0.5}s" cx="${x}" cy="${y}" r="2.6" fill="#ffe98a"/>`).join('') : '');
    case 'lake': return `<path d="M286 168 L330 168 L322 180 L294 180 Z" fill="#a9743f"/><path d="M308 168 L308 146 L326 168 Z" fill="#fff"/><path d="M60 162 q4 -18 0 -30 M72 164 q-3 -16 2 -28" stroke="#3fa66b" stroke-width="3.4" fill="none" stroke-linecap="round"/>`;
    case 'snow': case 'ice': return `<path d="M168 142 L242 50 L316 142 Z" fill="#dceef8"/><path d="M242 50 L268 80 L254 87 L242 76 L230 87 L216 80 Z" fill="#fff"/>
      ${theme.motif==='ice' ? '<path d="M70 148 L86 108 L102 148 Z" fill="#a8dcf2" opacity=".9"/><path d="M96 150 L108 122 L120 150 Z" fill="#c8ecfa"/>' :
        [[60,40],[120,26],[180,48],[90,70],[220,30]].map(([x,y])=>`<circle class="twinkle" cx="${x}" cy="${y}" r="2.6" fill="#fff"/>`).join('')}`;
    case 'sunny': return [[70,138],[330,136]].map(([x,y])=>`<path d="M${x} ${y+16} V${y-6}" stroke="#3f8a3a" stroke-width="4"/><circle cx="${x}" cy="${y-14}" r="11" fill="#ffb44a"/><circle cx="${x}" cy="${y-14}" r="5.5" fill="#7a5230"/>`).join('');
    case 'night': case 'galaxy': return stars + `<path class="shooting" d="M96 34 L138 52" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
      ${theme.motif==='galaxy' ? '<path d="M40 132 C140 86 280 86 380 132" stroke="#8fa8e8" stroke-width="5" fill="none" stroke-linecap="round" opacity=".8"/>' : ''}`;
    case 'rainbow': return `<path d="M96 140 A104 104 0 0 1 304 140" stroke="#ff8a73" stroke-width="9" fill="none" opacity=".85"/>
      <path d="M110 140 A90 90 0 0 1 290 140" stroke="#ffd76a" stroke-width="9" fill="none" opacity=".85"/>
      <path d="M124 140 A76 76 0 0 1 276 140" stroke="#57b87f" stroke-width="9" fill="none" opacity=".85"/>`;
    case 'ruins': return `<g fill="#e8dcc0"><rect x="282" y="84" width="13" height="56"/><rect x="308" y="76" width="13" height="64"/><rect x="334" y="88" width="13" height="52"/><rect x="276" y="70" width="78" height="10" rx="3"/></g>
      <path d="M282 96h13M308 92h13M334 100h13" stroke="#c9b890" stroke-width="3"/>`;
    case 'wind': return `<rect x="322" y="96" width="20" height="46" fill="#fff7e8"/><path d="M320 98 L332 84 L344 98 Z" fill="#e4573d"/>
      <g class="windmill"><path d="M332 88 L332 58 M332 88 L362 88 M332 88 L332 118 M332 88 L302 88" stroke="#fff" stroke-width="6" stroke-linecap="round"/></g><circle cx="332" cy="88" r="5" fill="#7a5230"/>`;
    case 'moon': return stars + `<path fill-rule="evenodd" fill="#ffeeb8" d="M338 18 a29 29 0 1 0 0 58 a29 29 0 1 0 0-58 M352 23 a23 23 0 1 0 0 46 a23 23 0 1 0 0-46"/>`;
    case 'fog': return `<g fill="#ffffff"><ellipse class="drift" cx="120" cy="104" rx="90" ry="15" opacity=".55"/><ellipse class="drift slow" cx="300" cy="126" rx="110" ry="17" opacity=".45"/><ellipse class="drift" cx="180" cy="146" rx="130" ry="16" opacity=".4"/></g>`;
    case 'gold': return [[60,150],[86,154],[330,150],[356,154]].map(([x,y])=>`<path d="M${x} ${y} q-2 -20 3 -32 M${x} ${y} q2 -20 -3 -32 M${x} ${y} V${y-34}" stroke="#d9a83f" stroke-width="3.4" fill="none" stroke-linecap="round"/>`).join('');
    case 'beach': return `<path d="M316 140 L332 108" stroke="#7a5230" stroke-width="4" stroke-linecap="round"/><path d="M296 112 A38 38 0 0 1 368 112 Z" fill="#ff8a73"/><path d="M316 96 A38 38 0 0 1 348 96 L332 112 Z" fill="#fff" opacity=".8"/>`;
    case 'light': return `<g fill="#fff3c4" opacity=".55"><path d="M120 0 L150 0 L128 150 L104 150 Z"/><path d="M210 0 L232 0 L224 150 L204 150 Z"/><path d="M300 0 L336 0 L330 150 L300 150 Z"/></g>`;
    case 'dream': return [[90,60,14],[150,40,9],[250,66,17],[320,44,10],[200,88,8]].map(([x,y,r],i)=>`<circle class="floaty" style="animation-delay:${i*0.6}s" cx="${x}" cy="${y}" r="${r}" fill="#ffffff" opacity=".45"/>`).join('');
    case 'prairie': return [[60,146],[110,154],[310,148],[356,156],[180,158]].map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="5" fill="${['#f28bb4','#ffd76a','#fff','#ff8a73','#c8a8e8'][i]}"/><path d="M${x} ${y+4} v8" stroke="#3f8a3a" stroke-width="2.6"/>`).join('');
    case 'tower': return `<rect x="316" y="52" width="30" height="92" fill="#eef2f5"/><path d="M312 54 L331 28 L350 54 Z" fill="#5b9be8"/><rect x="325" y="72" width="12" height="16" rx="5" fill="#ffd76a"/><path d="M331 28 v-12 l14 4 -14 4" fill="#e4573d"/>`;
    case 'edge': return stars + `<path class="aurora-wave" d="M-10 66 C90 26 180 74 270 36 C340 8 400 34 430 22 L430 0 L-10 0 Z" fill="#3fd9a4" opacity=".4"/>
      <path class="aurora-wave slow" d="M-10 88 C110 48 220 96 330 56 C380 38 410 52 430 44 L430 10 L-10 10 Z" fill="#7fd4f2" opacity=".3"/>`;
    default: return '';
  }
}

function renderWorldCard(elId, badgeText, ratio, stage){
  const el = document.getElementById(elId);
  const theme = areaTheme(stage==null ? state.activeStage : stage);
  const night = NIGHT_MOTIFS.includes(theme.motif);
  const treeAt = [[140,124],[168,116],[252,122],[282,114],[52,118],[368,120],[210,110]];
  const nTrees = Math.round(ratio * treeAt.length);
  const trees = treeAt.slice(0, nTrees).map(([x,y],i)=>{
    const pine = i % 2 === 1, h = pine ? 30 : 24;
    return `<g class="sway" style="animation-delay:${i*0.45}s">` + (pine
      ? `<path d="M${x} ${y-h} L${x+11} ${y} L${x-11} ${y} Z" fill="${theme.tree[1]}"/><rect x="${x-2}" y="${y}" width="4" height="7" fill="#7a5230"/>`
      : `<circle cx="${x}" cy="${y-14}" r="13" fill="${theme.tree[0]}"/><circle cx="${x-9}" cy="${y-6}" r="9" fill="${theme.tree[0]}" opacity=".75"/><rect x="${x-2}" y="${y-4}" width="4" height="9" fill="#7a5230"/>`)
      + '</g>';
  }).join('');
  const house = (x,y,w,roof)=>`<rect x="${x}" y="${y}" width="${w}" height="${w*.72}" rx="2" fill="#fff7e8"/><path d="M${x-3} ${y+2} L${x+w/2} ${y-w*.52} L${x+w+3} ${y+2} Z" fill="${roof}"/><rect x="${x+w/2-3.5}" y="${y+w*.34}" width="7" height="${w*.38}" rx="2" fill="#7a5230"/><rect x="${x+w*.18}" y="${y+w*.22}" width="6" height="6" fill="${night?'#ffd76a':'#bde6f5'}"/>`;
  let city = '';
  if(ratio>=1) city = house(128,124,30,'#d94f35') + house(196,118,38,'#2f6fd0') + house(268,124,30,'#e8a13a')
    + `<rect x="160" y="100" width="16" height="42" fill="#eef2f5"/><path d="M158 102 L168 84 L178 102 Z" fill="#d94f35"/><rect x="238" y="100" width="16" height="42" fill="#eef2f5"/><path d="M236 102 L246 84 L256 102 Z" fill="#d94f35"/>`;
  else if(ratio>=.5) city = house(150,126,30,'#d94f35') + house(232,126,30,'#2f6fd0');
  else if(ratio>0) city = `<path d="M292 150 L312 124 L332 150 Z" fill="#f2b04e"/><path d="M305 150 L312 138 L319 150 Z" fill="#7a5230"/>`;
  const skyBody = night ? '' :
    `<circle class="sun-glow" cx="362" cy="38" r="30" fill="#ffe98a" opacity=".45"/>
     <circle cx="362" cy="38" r="19" fill="#ffdf6b"/>`;
  el.innerHTML = `
    <svg class="scene" viewBox="0 0 420 190" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky-${elId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${theme.sky[0]}"/><stop offset=".62" stop-color="${theme.sky[1]}"/><stop offset="1" stop-color="${theme.sky[2]}"/>
        </linearGradient>
        <linearGradient id="sea-${elId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${theme.sea[0]}"/><stop offset="1" stop-color="${theme.sea[1]}"/>
        </linearGradient>
      </defs>
      <rect width="420" height="190" fill="url(#sky-${elId})"/>
      ${skyBody}
      <g fill="#ffffff" opacity="${night?'.28':'.92'}">
        <g class="drift"><ellipse cx="252" cy="30" rx="30" ry="11"/><ellipse cx="276" cy="23" rx="21" ry="10"/></g>
        <g class="drift slow"><ellipse cx="318" cy="66" rx="24" ry="8" opacity=".7"/></g>
        <g class="drift slower"><ellipse cx="120" cy="44" rx="22" ry="8" opacity=".55"/></g>
      </g>
      ${night ? '' : `<g class="birds" stroke="#3a5a6e" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".75">
        <path d="M238 88 q5 -5 10 0 q5 -5 10 0"/><path d="M274 76 q4 -4 8 0 q4 -4 8 0"/></g>`}
      ${motifSVG(theme)}
      <path d="M-10 138 Q70 92 150 122 T310 116 T440 128 L440 190 L-10 190 Z" fill="${theme.hill[0]}"/>
      <path d="M-10 152 Q90 112 200 140 T440 146 L440 190 L-10 190 Z" fill="${theme.hill[1]}"/>
      ${trees}${city}
      <path d="M-10 166 Q60 156 130 166 T270 166 T440 164 L440 190 L-10 190 Z" fill="url(#sea-${elId})"/>
      <g class="waves" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".65" fill="none">
        <path d="M36 178 q10 -5 20 0"/><path d="M150 183 q10 -5 20 0"/><path d="M286 178 q10 -5 20 0"/><path d="M370 184 q10 -5 20 0"/>
      </g>
    </svg>
    <div class="wtitle">Word Odyssey</div>
    <div class="wsub">英単語と、あなたの冒険を。</div>
    <div class="badge"><span>${esc(badgeText)}</span><span class="wprog"><span style="width:${Math.round(ratio*100)}%"></span></span><span>${Math.round(ratio*100)}%</span></div>`;
}


function showScreen(name, opts){
  if(name==='study' && !session){
    toast('ホームの「学習をはじめる」から始めてね');
    return;
  }
  if(!(opts && (opts.fromHistory || opts.noHistory)) && name!==currentScreen){
    try{ history.pushState({ screen:name }, ''); }catch(e){}
  }
  currentScreen = name;
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById('screen-'+name).classList.add('active');
  const navFor = { home:'home', mywords:'home', gacha:'home', charms:'home', world:'home',
    missions:'missions', dict:'dict', menu:'menu', achievements:'menu', shop:'home', event:'home', calendar:'menu', titles:'menu', areadex:'home', gachafx:'home', gacharesult:'home', gachareveal:'home', study:'' }[name];
  document.body.classList.toggle('studying', name==='study');
  document.body.classList.toggle('gachaing', name==='gachafx' || name==='gacharesult' || name==='gachareveal');
  document.querySelectorAll('nav button').forEach(b=>{
    const on = b.dataset.scr===navFor;
    b.classList.toggle('active', on);
    if(on) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  window.scrollTo(0,0);
  if(name==='home') renderHome();
  if(name==='world') renderWorld();
  if(name==='dict') renderDict();
  if(name==='mywords') renderMyWords();
  if(name==='missions'){ renderMissions(); renderLoginBonus(); renderMonthlyLogin(); }
  if(name==='gacha' || name==='charms') renderGacha();
  if(name==='menu') renderMenu();
  if(name==='achievements') renderAchievements();
  if(name==='shop') renderShop();
  if(name==='event') renderEvent();
  if(name==='calendar') renderCalendar();
  if(name==='titles') renderTitles();
  if(name==='areadex') renderAreaDex();
}

function renderTopStat(prefix){
  document.getElementById(prefix+'Lv').textContent = 'Lv.'+level();
  document.getElementById(prefix+'ExpBar').style.width = expProgressPct()+'%';
  document.getElementById(prefix+'ExpWrap').setAttribute('aria-valuenow', expProgressPct());
  document.getElementById(prefix+'Diamond').textContent = state.totalMastered;
  document.getElementById(prefix+'Coin').textContent = state.coins;
}

function renderHome(){
  const s = state.activeStage;
  const words = stageWords(s);
  const ratio = words.length ? stageMasteredCount(s)/words.length : 0;
  renderTopStat('home');
  renderHomeTitle();
  const freeBadge = document.getElementById('homeFreeBadge');
  freeBadge.style.display = freeGachaAvailable() ? 'flex' : 'none';
  renderWorldCard('homeWorld', AREA_NAMES[s%AREA_NAMES.length], ratio, s);
  document.getElementById('homeToday').textContent = Math.min(state.todayCount,DAILY_GOAL)+' / '+DAILY_GOAL+'語';
  const todayPct = Math.min(100, Math.round(100*state.todayCount/DAILY_GOAL));
  document.getElementById('homeTodayBar').style.width = todayPct+'%';
  document.getElementById('homeTodayWrap').setAttribute('aria-valuenow', todayPct);
  renderGameSummary();
  document.getElementById('homeBossSub').textContent =
    bossName(s)+'｜討伐 '+(state.game.bossWins[s]||0)+'回';
  document.getElementById('homeStreak').textContent =
    state.game.streak.days>0 ? state.game.streak.days+'日連続学習中' : '今日学習すると連続記録スタート';
  const evNow = ensureCurrentEvent();
  document.getElementById('homeEventSub').textContent = evNow.name+'｜'+state.game.event.points+'pt';
  const achN = claimableAchievements();
  const achBadge = document.getElementById('homeAchBadge');
  achBadge.textContent = achN; achBadge.style.display = achN ? 'flex' : 'none';
  document.getElementById('homeCustomCount').textContent = state.customWords.length+'語';
  renderMode();
  renderWeak('homeWeakList', 10);
  const db = document.getElementById('discardBtn');
  if(db) db.style.display = session ? 'block' : 'none';
  const cta = document.getElementById('homeCta');
  if(cta) cta.innerHTML = session
    ? '<svg class="ic"><use href="#i-play"/></svg>学習をつづける（'+(session.kind==='endless' ? session.answered+'問目' : session.kind==='clear' ? '残り'+clearRemaining()+'問' : session.answered+' / '+session.total+'問')+'）'
    : '<svg class="ic"><use href="#i-play"/></svg>学習をはじめる';
}
function onHomeCta(){
  if(session){ showScreen('study'); renderQuestion(); }
  else startSession();
}
function exitStudy(){
  // 無限モードは終わりがないので、中断＝終了として結果と宝箱を回収する
  if(session && session.kind==='endless' && session.answered>0){
    showScreen('home');
    finishSession();
    return;
  }
  showScreen('home');
  toast('中断しました。ホームから続きを再開できます');
}

function selectStage(i){
  state.activeStage = i; save(); startSession();
}

function renderWorld(){
  const s = state.activeStage;
  const cur = stageWords(s);
  renderWorldCard('worldBig', AREA_NAMES[s%AREA_NAMES.length], cur.length ? stageMasteredCount(s)/cur.length : 0, s);
  // 統計
  let masteredAll = 0, cleared = 0;
  for(let i=0;i<NUM_STAGES;i++){
    const c = stageMasteredCount(i), t = stageWords(i).length;
    masteredAll += c;
    if(t && c>=t) cleared++;
  }
  document.getElementById('worldStats').innerHTML = `
    <div class="statcell"><span class="small">全体の定着</span><b>${masteredAll} / ${WORDS.length}語</b></div>
    <div class="statcell"><span class="small">制覇したエリア</span><b>${cleared} / ${NUM_STAGES}</b></div>
    <div class="statcell"><span class="small">お守りコレクション</span><b>${collectionCount()} / ${GACHA_ITEMS.length}</b></div>
    <div class="statcell"><span class="small">現在地</span><b>${esc(AREA_NAMES[s%AREA_NAMES.length])}</b></div>`;
  // 冒険マップ（蛇行する道とエリアの島）
  const posX = [20, 50, 80, 50];
  const rowH = 92;
  const points = [];
  let nodes = '';
  for(let i=0;i<NUM_STAGES;i++){
    const total = stageWords(i).length;
    const cnt = stageMasteredCount(i);
    const done = cnt>=total && total>0;
    const current = i===state.activeStage;
    const pct = total ? Math.round(100*cnt/total) : 0;
    const x = posX[i%4], y = i*rowH + rowH/2 + 34;
    points.push(x+','+y);
    const theme = areaTheme(i);
    const circ = 2*Math.PI*27;
    nodes += `<button class="map-node${done?' done':''}${current?' current':''}" style="left:${x}%; top:${y}px;"
        onclick="selectStage(${i})" aria-label="${esc(AREA_NAMES[i%AREA_NAMES.length])}（${pct}%）の学習を始める">
      ${current ? '<span class="map-flag">現在地</span>' : ''}
      <span class="map-isle" style="background:linear-gradient(160deg, ${theme.sky[1]}, ${theme.hill[1]});">
        <svg class="map-ring" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="27" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="5"/>
          <circle cx="32" cy="32" r="27" fill="none" stroke="${done?'#f2b04e':theme.accent}" stroke-width="5"
            stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${circ*(1-pct/100)}"
            transform="rotate(-90 32 32)"/>
        </svg>
        <span class="map-num">${done ? '<svg class="ic"><use href="#i-check"/></svg>' : i+1}</span>
      </span>
      <span class="map-label">${esc(AREA_NAMES[i%AREA_NAMES.length])}<span class="map-pct">${pct}%</span></span>
    </button>`;
  }
  const mapH = NUM_STAGES*rowH + 68;
  document.getElementById('worldMap').innerHTML = `
    <svg class="map-path" viewBox="0 0 100 ${mapH}" preserveAspectRatio="none" aria-hidden="true" style="height:${mapH}px;">
      <polyline points="${points.join(' ')}" fill="none" stroke="var(--border)" stroke-width="3"
        stroke-dasharray="1 7" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg>${nodes}`;
  document.getElementById('worldMap').style.height = mapH+'px';
  // エリア一覧カード
  const list = document.getElementById('stageList'); list.innerHTML='';
  for(let i=0;i<NUM_STAGES;i++){
    const total = stageWords(i).length;
    const cnt = stageMasteredCount(i);
    const done = cnt>=total && total>0;
    const current = i===state.activeStage;
    const pct = total ? Math.round(100*cnt/total) : 0;
    const theme = areaTheme(i);
    const btn = document.createElement('button');
    btn.className = 'stagecard'+(done?' done':'')+(current?' current':'');
    btn.style.borderLeft = '6px solid '+theme.accent;
    const range = (i*STAGE_SIZE+1)+'〜'+(i*STAGE_SIZE+total)+'語';
    btn.innerHTML = `<span class="num" style="background:linear-gradient(160deg, ${theme.sky[1]}, ${theme.hill[0]});">${done ? '<svg class="ic"><use href="#i-check"/></svg>' : i+1}</span>
      <span class="sbody"><span class="sname">${AREA_NAMES[i%AREA_NAMES.length]}${current?'<span class="curbadge">学習中</span>':''}</span>
      <span class="small">${range}　${cnt} / ${total} 語 定着</span>
      <span class="sbar"><span style="width:${pct}%; background:${theme.accent};"></span></span></span>
      <span class="spct">${pct}%</span>`;
    btn.onclick = ()=>selectStage(i);
    list.appendChild(btn);
  }
}

// ---- 辞書 ----
let _dictMap = null;
// 比較用キー：大文字小文字・空白・チルダの表記ゆれをそろえる
function dictKey(t){ return String(t).toLowerCase().replace(/[~〜]/g,'～').replace(/\s+/g,''); }
function getDictMap(){
  if(_dictMap) return _dictMap;
  _dictMap = new Map();
  const add=(word,nums)=>{
    const k = dictKey(word);
    const cur = _dictMap.get(k) || { word, nums:[] };
    nums.forEach(n=>{ if(!cur.nums.includes(n)) cur.nums.push(n); });
    _dictMap.set(k, cur);
  };
  // 見出語は data.js の並び順（番号 = 位置+1）から、派生語・句は索引データから
  WORDS.forEach((w,i)=>add(w.w,[String(i+1)]));
  DICT_INDEX.forEach(([word,nums])=>add(word, nums.split(',')));
  state.customWords.forEach(c=>add(c.w,['c'+c.id]));
  return _dictMap;
}
function dictRef(n, term){
  if(/^p\./.test(n)) return `<div class="dref"><div class="dhead"><span class="dno">巻頭 ${n}</span><span class="small">「重要な基本動詞」のページです</span></div></div>`;
  if(/^c\d+$/.test(n)){
    const c = state.customWords.find(x=>x.id===+n.slice(1));
    if(!c) return '';
    const st = state.stats[c.id] || {};
    return `<div class="dref"><div class="dhead"><span class="dno mine">マイ単語</span>${st.mastered?'<span class="mastered-ic"><svg class="ic"><use href="#i-gem"/></svg></span>':''}</div>
      <div class="dmean">${formatMeaning(c.full)}</div>${c.note?`<div class="dnote">${esc(c.note)}</div>`:''}</div>`;
  }
  const i = +n - 1, w = WORDS[i];
  if(!w) return '';
  const st = state.stats[i] || {};
  const same = term && term.toLowerCase()===w.w.toLowerCase();
  return `<div class="dref"><div class="dhead"><span class="dno">No.${n}</span><b>${same?'':'見出語 → '}${esc(w.w)}</b>${st.mastered?'<span class="mastered-ic"><svg class="ic"><use href="#i-gem"/></svg></span>':''}</div>
    <div class="dmean">${formatMeaning(w.full)}</div></div>`;
}

function esc(t){ return String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function clearDict(){
  document.getElementById('dictInput').value = '';
  renderDict();
  document.getElementById('dictInput').focus();
}
function lookupWord(word){
  showScreen('dict');
  document.getElementById('dictInput').value = word;
  renderDict();
}
function renderDict(){
  const q = (document.getElementById('dictInput').value||'').trim();
  const box = document.getElementById('dictResults'), hint = document.getElementById('dictHint');
  document.getElementById('dictClear').style.display = q ? 'flex' : 'none';
  const LIMIT = 40; let html = '', shown = 0, total = 0;
  if(!q){
    hint.textContent = '索引の単語（派生語・熟語を含む）とマイ単語から、見出語と意味を探せます。';
    box.innerHTML = ''; return;
  }
  if(/^\d{1,4}$/.test(q)){
    const w = WORDS[+q-1];
    hint.textContent = w ? '単語番号 '+q : '単語番号は 1〜'+WORDS.length+' です。';
    box.innerHTML = w ? `<div class="card dictitem">${dictRef(q,null)}</div>` : '';
    return;
  }
  if(/[^\x00-\x7F]/.test(q)){          // 日本語：意味から探す（マイ単語も含む）
    const hits = [];
    allWords().forEach(w=>{ if(w.full.includes(q) || (w.note||'').includes(q)) hits.push(w); });
    total = hits.length;
    hits.slice(0,LIMIT).forEach(w=>{
      const ref = w.custom ? dictRef('c'+w.idx, w.w) : dictRef(String(w.idx+1), w.w);
      html += `<div class="card dictitem"><div class="dterm">${esc(w.w)}</div>${ref}</div>`; shown++;
    });
  } else {                              // 英語：前方一致 → 部分一致
    const lq = dictKey(q);
    const pre = [], mid = [];
    getDictMap().forEach((e,k)=>{ if(k===lq) pre.unshift(e); else if(k.startsWith(lq)) pre.push(e); else if(k.includes(lq)) mid.push(e); });
    const rows = pre.concat(mid); total = rows.length;
    rows.slice(0,LIMIT).forEach(e=>{
      html += `<div class="card dictitem"><div class="dterm">${esc(e.word)}</div>${e.nums.map(n=>dictRef(n,e.word)).join('')}</div>`; shown++;
    });
  }
  if(total===0){
    hint.textContent = '';
    box.innerHTML = `<div class="card emptybox">
      <div class="eic"><svg class="ic"><use href="#i-search"/></svg></div>
      <div>「${esc(q)}」は見つかりませんでした。</div>
      <button class="btn" onclick="openWordModal(null, ${esc(JSON.stringify(q))})"><svg class="ic"><use href="#i-plus"/></svg>マイ単語に追加する</button>
    </div>`;
    return;
  }
  hint.textContent = total>shown ? total+'件中 '+shown+'件を表示（絞り込んでください）' : total+'件';
  box.innerHTML = html;
  if(total>0 && (/[^\x00-\x7F]/.test(q) ? q.length>=2 : getDictMap().has(dictKey(q)))) trackDictSearch(q);
}

function renderWeak(elId, limit){
  const arr = Object.entries(state.stats)
    .map(([idx,st])=>({idx:+idx, bad:(st.i||0)+(st.d||0)}))
    .filter(x=>x.bad>0 && wordByIdx(x.idx));
  arr.sort((a,b)=>b.bad-a.bad);
  const list = document.getElementById(elId); list.innerHTML='';
  if(arr.length===0){ list.innerHTML = '<div class="small">まだ苦手な単語はありません</div>'; return; }
  arr.slice(0,limit).forEach(x=>{
    const w = wordByIdx(x.idx);
    const b = document.createElement('button'); b.className='weak';
    b.innerHTML = `<span>${esc(w.w)}${w.custom?' <span class="dno mine">マイ単語</span>':''}<span class="wmean">${formatMeaning(w.full)}</span></span><span class="badge">${x.bad}回</span>`;
    b.onclick = ()=>lookupWord(w.w);
    list.appendChild(b);
  });
}

function renderMenu(){
  document.getElementById('menuTotal').textContent = state.totalStudied+' 語';
  document.getElementById('menuMastered').textContent = state.totalMastered+' / '+totalWords();
  document.getElementById('menuLevel').textContent = level();
  document.getElementById('menuCustom').textContent = state.customWords.length+' 語';
  document.getElementById('menuTickets').textContent = state.tickets+' 枚';
  document.getElementById('menuCollection').textContent = collectionCount()+' / '+GACHA_ITEMS.length;
  document.getElementById('menuStreak').textContent = state.game.streak.days+'日（最高'+state.game.streak.best+'日）';
  document.getElementById('menuCombo').textContent = state.game.comboBest+'コンボ';
  document.querySelectorAll('#themeSeg button').forEach(b=>{
    const on = b.dataset.theme===state.theme;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
  });
}

// ---- テーマ ----
function applyTheme(){
  const dark = state.theme==='dark' || (state.theme==='auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.getElementById('metaTheme').content = dark ? '#0f1917' : '#eef5f0';
}
function setTheme(t){
  state.theme = t; save(); applyTheme(); renderMenu();
}

function resetProgress(){
  if(confirm('学習記録（レベル・定着・苦手など）をリセットしますか？\nマイ単語と設定は残ります。')){
    const keep = { customWords:state.customWords, nextCustomId:state.nextCustomId, theme:state.theme,
      splitMode:state.splitMode, answerMode:state.answerMode,
      tickets:state.tickets, gacha:state.gacha, equippedDecos:state.equippedDecos, missions:state.missions,
      loginBonus:state.loginBonus, game:state.game };
    state = Object.assign(defaultState(), keep);
    session = null; invalidateCaches(); save(); showScreen('home'); toast('学習記録をリセットしました');
  }
}

function resetGame(){
  if(confirm('学習記録もマイ単語も、すべて削除しますか？この操作は取り消せません。')){
    state = defaultState(); session = null; invalidateCaches(); save(); applyTheme(); showScreen('home'); toast('すべて削除しました');
  }
}

// ---- study session ----
let session = null;
function startSession(){
  const s = state.activeStage;
  const words = stageWords(s);
  const split = !!state.splitMode;
  const items = buildItems(words, split);
  session = { kind:'stage', stage:s, round:1, queue: shuffle(items.slice()), review:[], total: items.length, answered:0, correct:0, split, card: state.answerMode==='card', combo:0, maxCombo:0 };
  showScreen('study');
  nextQuestion();
}
function endlessItems(){
  const words = WORDS.map((w,i)=>({...w, idx:i}))
    .concat(state.customWords.map(c=>({...c, idx:c.id, custom:true})));
  return buildItems(words, !!state.splitMode);
}
function startEndlessSession(){
  const items = endlessItems();
  session = { kind:'endless', stage:state.activeStage, round:1, queue: shuffle(items.slice()).slice(0,300), review:[], total: Infinity, answered:0, correct:0, split:!!state.splitMode, card: state.answerMode==='card', combo:0, maxCombo:0 };
  showScreen('study');
  nextQuestion();
}
function openClearCount(){
  document.getElementById('clearCountModal').style.display = 'flex';
}
function closeClearCount(){
  document.getElementById('clearCountModal').style.display = 'none';
}
function startClearSession(count){
  // 全問正解モード：全単語から選んだ問数が初期リスト。正解で消え、間違いはその周の最後へ回る。全問正解で終了
  closeClearCount();
  const n = count || state.game.clearCount || 100;
  state.game.clearCount = n;
  const items = shuffle(endlessItems().slice()).slice(0, n);
  session = { kind:'clear', stage:state.activeStage, round:1, queue: items, review:[], total: items.length, answered:0, correct:0, split:!!state.splitMode, card: state.answerMode==='card', combo:0, maxCombo:0 };
  showScreen('study');
  nextQuestion();
}
function clearRemaining(){
  if(!session) return 0;
  return session.queue.length + session.review.length + (session.current ? 1 : 0);
}
function startCustomSession(){
  if(state.customWords.length===0){ toast('まずは単語を追加してね'); showScreen('mywords'); openWordModal(); return; }
  const split = !!state.splitMode;
  const words = state.customWords.map(c=>({...c, idx:c.id, custom:true}));
  const items = buildItems(words, split);
  session = { kind:'custom', stage:state.activeStage, round:1, queue: shuffle(items.slice()), review:[], total: items.length, answered:0, correct:0, split, card: state.answerMode==='card', combo:0, maxCombo:0 };
  showScreen('study');
  nextQuestion();
}
function studyStageLabel(){
  if(session.kind==='boss') return 'ボスバトル｜'+bossName(session.stage);
  if(session.kind==='endless') return '無限モード｜全単語'+(session.split?' ｜ 分割':'');
  if(session.kind==='clear') return '全問正解｜全単語'+(session.split?' ｜ 分割':'');
  if(session.kind==='custom') return 'マイ単語-'+session.round+' ｜ '+state.customWords.length+'語'+(session.split?' ｜ 分割':'');
  if(session.weak) return '復習-'+session.round+' ｜ 間違えた問題'+(session.split?' ｜ 分割':'');
  return 'STAGE '+(session.stage+1)+'-'+session.round+(session.split?' ｜ 分割':'');
}
function nextQuestion(){
  document.getElementById('studyFeedback').textContent='';
  document.getElementById('studyNextBtn').style.display='none';
  if(!session) return showScreen('home');
  if(session.kind==='boss' && (session.bossHp<=0 || session.playerHp<=0)){
    finishBoss(session.bossHp<=0); return;
  }
  if(session.queue.length===0){
    if(session.kind==='endless'){
      session.round++;
      const refill = shuffle(endlessItems()).slice(0,300);
      session.queue = shuffle(session.review.slice()).concat(refill);
      session.review = [];
    }
    else if(session.kind==='boss'){ finishBoss(false); return; }
    else if(session.review.length>0 && (session.kind==='clear' || session.round<5)){
      session.round++; session.queue = shuffle(session.review.slice()); session.review=[];
    } else if(session.kind!=='endless') { finishSession(); return; }
  }
  session.current = session.queue.shift();
  session.answeredCurrent = false;
  session.golden = session.kind!=='boss' && Math.random() < 0.04;
  save();
  renderQuestion();
}
function renderQuestion(){
  document.getElementById('studyFeedback').textContent='';
  document.getElementById('studyNextBtn').style.display='none';
  const w = session.current;
  document.getElementById('studyStage').textContent = studyStageLabel();
  document.getElementById('studyDiamond').textContent = state.totalMastered+' / '+totalWords();
  const pct = session.kind==='endless' ? 100 : session.kind==='clear' ? Math.min(100, Math.round(100*(session.total-clearRemaining())/session.total)) : Math.min(100, Math.round(100*session.answered/session.total));
  document.getElementById('qbarInner').style.width = pct+'%';
  document.getElementById('qbarWrap').setAttribute('aria-valuenow', pct);
  document.getElementById('qCount').textContent = session.kind==='endless' ? (session.answered+1)+'問目' : session.kind==='clear' ? '残り '+clearRemaining()+'問' : Math.min(session.answered+1, session.total)+' / '+session.total+'問';
  document.getElementById('qRound').textContent =
    (session.kind==='stage' ? AREA_NAMES[session.stage%AREA_NAMES.length] : '')
    + (session.kind==='clear' ? session.round+'周目' : session.round>1 ? (session.kind==='stage' ? ' ・ ' : '')+'復習ラウンド '+session.round : '');
  document.getElementById('studyWord').textContent = w.w;
  document.getElementById('swipeCard').classList.toggle('golden', !!session.golden);
  document.getElementById('studyGolden').style.display = session.golden ? 'inline-block' : 'none';
  renderCombo(); renderBossBar(); renderChestChip(false);
  const isSense = w.k!==null;
  const badge = document.getElementById('studySense');
  badge.style.display = isSense ? 'inline-block' : 'none';
  if(isSense) badge.textContent = '意味 '+CIRC[w.k]+' ／ 全'+w.n+'つ';
  document.getElementById('studyCustom').style.display = w.custom ? 'inline-block' : 'none';
  resetCardUI();
  if(session.card){
    document.getElementById('studyChoices').innerHTML = '';
    document.getElementById('studyPrompt').textContent = isSense ? 'この単語の意味のひとつを思い出してみよう' : 'この単語の意味を思い出してみよう';
    document.getElementById('cardHint').textContent = 'タップして答えを見る';
    document.getElementById('cardHint').style.display = 'block';
    return;
  }
  document.getElementById('studyPrompt').textContent = isSense
    ? 'この単語の意味のひとつとして正しいものを選んでください'
    : 'この単語の意味として最も近いものを選んでください';
  const others = [];
  if(session.split){
    const pool = getSensePool(); let guard = 0;
    while(others.length<3 && guard++<1000){ const r = pick(pool); if(r.idx!==w.idx && r.text!==w.choice && !others.includes(r.text)) others.push(r.text); }
  } else {
    while(others.length<3){ const r = pick(WORDS); if(r.full!==w.full && !others.includes(r.full)) others.push(r.full); }
  }
  const opts = shuffle([w.choice,...others]);
  const box = document.getElementById('studyChoices'); box.innerHTML='';
  opts.forEach((opt,i)=>{
    const b=document.createElement('button'); b.className='choice';
    b.dataset.full = opt;
    const body = session.split ? esc(opt) : formatMeaning(opt);
    b.innerHTML = `<span class="letter">${'ABCD'[i]}</span><span class="ctext">${body}</span><span class="mark"></span>`;
    b.onclick=()=>answer(opt===w.choice, b); box.appendChild(b);
  });
  const dn=document.createElement('button'); dn.className='choice dunno'; dn.textContent='？　わからない';
  dn.onclick=()=>answer(null,dn); box.appendChild(dn);
}

function markChoice(btn, ok){
  if(!btn || !btn.querySelector) return;
  const m = btn.querySelector('.mark');
  if(m) m.innerHTML = `<svg class="ic"><use href="#${ok?'i-check':'i-x'}"/></svg>`;
}
function answer(correct, btnEl){
  const w = session.current;
  // 「戻す」用に、回答する直前の状態を保存しておく
  session.snap = { state:JSON.stringify(state), queue:session.queue.slice(), review:session.review.slice(), round:session.round, cur:w, answered:session.answered, correct:session.correct };
  session.answeredCurrent = true;
  document.querySelectorAll('#studyChoices .choice').forEach(b=>{ b.onclick=null; b.disabled=true; });
  const isSense = w.k!==null;
  const blank = ()=>({c:0,i:0,d:0,hist:'',mastered:false});
  let st = isSense ? (state.splitStats[w.key]||blank()) : (state.stats[w.idx]||blank());
  let kind, gainExp=0, gainCoin=0;
  if(correct===true){
    st.c++; st.hist=(st.hist+'O').slice(-5); kind='ok'; gainExp=10; gainCoin=5;
    btnEl.classList.add('correct'); markChoice(btnEl, true); session.correct++;
  } else if(correct===false){
    st.i++; st.hist=(st.hist+'X').slice(-5); kind='ng';
    btnEl.classList.add('wrong'); markChoice(btnEl, false);
    document.querySelectorAll('#studyChoices .choice').forEach(b=>{ if(b.dataset.full===w.choice){ b.classList.add('correct'); markChoice(b, true); } });
    if(session.kind!=='boss') session.review.push(w);
  } else {
    st.d++; st.hist=(st.hist+'D').slice(-5); kind='dk';
    btnEl.classList.add('wrong');
    document.querySelectorAll('#studyChoices .choice').forEach(b=>{ if(b.dataset.full===w.choice){ b.classList.add('correct'); markChoice(b, true); } });
    if(session.kind!=='boss') session.review.push(w);
  }
  let masteredNow=false, senseNow=false;
  if(isSense){
    // 意味ごとの成績は splitStats に、正誤回数だけ単語側にも反映（苦手リスト用）
    const ws = state.stats[w.idx] || blank();
    if(kind==='ok') ws.c++; else if(kind==='ng') ws.i++; else ws.d++;
    state.splitStats[w.key]=st; state.stats[w.idx]=ws;
    if(!st.mastered && st.hist.slice(-3)==='OOO'){ st.mastered=true; senseNow=true; }
    // すべての意味が定着したら、その単語を「定着」とみなす
    if(!ws.mastered && allSensesMastered(w.idx, w.n)){ ws.mastered=true; masteredNow=true; state.totalMastered++; gainExp+=30; }
  } else {
    if(!st.mastered && st.hist.slice(-3)==='OOO'){ st.mastered=true; masteredNow=true; state.totalMastered++; gainExp+=30; }
    state.stats[w.idx]=st;
  }
  const levelBefore = level();
  if(kind==='ok') session.combo = (session.combo||0)+1;
  else if((session.combo||0)>0 && state.game.items.shield>0){
    state.game.items.shield--;
    setTimeout(()=>toast('コンボシールドがコンボを守った！'), 150);
  } else session.combo = 0;
  session.maxCombo = Math.max(session.maxCombo||0, session.combo);
  state.game.comboBest = Math.max(state.game.comboBest, session.combo);
  const fever = session.combo >= 10;
  if(kind==='ok' && fever){ gainExp *= 2; gainCoin *= 2; }
  if(kind==='ok' && session.golden){ gainCoin *= 5; state.game.golden++; }
  let comboBonus = 0;
  if(kind==='ok' && session.combo>0 && session.combo%5===0) comboBonus = 10;
  if(session.kind==='boss'){
    if(kind==='ok'){
      let dmg = 8 + (session.combo>=5 ? 4 : 0) + (fever ? 8 : 0);
      const crit = Math.random() < 0.12;
      if(crit) dmg *= 2;
      if(session.bossShield){ dmg = Math.ceil(dmg/2); session.bossShield = false; }
      session.bossHp -= dmg;
      setTimeout(()=>{ toast((crit?'会心の一撃！ ':'')+dmg+'ダメージ！'); renderBossBar(); }, 120);
    } else {
      session.playerHp--;
      if(session.playerHp<=0 && state.game.items.revive>0){
        state.game.items.revive--; session.playerHp = 2;
        setTimeout(()=>toast('ボス復活の羽で復活した！'), 150);
      }
    }
  }
  gainExp = Math.round(gainExp * eventExpMult() * (boostActive() ? 2 : 1));
  gainCoin = Math.round(gainCoin * eventCoinMult());
  if(kind==='ok') addEventPoints(1);
  gainExp = boosted(gainExp, 'exp');
  gainCoin = boosted(gainCoin, 'coin') + comboBonus;
  state.exp+=gainExp; state.coins+=gainCoin;
  state.todayCount++; state.totalStudied++; session.answered++;
  if(session.kind==='boss' && session.bossHp>0 && session.playerHp>0 && session.answered%5===0){
    const enraged = session.bossHp <= (session.bossMaxHp||100)*0.3;
    const roll = Math.random();
    setTimeout(()=>{
      if(!session || session.kind!=='boss') return;
      if(roll < 0.34){
        const heal = enraged ? 18 : 12;
        session.bossHp = Math.min(session.bossMaxHp||100, session.bossHp + heal);
        toast('ボスのスキル「回復」！ HPが'+heal+'回復した');
      } else if(roll < 0.67){
        session.bossShield = true;
        toast('ボスのスキル「シールド」！ 次の攻撃ダメージ半減');
      } else {
        session.combo = 0;
        toast('ボスのスキル「威圧」！ コンボが途切れた');
        renderCombo();
      }
      const bar = document.getElementById('bossBar');
      if(bar){ bar.classList.remove('shake'); void bar.offsetWidth; bar.classList.add('shake'); }
      renderBossBar(); save();
    }, 650);
  }
  state.game.history[dayKey()] = (state.game.history[dayKey()]||0) + 1;
  trackMission('studied');
  if(kind==='ok') trackMission('correct');
  if(session.kind==='weak' || session.kind==='custom') trackMission('review');
  if(w.custom) trackMission('custom');
  if(masteredNow) trackMission('mastered');
  touchStreak(); checkDailyGoal();
  const levelAfter = level();
  if(levelAfter > levelBefore){
    const reward = 50*levelAfter;
    state.coins += reward;
    if(levelAfter % 5 === 0) state.tickets += 1;
    setTimeout(()=>{ toast('レベルアップ！ Lv.'+levelAfter+' ボーナス'+reward+'コイン'+(levelAfter%5===0?'＋チケット×1':'')); }, 300);
  }
  save();
  renderCombo(); renderBossBar();
  if(comboBonus) setTimeout(()=>toast(session.combo+'コンボ！ ボーナス'+comboBonus+'コイン'), 150);
  if(kind==='ok' && session.golden) setTimeout(()=>toast('ラッキー単語！ コイン5倍'), 150);
  if(kind==='ok') setTimeout(maybeDropChest, 700);
  checkNewTitles();
  if(masteredNow){
    toast('「'+w.w+'」が定着しました！');
  } else if(senseNow){
    toast('「'+w.w+'」の意味'+CIRC[w.k]+'が定着！');
  }
  if(session.card) return;   // カード式はスワイプ後にそのまま次の問題へ進む
  const cfg = { ok:{cls:'ok', icon:'i-check', text:'正解！'}, ng:{cls:'ng', icon:'i-x', text:'不正解…'}, dk:{cls:'ng', icon:'i-search', text:'わからない'} }[kind];
  const fb = document.getElementById('studyFeedback');
  fb.innerHTML = `<svg class="ic"><use href="#${cfg.icon}"/></svg>${cfg.text}`; fb.className = 'feedback '+cfg.cls;
  const ex = document.getElementById('explainBox');
  ex.innerHTML = `<div class="eword">${esc(w.w)}${w.custom?' <span class="dno mine">マイ単語</span>':''}</div>
    <div class="emean">${formatMeaning(w.choice)}</div>${w.note?`<div class="enote">${esc(w.note)}</div>`:''}`;
  ex.style.display = 'block';
  document.getElementById('studyNextBtn').style.display='flex';
  fb.scrollIntoView({ behavior:'smooth', block:'start' });
}

let lastSession = null;
function finishSession(){
  const s = session.stage;
  let unlocked = false;
  if(session.kind==='stage'){
    const cleared = stageMasteredCount(s) >= stageWords(s).length;
    if(cleared && state.unlockedStage===s && s<NUM_STAGES-1){ state.unlockedStage++; unlocked = true; }
  }
  trackMission('finish');
  document.getElementById('resultTitle').textContent = session.kind==='endless' ? '無限モード終了！' : session.kind==='clear' ? '全問正解！' : 'おつかれさま！';
  lastSession = { kind:session.kind, total:session.total, answered:session.answered, correct:session.correct, unlocked };
  pendingChests = Array.isArray(session.chests) ? session.chests : [];
  session = null; save();
  const acc = lastSession.answered ? Math.round(100*lastSession.correct/lastSession.answered) : 0;
  document.getElementById('resultStats').innerHTML =
    `<div class="rs"><b>${lastSession.correct} / ${lastSession.answered}</b><span class="small">正解</span></div>
     <div class="rs"><b>${acc}%</b><span class="small">正答率</span></div>
     <div class="rs"><b>${state.totalMastered}</b><span class="small">定着した単語</span></div>`;
  document.getElementById('resultNote').textContent = unlocked
    ? '新しいエリアが解放されました！'
    : (weakItems(state.splitMode).length ? '間違えた問題は「間違えた問題だけ」から復習できます。' : '間違えた問題はありません。この調子！');
  document.getElementById('resultWeak').disabled = weakItems(state.splitMode).length===0;
  renderResultChests();
  document.getElementById('resultModal').style.display = 'flex';
}
function closeResult(action){
  if(pendingChests.length){
    const rewards = applyChestRewards();
    toast('宝箱の中身を受け取った：'+rewards.map(c=>c.label).join('、'));
  }
  document.getElementById('resultModal').style.display = 'none';
  if(action==='retry' && lastSession){
    if(lastSession.kind==='boss') return startBoss();
    if(lastSession.kind==='custom') return startCustomSession();
    if(lastSession.kind==='weak') return startWeakSession();
    if(lastSession.kind==='endless') return startEndlessSession();
    if(lastSession.kind==='clear') return startClearSession();
    return startSession();
  }
  if(action==='weak') return startWeakSession();
  showScreen('home');
}


// ---- マイ単語（自分で追加する単語） ----
// IDは CUSTOM_BASE から採番し、削除しても再利用しない。
// 既存の単語番号（1〜2300）と学習記録のキーがずれないための設計。
let editingId = null;       // 編集中のマイ単語ID（新規追加は null）
let addMode = 'single';     // 'single' | 'bulk'
let dupConfirmed = false;   // 既存の単語と重なる場合の「それでも追加」確認済みフラグ

function renderMyWords(){
  const q = (document.getElementById('mySearch').value||'').trim().toLowerCase();
  const mastered = state.customWords.filter(c=>(state.stats[c.id]||{}).mastered).length;
  document.getElementById('myCount').textContent = state.customWords.length;
  document.getElementById('myMastered').textContent = '定着 '+mastered+'語';
  document.getElementById('myStudyBtn').disabled = state.customWords.length===0;
  const list = document.getElementById('myList');
  const rows = state.customWords
    .slice().sort((a,b)=>((b.createdAt||0)-(a.createdAt||0)) || (b.id-a.id))
    .filter(c=>!q || c.w.toLowerCase().includes(q) || c.full.toLowerCase().includes(q) || (c.note||'').toLowerCase().includes(q));
  if(state.customWords.length===0){
    list.innerHTML = `<div class="card emptybox">
      <div class="eic"><svg class="ic"><use href="#i-layers"/></svg></div>
      <div>まだ単語がありません。<br>授業や模試で出会った単語を追加してみよう。</div>
      <button class="btn" onclick="openWordModal()"><svg class="ic"><use href="#i-plus"/></svg>最初の単語を追加</button>
    </div>`;
    return;
  }
  if(rows.length===0){
    list.innerHTML = '<div class="card emptybox"><div>検索に合う単語がありません。</div></div>';
    return;
  }
  list.innerHTML = rows.map(c=>{
    const st = state.stats[c.id] || {};
    const bad = (st.i||0)+(st.d||0);
    return `<div class="myitem">
      <div class="mbody">
        <div class="mword">${esc(c.w)}${st.mastered?'<span class="mastered-ic"><svg class="ic"><use href="#i-gem"/></svg></span>':''}${bad?`<span class="badge" style="background:var(--coral-soft);color:var(--coral);font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;">${bad}回ミス</span>`:''}</div>
        <div class="mmean">${formatMeaning(c.full)}</div>
        ${c.note?`<div class="mnote">${esc(c.note)}</div>`:''}
      </div>
      <div class="mactions">
        <button onclick="openWordModal(${c.id})" aria-label="${esc(c.w)} を編集"><svg class="ic"><use href="#i-pencil"/></svg></button>
        <button class="del" onclick="deleteCustom(${c.id})" aria-label="${esc(c.w)} を削除"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>`;
  }).join('');
}

function setAddMode(mode){
  addMode = mode;
  document.querySelectorAll('#addModeSeg button').forEach(b=>{
    const on = b.dataset.addmode===mode;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
  });
  document.getElementById('singleFields').style.display = mode==='single' ? '' : 'none';
  document.getElementById('bulkFields').style.display = mode==='bulk' ? '' : 'none';
  document.getElementById('wordSaveBtn').textContent = editingId ? '保存する' : (mode==='bulk' ? 'まとめて追加' : '追加する');
  hideFormMsgs();
  if(mode==='bulk') updateBulkPreview();
}

// openWordModal() / openWordModal(id) 編集 / openWordModal(null, '検索語') 辞書から追加
function openWordModal(id, prefill){
  editingId = id || null;
  dupConfirmed = false;
  const c = editingId ? state.customWords.find(x=>x.id===editingId) : null;
  document.getElementById('wordModalTitle').textContent = c ? '単語を編集' : '単語を追加';
  document.getElementById('addModeSeg').style.display = c ? 'none' : '';
  document.getElementById('fWord').value = c ? c.w : '';
  document.getElementById('fMeaning').value = c ? c.full : '';
  document.getElementById('fNote').value = c ? (c.note||'') : '';
  document.getElementById('fBulk').value = '';
  if(!c && prefill){
    if(/[^\x00-\x7F]/.test(prefill)) document.getElementById('fMeaning').value = prefill;
    else document.getElementById('fWord').value = prefill;
  }
  setAddMode('single');
  document.getElementById('wordModal').style.display = 'flex';
  setTimeout(()=>document.getElementById(c || !prefill ? 'fWord' : 'fMeaning').focus(), 60);
}
function closeWordModal(){
  document.getElementById('wordModal').style.display = 'none';
  editingId = null;
}
function hideFormMsgs(){
  document.getElementById('formError').style.display = 'none';
  document.getElementById('formWarn').style.display = 'none';
}
function formError(msg){
  const e = document.getElementById('formError');
  e.textContent = msg; e.style.display = 'block';
  document.getElementById('formWarn').style.display = 'none';
}
function formWarn(msg){
  const e = document.getElementById('formWarn');
  e.textContent = msg; e.style.display = 'block';
  document.getElementById('formError').style.display = 'none';
}

function addCustomWord(w, full, note){
  const c = { id: state.nextCustomId++, w, full, note: note||'', createdAt: Date.now(), updatedAt: Date.now() };
  state.customWords.push(c);
  trackMission('custom');
  return c;
}
function afterCustomChange(){
  invalidateCaches();
  save();
  if(document.getElementById('screen-mywords').classList.contains('active')) renderMyWords();
  if(document.getElementById('screen-dict').classList.contains('active')) renderDict();
  if(document.getElementById('screen-home').classList.contains('active')) renderHome();
}

function saveWordForm(ev){
  ev.preventDefault();
  hideFormMsgs();
  if(addMode==='bulk' && !editingId) return saveBulk();

  const w = document.getElementById('fWord').value.trim();
  const full = document.getElementById('fMeaning').value.trim();
  const note = document.getElementById('fNote').value.trim();
  if(!w){ formError('英単語を入力してください。'); document.getElementById('fWord').focus(); return false; }
  if(!full){ formError('意味を入力してください。'); document.getElementById('fMeaning').focus(); return false; }

  const dupMine = state.customWords.find(c=>c.id!==editingId && c.w.toLowerCase()===w.toLowerCase());
  if(dupMine){ formError('「'+w+'」はすでにマイ単語にあります。そちらを編集してください。'); return false; }

  if(editingId){
    const c = state.customWords.find(x=>x.id===editingId);
    if(c){
      c.w = w; c.full = full; c.note = note; c.updatedAt = Date.now();
      delete _senseCache[c.id];
      // 学習中のセッションにも反映する
      if(session){
        [session.current, ...session.queue, ...session.review].forEach(it=>{
          if(it && it.idx===c.id){ it.w = w; it.note = note; if(it.k===null) it.choice = full; }
        });
      }
    }
    afterCustomChange();
    closeWordModal();
    toast('「'+w+'」を保存しました');
    return false;
  }

  const dupBuiltin = WORDS.findIndex(x=>x.w.toLowerCase()===w.toLowerCase());
  if(dupBuiltin>=0 && !dupConfirmed){
    dupConfirmed = true;
    formWarn('「'+w+'」は単語帳の No.'+(dupBuiltin+1)+' にもあります。別の意味として追加する場合は、もう一度「追加する」を押してください。');
    document.getElementById('wordSaveBtn').textContent = 'それでも追加する';
    return false;
  }
  addCustomWord(w, full, note);
  afterCustomChange();
  closeWordModal();
  toast('「'+w+'」をマイ単語に追加しました');
  return false;
}

// まとめて追加：1行1語。区切りはタブ / カンマ / 「 - 」/ コロン / 空白
function parseBulk(text){
  const rows = [], errors = [];
  text.split(/\r?\n/).forEach((line, i)=>{
    const t = line.trim();
    if(!t) return;
    let m = t.match(/^(.+?)\s*(?:\t| - | – | — |: |：|,|、)\s*(.+)$/);
    if(!m) m = t.match(/^(\S+)\s+(.+)$/);
    if(!m || !m[1].trim() || !m[2].trim()){ errors.push(i+1); return; }
    rows.push({ w:m[1].trim(), full:m[2].trim() });
  });
  return { rows, errors };
}
function updateBulkPreview(){
  const { rows, errors } = parseBulk(document.getElementById('fBulk').value);
  const el = document.getElementById('bulkPreview');
  if(!rows.length && !errors.length){ el.textContent = ''; return; }
  const mine = new Set(state.customWords.map(c=>c.w.toLowerCase()));
  const fresh = rows.filter(r=>!mine.has(r.w.toLowerCase())).length;
  el.textContent = rows.length+'語を読み取れました（新規 '+fresh+'語'
    + (rows.length-fresh ? '、登録済み '+(rows.length-fresh)+'語は飛ばします' : '')
    + (errors.length ? '、'+errors.join('・')+'行目は読み取れません' : '') + '）。';
}
function saveBulk(){
  const { rows, errors } = parseBulk(document.getElementById('fBulk').value);
  if(!rows.length){ formError('読み取れる行がありません。「単語　意味」の形で1行に1語ずつ書いてください。'); return false; }
  const mine = new Set(state.customWords.map(c=>c.w.toLowerCase()));
  let added = 0, skipped = 0;
  rows.forEach(r=>{
    if(mine.has(r.w.toLowerCase())){ skipped++; return; }
    mine.add(r.w.toLowerCase());
    addCustomWord(r.w.slice(0,80), r.full.slice(0,600), '');
    added++;
  });
  afterCustomChange();
  closeWordModal();
  toast(added+'語を追加しました' + (skipped ? '（登録済み '+skipped+'語は飛ばしました）' : '')
    + (errors.length ? '（読み取れない行 '+errors.length+'件）' : ''));
  return false;
}

function deleteCustom(id){
  const c = state.customWords.find(x=>x.id===id);
  if(!c) return;
  if(!confirm('「'+c.w+'」をマイ単語から削除しますか？\nこの単語の学習記録も消えます。')) return;
  state.customWords = state.customWords.filter(x=>x.id!==id);
  delete state.stats[id];
  Object.keys(state.splitStats).forEach(k=>{ if(k.startsWith(id+':')) delete state.splitStats[k]; });
  delete _senseCache[id];
  if(session){
    session.queue = session.queue.filter(it=>it.idx!==id);
    session.review = session.review.filter(it=>it.idx!==id);
    if(session.current && session.current.idx===id && document.getElementById('screen-study').classList.contains('active')){
      afterCustomChange(); toast('「'+c.w+'」を削除しました'); nextQuestion(); return;
    }
  }
  afterCustomChange();
  toast('「'+c.w+'」を削除しました');
}

// ---- 書き出し・読み込み・バックアップ ----
function downloadFile(name, text, type){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type||'application/json' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
}
function exportCustom(){
  if(!state.customWords.length){ toast('マイ単語がまだありません'); return; }
  downloadFile('word-odyssey-mywords.json', JSON.stringify({
    app:'Word Odyssey', kind:'mywords', version:1, exportedAt:new Date().toISOString(),
    customWords: state.customWords.map(c=>({ w:c.w, full:c.full, note:c.note||'' }))
  }, null, 2));
  toast('マイ単語を書き出しました');
}
function importCustom(input){
  const file = input.files && input.files[0];
  input.value = '';
  if(!file) return;
  file.text().then(text=>{
    let rows = null;
    try{
      const data = JSON.parse(text);
      const arr = Array.isArray(data) ? data : data.customWords;
      if(Array.isArray(arr)) rows = arr.map(r=>({ w:String(r.w||r.word||'').trim(), full:String(r.full||r.meaning||'').trim(), note:String(r.note||'').trim() }))
        .filter(r=>r.w && r.full);
    }catch(e){ /* JSONでなければテキストとして読む */ }
    if(!rows) rows = parseBulk(text).rows.map(r=>({ ...r, note:'' }));
    if(!rows.length){ toast('読み込める単語がありませんでした'); return; }
    const mine = new Set(state.customWords.map(c=>c.w.toLowerCase()));
    let added = 0, skipped = 0;
    rows.forEach(r=>{
      if(mine.has(r.w.toLowerCase())){ skipped++; return; }
      mine.add(r.w.toLowerCase());
      addCustomWord(r.w.slice(0,80), r.full.slice(0,600), (r.note||'').slice(0,600));
      added++;
    });
    afterCustomChange();
    toast(added+'語を読み込みました' + (skipped ? '（登録済み '+skipped+'語は飛ばしました）' : ''));
  }).catch(()=>toast('ファイルを読み込めませんでした'));
}
function exportBackup(){
  downloadFile('word-odyssey-backup.json', JSON.stringify({
    app:'Word Odyssey', kind:'backup', version:1, exportedAt:new Date().toISOString(), state
  }, null, 2));
  toast('バックアップを保存しました');
}
function importBackup(input){
  const file = input.files && input.files[0];
  input.value = '';
  if(!file) return;
  file.text().then(text=>{
    let data;
    try{ data = JSON.parse(text); }catch(e){ toast('バックアップファイルとして読み込めませんでした'); return; }
    const s = data && data.state ? data.state : data;
    if(!s || typeof s!=='object' || typeof s.stats!=='object' || !Array.isArray(s.customWords)){
      toast('バックアップファイルの形式が違います'); return;
    }
    if(!confirm('今の学習記録とマイ単語を、バックアップの内容で置き換えますか？')) return;
    state = Object.assign(defaultState(), s);
    session = null;
    // load() と同じ検証を通す
    localStorage.setItem('wordOdysseySave', JSON.stringify(state));
    load(); restoreSession(); invalidateCaches(); Object.keys(_senseCache).forEach(k=>delete _senseCache[k]);
    applyTheme(); showScreen('home');
    toast('バックアップから復元しました');
  }).catch(()=>toast('ファイルを読み込めませんでした'));
}


// ---- ミッション ----
const DAILY_MISSIONS = [
  { id:'login',    title:'ログインする',                 desc:'今日も冒険のはじまり',                 counter:'login',    goal:1,  reward:{ coins:50 } },
  { id:'study20',  title:'20語学習する',                 desc:'どのモードでもOK',                     counter:'studied',  goal:20, reward:{ coins:60 } },
  { id:'correct15',title:'15問正解する',                 desc:'正解を積み重ねよう',                   counter:'correct',  goal:15, reward:{ coins:60 } },
  { id:'review5',  title:'復習を5問解く',                desc:'「間違えた問題だけ」かマイ単語を解く', counter:'review',   goal:5,  reward:{ coins:80 } },
  { id:'custom5',  title:'マイ単語を5つ進める',          desc:'マイ単語を解くか、新しく追加する',     counter:'custom',   goal:5,  reward:{ coins:80 } },
  { id:'dict3',    title:'辞書で3語調べる',              desc:'気になった単語を引いてみよう',         counter:'dict',     goal:3,  reward:{ coins:40 } },
  { id:'finish1',  title:'セッションを1回完了する',      desc:'最後まで解き切ろう',                   counter:'finish',   goal:1,  reward:{ coins:80, tickets:1 } },
];
const WEEKLY_MISSIONS = [
  { id:'w-study300',   title:'300語学習する',        desc:'今週の積み重ね',           counter:'studied',  goal:300, reward:{ coins:300, tickets:1 } },
  { id:'w-correct200', title:'200問正解する',        desc:'正答率も意識してみよう',   counter:'correct',  goal:200, reward:{ coins:300 } },
  { id:'w-mastered10', title:'10語を定着させる',     desc:'3回連続正解で定着',        counter:'mastered', goal:10,  reward:{ coins:500, tickets:2 } },
  { id:'w-review50',   title:'復習を50問解く',       desc:'苦手を潰していこう',       counter:'review',   goal:50,  reward:{ coins:300 } },
  { id:'w-finish5',    title:'セッションを5回完了',  desc:'毎日少しずつでもOK',       counter:'finish',   goal:5,   reward:{ coins:300, tickets:1 } },
];
const DAILY_BONUS = { coins:200, tickets:2 };

function dayKey(d){ d = d || new Date(); return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate(); }
function weekKey(d){
  d = new Date(d || new Date()); d.setHours(0,0,0,0);
  d.setDate(d.getDate() - ((d.getDay()+6) % 7));   // 月曜始まり
  return dayKey(d);
}
function blankMissionPeriod(key){ return { key, counters:{}, claimed:[], dictQueries:[], bonusClaimed:false }; }
function ensureMissions(){
  if(!state.missions || typeof state.missions!=='object') state.missions = {};
  if(!state.missions.daily || state.missions.daily.key!==dayKey()){
    state.missions.daily = blankMissionPeriod(dayKey());
    state.missions.daily.counters.login = 1;
  }
  if(!state.missions.weekly || state.missions.weekly.key!==weekKey()){
    state.missions.weekly = blankMissionPeriod(weekKey());
  }
  ['daily','weekly'].forEach(k=>{
    const p = state.missions[k];
    if(!p.counters) p.counters = {};
    if(!Array.isArray(p.claimed)) p.claimed = [];
    if(!Array.isArray(p.dictQueries)) p.dictQueries = [];
  });
}
function trackMission(counter, n){
  if(!state) return;
  ensureMissions();
  n = n || 1;
  state.missions.daily.counters[counter] = (state.missions.daily.counters[counter]||0) + n;
  state.missions.weekly.counters[counter] = (state.missions.weekly.counters[counter]||0) + n;
}
function trackDictSearch(q){
  ensureMissions();
  const key = q.toLowerCase();
  if(state.missions.daily.dictQueries.includes(key)) return;
  state.missions.daily.dictQueries.push(key);
  trackMission('dict');
  save();
}
function missionProgress(def, period){
  return Math.min(period.counters[def.counter]||0, def.goal);
}
function claimableMissions(){
  ensureMissions();
  let n = 0;
  DAILY_MISSIONS.forEach(d=>{
    if(missionProgress(d, state.missions.daily)>=d.goal && !state.missions.daily.claimed.includes(d.id)) n++;
  });
  WEEKLY_MISSIONS.forEach(d=>{
    if(missionProgress(d, state.missions.weekly)>=d.goal && !state.missions.weekly.claimed.includes(d.id)) n++;
  });
  if(dailyBonusReady()) n++;
  return n;
}
function dailyBonusReady(){
  ensureMissions();
  return !state.missions.daily.bonusClaimed
    && DAILY_MISSIONS.every(d=>state.missions.daily.claimed.includes(d.id));
}
function rewardText(r){
  const parts = [];
  if(r.coins) parts.push(r.coins+'コイン');
  if(r.tickets) parts.push('ガチャチケット×'+r.tickets);
  return parts.join(' ＋ ');
}
function grantReward(r, boostType){
  if(r.coins) state.coins += boostType ? boosted(r.coins, boostType) : r.coins;
  if(r.tickets) state.tickets += r.tickets;
}
function claimMission(kind, id){
  ensureMissions();
  const defs = kind==='daily' ? DAILY_MISSIONS : WEEKLY_MISSIONS;
  const period = state.missions[kind];
  const def = defs.find(d=>d.id===id);
  if(!def || period.claimed.includes(id) || missionProgress(def, period)<def.goal) return;
  period.claimed.push(id);
  grantReward(def.reward, 'mission');
  save(); renderMissions(); renderGameSummary();
  toast('報酬を受け取りました：'+rewardText(def.reward));
}
function claimDailyBonus(){
  if(!dailyBonusReady()) return;
  state.missions.daily.bonusClaimed = true;
  grantReward(DAILY_BONUS, 'mission');
  save(); renderMissions(); renderGameSummary();
  toast('デイリーコンプリート！ '+rewardText(DAILY_BONUS));
}
function claimAllMissions(){
  ensureMissions();
  let coins = 0, tickets = 0, count = 0;
  [['daily',DAILY_MISSIONS],['weekly',WEEKLY_MISSIONS]].forEach(([kind,defs])=>{
    const period = state.missions[kind];
    defs.forEach(d=>{
      if(!period.claimed.includes(d.id) && missionProgress(d, period)>=d.goal){
        period.claimed.push(d.id);
        coins += d.reward.coins||0; tickets += d.reward.tickets||0; count++;
      }
    });
  });
  if(dailyBonusReady()){
    state.missions.daily.bonusClaimed = true;
    coins += DAILY_BONUS.coins; tickets += DAILY_BONUS.tickets; count++;
  }
  if(!count){ toast('受け取れる報酬はまだありません'); return; }
  grantReward({ coins, tickets }, 'mission');
  save(); renderMissions(); renderGameSummary();
  toast(count+'件の報酬を受け取りました：'+rewardText({ coins, tickets }));
}
function missionRow(def, period, kind){
  const prog = missionProgress(def, period);
  const done = prog>=def.goal;
  const claimed = period.claimed.includes(def.id);
  const pct = Math.round(100*prog/def.goal);
  return `<div class="mission${claimed?' claimed':''}">
    <div class="mbody">
      <div class="mtitle">${esc(def.title)}</div>
      <div class="small">${esc(def.desc)}</div>
      <div class="mbar"><span style="width:${pct}%"></span></div>
      <div class="small mprog">${prog} / ${def.goal}　報酬：${rewardText(def.reward)}</div>
    </div>
    ${claimed
      ? '<span class="claimed-badge"><svg class="ic"><use href="#i-check"/></svg>受取済み</span>'
      : `<button class="btn claim-btn" ${done?'':'disabled'} onclick="claimMission('${kind}','${def.id}')">${done?'受け取る':'進行中'}</button>`}
  </div>`;
}
function renderMissions(){
  ensureMissions();
  const d = state.missions.daily, w = state.missions.weekly;
  const dailyDone = DAILY_MISSIONS.filter(m=>d.claimed.includes(m.id)).length;
  document.getElementById('dailyMissionList').innerHTML =
    DAILY_MISSIONS.map(m=>missionRow(m, d, 'daily')).join('')
    + `<div class="mission bonus${d.bonusClaimed?' claimed':''}">
        <div class="mbody">
          <div class="mtitle">デイリーコンプリート</div>
          <div class="small">今日のミッションを全部受け取るともらえます（${dailyDone} / ${DAILY_MISSIONS.length}）</div>
          <div class="small mprog">報酬：${rewardText(DAILY_BONUS)}</div>
        </div>
        ${d.bonusClaimed
          ? '<span class="claimed-badge"><svg class="ic"><use href="#i-check"/></svg>受取済み</span>'
          : `<button class="btn claim-btn" ${dailyBonusReady()?'':'disabled'} onclick="claimDailyBonus()">受け取る</button>`}
      </div>`;
  document.getElementById('weeklyMissionList').innerHTML =
    WEEKLY_MISSIONS.map(m=>missionRow(m, w, 'weekly')).join('');
  document.getElementById('missionBalance').innerHTML =
    `<span class="chip"><svg class="ic coin"><use href="#i-coin"/></svg>${state.coins}</span>
     <span class="chip"><svg class="ic ticket-ic"><use href="#i-ticket"/></svg>${state.tickets}</span>`;
  document.getElementById('claimAllBtn').disabled = claimableMissions()===0;
}
function renderGameSummary(){
  ensureMissions();
  renderLoginBonus();
  const d = state.missions.daily;
  const done = DAILY_MISSIONS.filter(m=>missionProgress(m,d)>=m.goal).length;
  const claimable = claimableMissions();
  const mc = document.getElementById('homeMissionCount');
  if(mc) mc.textContent = '今日 '+done+' / '+DAILY_MISSIONS.length+' 達成';
  const badge = document.getElementById('missionBadge');
  if(badge){ badge.textContent = claimable; badge.style.display = claimable ? 'flex' : 'none'; }
  const navBadge = document.getElementById('navMissionBadge');
  if(navBadge){ navBadge.textContent = claimable; navBadge.style.display = claimable ? 'flex' : 'none'; }
  const gc = document.getElementById('homeGachaCount');
  if(gc) gc.textContent = 'チケット '+state.tickets+'枚';
}

// ---- お守りガチャ ----
const GACHA_COST = 150;          // 1回（コイン）
const GACHA_COST_10 = 1350;      // 10連（1回分お得）
const GACHA_RATES = [ ['SSR',2], ['SR',10], ['R',28], ['N',60] ];
const GACHA_RATES_LIMITED = [ ['SSR',0.5], ['SR',3], ['R',36.5], ['N',60] ];
const GACHA_PITY = 50;           // この回数でSSR確定
const DUP_COINS = { N:15, R:40, SR:120, SSR:400 };
const GACHA_ITEMS = [
  { id:'flag',       name:'小さな旗',       rarity:'N',   type:'flag',      color:'#ff8a73' },
  { id:'sign',       name:'木の看板',       rarity:'N',   type:'sign',      color:'#a9743f' },
  { id:'flower',     name:'花畑',           rarity:'N',   type:'flower',    color:'#f28bb4' },
  { id:'lantern',    name:'ランタン',       rarity:'N',   type:'lantern',   color:'#ffb44a' },
  { id:'shell',      name:'大きな貝殻',     rarity:'N',   type:'shell',     color:'#f6c9a0' },
  { id:'mushroom',   name:'きのこの家',     rarity:'N',   type:'mushroom',  color:'#e4573d' },
  { id:'boat',       name:'小舟',           rarity:'N',   type:'boat',      color:'#5b9bf0' },
  { id:'star-sand',  name:'星の砂',         rarity:'N',   type:'star',      color:'#ffd76a' },
  { id:'lighthouse', name:'灯台',           rarity:'R',   type:'lighthouse',color:'#e4573d' },
  { id:'balloon',    name:'熱気球',         rarity:'R',   type:'balloon',   color:'#7c6bd9' },
  { id:'fountain',   name:'噴水',           rarity:'R',   type:'fountain',  color:'#4fb3d9' },
  { id:'sakura',     name:'桜の木',         rarity:'R',   type:'tree',      color:'#f7a8c4' },
  { id:'bridge',     name:'石の橋',         rarity:'R',   type:'bridge',    color:'#9aa7ad' },
  { id:'telescope',  name:'望遠鏡',         rarity:'R',   type:'telescope', color:'#c98a2d' },
  { id:'aurora',     name:'オーロラの欠片', rarity:'R',   type:'aurora',    color:'#3fd9a4' },
  { id:'rainbow',    name:'虹のアーチ',     rarity:'SR',  type:'rainbow',   color:'#ff8a73' },
  { id:'crystal',    name:'水晶の塔',       rarity:'SR',  type:'crystal',   color:'#7fd4f2' },
  { id:'airship',    name:'空飛ぶ船',       rarity:'SR',   type:'airship',   color:'#c98a2d' },
  { id:'gold-tree',  name:'黄金の木',       rarity:'SR',   type:'tree',      color:'#f2b04e' },
  { id:'moon-gate',  name:'月の門',         rarity:'SR',   type:'moongate',  color:'#8fa8e8' },
  { id:'dragon',     name:'竜の像',         rarity:'SR',   type:'dragon',    color:'#3fa66b' },
  { id:'sky-castle', name:'天空の城',       rarity:'SSR', type:'castle',    color:'#f2b04e' },
  { id:'galaxy',     name:'銀河の橋',       rarity:'SSR', type:'galaxy',    color:'#7c6bd9' },
  { id:'world-tree', name:'世界樹',         rarity:'SSR', type:'worldtree', color:'#2c8354' },
  // 期間限定（イベント週ごとに1種だけ排出）
  { id:'snow-crystal', name:'クリスマスツリー', rarity:'SR',  type:'tree',      color:'#2e9e6b', limited:0 },
  { id:'fireworks',    name:'花火',         rarity:'SR',  type:'star',      color:'#ff6b9d', limited:1 },
  { id:'pumpkin',      name:'かぼちゃランタン', rarity:'R', type:'lantern', color:'#f28c28', limited:2 },
  { id:'comet',        name:'桜吹雪',       rarity:'SSR', type:'sakura',    color:'#f7a8c4', limited:3 },
  // 季節ピックアップの新規お守り（各季節SSR・SR・Rの3種）
  { id:'snowman',      name:'雪だるま',       rarity:'SSR', type:'crystal',   color:'#dff3ff', limited:'christmas' },
  { id:'wreath',       name:'クリスマスリース', rarity:'R',  type:'flower',    color:'#2e9e6b', limited:'christmas' },
  { id:'sakura-mochi', name:'桜餅',           rarity:'SR',  type:'flower',    color:'#f9c6d8', limited:'spring' },
  { id:'hanami-dango', name:'花見団子',       rarity:'R',   type:'star',      color:'#f7a8c4', limited:'spring' },
  { id:'wind-bell',    name:'風鈴',           rarity:'SSR', type:'lantern',   color:'#7fd4f2', limited:'summer' },
  { id:'shaved-ice',   name:'かき氷',         rarity:'R',   type:'crystal',   color:'#ff8fab', limited:'summer' },
  { id:'autumn-leaves',name:'紅葉',           rarity:'SSR', type:'tree',      color:'#e4573d', limited:'autumn' },
  { id:'moon-dango',   name:'月見団子',       rarity:'SR',  type:'star',      color:'#f6e3b4', limited:'autumn' },
  { id:'first-sunrise',name:'初日の出',       rarity:'SSR', type:'sunrise',   color:'#e4573d', limited:'newyear' },
  { id:'kadomatsu',    name:'門松',           rarity:'SR',  type:'kadomatsu', color:'#2e9e6b', limited:'newyear' },
  { id:'kagamimochi',  name:'鏡餅',           rarity:'R',   type:'kagamimochi',color:'#fff6ea', limited:'newyear' },
];
const SEASONAL_PICKUPS = {
  christmas:['snowman','snow-crystal','wreath'],
  newyear:['first-sunrise','kadomatsu','kagamimochi'],
  winter:['snowman','snow-crystal','wreath'],
  spring:['comet','sakura-mochi','hanami-dango'],
  summer:['wind-bell','fireworks','shaved-ice'],
  autumn:['autumn-leaves','moon-dango','pumpkin'],
};
function gachaItem(id){ return GACHA_ITEMS.find(i=>i.id===id); }
function ownedCount(id){ return (state.gacha.counts||{})[id] || 0; }
function collectionCount(){ return GACHA_ITEMS.filter(i=>ownedCount(i.id)>0).length; }

// お守りのSVG（64×64の座標系）
function decoShapes(item){
  const c = item.color;
  switch(item.type){
    case 'flag': return `<rect x="28" y="8" width="4" height="48" rx="2" fill="#7a5230"/><path d="M32 10 L54 17 L32 26 Z" fill="${c}"/><ellipse cx="30" cy="58" rx="14" ry="4" fill="#57b87f"/>`;
    case 'sign': return `<rect x="29" y="26" width="6" height="30" fill="#7a5230"/><rect x="12" y="12" width="40" height="20" rx="4" fill="${c}"/><path d="M20 22h24" stroke="#fff3e0" stroke-width="4" stroke-linecap="round"/>`;
    case 'flower': return `<ellipse cx="32" cy="52" rx="24" ry="8" fill="#57b87f"/>` + [[20,44],[32,38],[44,44],[26,50],[40,50]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="6" fill="${c}"/><circle cx="${x}" cy="${y}" r="2.4" fill="#fff3c4"/>`).join('');
    case 'lantern': return `<path d="M32 6v8" stroke="#7a5230" stroke-width="3"/><rect x="20" y="14" width="24" height="32" rx="9" fill="${c}"/><rect x="26" y="20" width="12" height="20" rx="6" fill="#fff3c4"/><rect x="24" y="46" width="16" height="5" rx="2" fill="#7a5230"/>`;
    case 'shell': return `<path d="M32 10 C50 16 56 34 50 50 L14 50 C8 34 14 16 32 10 Z" fill="${c}"/><path d="M32 14v32M20 20l6 26M44 20l-6 26" stroke="#e0a878" stroke-width="3" fill="none"/>`;
    case 'mushroom': return `<path d="M8 30 C12 12 52 12 56 30 C40 36 24 36 8 30 Z" fill="${c}"/><circle cx="24" cy="22" r="4" fill="#fff"/><circle cx="40" cy="19" r="3" fill="#fff"/><rect x="22" y="32" width="20" height="22" rx="4" fill="#fff3e0"/><rect x="28" y="40" width="8" height="14" rx="3" fill="#7a5230"/>`;
    case 'boat': return `<path d="M32 8 L32 38 L50 38 Z" fill="#ffffff"/><path d="M29 16 L29 38 L16 38 Z" fill="${c}"/><path d="M10 42 L54 42 L47 54 L17 54 Z" fill="#a9743f"/>`;
    case 'star': return `<path d="M32 8 L39 25 L57 26 L43 37 L48 55 L32 45 L16 55 L21 37 L7 26 L25 25 Z" fill="${c}" stroke="#e8a13a" stroke-width="2" stroke-linejoin="round"/>`;
    case 'lighthouse': return `<path d="M24 56 L28 22 L36 22 L40 56 Z" fill="#ffffff"/><path d="M26.5 38 L37.5 38 L38.5 46 L25.5 46 Z" fill="${c}"/><rect x="25" y="12" width="14" height="11" rx="2" fill="#ffd76a"/><path d="M23 12 L32 4 L41 12 Z" fill="${c}"/><path d="M12 16 L23 18 M52 16 L41 18" stroke="#ffe98a" stroke-width="3" stroke-linecap="round"/>`;
    case 'balloon': return `<path d="M32 6 C46 6 54 16 54 27 C54 39 42 46 32 46 C22 46 10 39 10 27 C10 16 18 6 32 6 Z" fill="${c}"/><path d="M32 6 C38 14 38 38 32 46 C26 38 26 14 32 6 Z" fill="#ffffff" opacity=".55"/><path d="M24 44 L27 52 M40 44 L37 52" stroke="#7a5230" stroke-width="2.4"/><rect x="25" y="52" width="14" height="9" rx="2" fill="#a9743f"/>`;
    case 'fountain': return `<path d="M32 12 C26 22 24 28 24 34 M32 12 C38 22 40 28 40 34 M32 10v24" stroke="${c}" stroke-width="3.4" fill="none" stroke-linecap="round"/><ellipse cx="32" cy="46" rx="24" ry="8" fill="${c}"/><ellipse cx="32" cy="43" rx="24" ry="8" fill="#bde6f5"/><rect x="28" y="34" width="8" height="10" fill="#9aa7ad"/>`;
    case 'tree': return `<rect x="29" y="38" width="6" height="18" rx="2" fill="#7a5230"/><circle cx="32" cy="24" r="17" fill="${c}"/><circle cx="19" cy="33" r="11" fill="${c}" opacity=".8"/><circle cx="45" cy="33" r="11" fill="${c}" opacity=".8"/>`;
    case 'bridge': return `<path d="M6 48 C20 30 44 30 58 48 L58 56 L6 56 Z" fill="${c}"/><path d="M20 56 C22 44 42 44 44 56 Z" fill="#4fb3d9"/><path d="M10 44 C22 30 42 30 54 44" stroke="#7c8a90" stroke-width="4" fill="none"/>`;
    case 'telescope': return `<path d="M14 14 L44 34 L38 42 L10 24 Z" fill="${c}"/><rect x="42" y="30" width="10" height="12" rx="3" transform="rotate(34 47 36)" fill="#7a5230"/><path d="M30 40 L20 58 M34 42 L40 58" stroke="#7a5230" stroke-width="4" stroke-linecap="round"/>`;
    case 'aurora': return `<path d="M8 44 C20 18 34 40 44 16 C50 6 58 10 56 20 C50 42 30 30 18 50 Z" fill="${c}" opacity=".75"/><path d="M14 52 C26 32 38 48 48 30" stroke="#7fd4f2" stroke-width="5" fill="none" stroke-linecap="round" opacity=".7"/>`;
    case 'rainbow': return `<path d="M10 54 A22 22 0 0 1 54 54" stroke="#ff8a73" stroke-width="7" fill="none"/><path d="M17 54 A15 15 0 0 1 47 54" stroke="#ffd76a" stroke-width="7" fill="none"/><path d="M24 54 A8 8 0 0 1 40 54" stroke="#57b87f" stroke-width="7" fill="none"/><ellipse cx="12" cy="55" rx="10" ry="5" fill="#fff"/><ellipse cx="52" cy="55" rx="10" ry="5" fill="#fff"/>`;
    case 'crystal': return `<path d="M32 6 L44 26 L38 56 L26 56 L20 26 Z" fill="${c}"/><path d="M32 6 L32 56 M20 26 L44 26" stroke="#ffffff" stroke-width="2.4" opacity=".7"/><path d="M14 34 L20 26 L24 56 L16 56 Z" fill="${c}" opacity=".65"/>`;
    case 'airship': return `<ellipse cx="32" cy="24" rx="24" ry="13" fill="${c}"/><path d="M14 18 C22 26 42 26 50 18" stroke="#fff3e0" stroke-width="4" fill="none"/><path d="M24 36 L27 44 M40 36 L37 44" stroke="#7a5230" stroke-width="2.4"/><rect x="22" y="44" width="20" height="9" rx="3" fill="#a9743f"/>`;
    case 'moongate': return `<path d="M44 8 A24 24 0 1 0 44 56 A19 19 0 1 1 44 8 Z" fill="${c}"/><path d="M46 22 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 Z" fill="#ffd76a"/>`;
    case 'dragon': return `<path d="M14 52 C10 34 22 26 30 30 C26 20 34 10 46 10 L42 20 C50 24 52 34 46 42 L54 52 L40 52 C36 44 24 44 20 52 Z" fill="${c}"/><circle cx="42" cy="17" r="2.6" fill="#fff"/><path d="M28 30 L18 16 L34 22 Z" fill="${c}" opacity=".65"/>`;
    case 'castle': return `<rect x="22" y="28" width="20" height="28" fill="#eef2f5"/><rect x="10" y="36" width="13" height="20" fill="#dfe8ee"/><rect x="41" y="36" width="13" height="20" fill="#dfe8ee"/><path d="M20 30 L32 14 L44 30 Z" fill="${c}"/><path d="M8 38 L16 26 L24 38 Z M40 38 L48 26 L56 38 Z" fill="${c}"/><rect x="28" y="42" width="8" height="14" rx="3" fill="#7a5230"/><path d="M32 14v-6l9 3-9 3" fill="#e4573d"/>`;
    case 'galaxy': return `<path d="M6 50 C22 30 42 30 58 50" stroke="${c}" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M14 38 l1.6 4 4 1.6 -4 1.6 L14 49 l-1.6-3.8 -4-1.6 4-1.6 Z M46 18 l2 5 5 2 -5 2 -2 5 -2-5 -5-2 5-2 Z M30 10 l1.4 3.4 3.4 1.4 -3.4 1.4 L30 19.6 l-1.4-3.4 -3.4-1.4 3.4-1.4 Z" fill="#ffd76a"/><circle cx="24" cy="26" r="2.4" fill="#fff"/><circle cx="52" cy="38" r="2.4" fill="#fff"/>`;
    case 'worldtree': return `<path d="M29 56 C30 44 28 38 22 32 M35 56 C34 44 36 38 42 32 M32 56 V34" stroke="#7a5230" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="32" cy="20" r="16" fill="${c}"/><circle cx="17" cy="28" r="10" fill="#3fa66b"/><circle cx="47" cy="28" r="10" fill="#3fa66b"/><circle cx="26" cy="16" r="2.6" fill="#ffd76a"/><circle cx="40" cy="24" r="2.6" fill="#ffd76a"/><circle cx="33" cy="30" r="2.2" fill="#ffd76a"/>`;
    case 'sunrise': return `<path d="M32 10v6M14 18l4 4M50 18l-4 4M8 34h7M49 34h7" stroke="#f2b04e" stroke-width="3.4" stroke-linecap="round"/><path d="M16 42 A16 16 0 0 1 48 42 Z" fill="${c}"/><path d="M6 48 C14 44 20 52 28 48 C36 44 42 52 58 48" stroke="#3a7ca5" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M10 56 C18 52 24 60 32 56 C40 52 46 60 54 56" stroke="#7fd4f2" stroke-width="3.4" fill="none" stroke-linecap="round"/>`;
    case 'kadomatsu': return `<path d="M20 14 L26 44 M32 8 L32 44 M44 14 L38 44" stroke="#57b87f" stroke-width="7" stroke-linecap="round"/><path d="M20 14 L26 44 M32 8 L32 44 M44 14 L38 44" stroke="#2e9e6b" stroke-width="3" stroke-linecap="round"/><circle cx="18" cy="34" r="4" fill="#e4573d"/><circle cx="46" cy="34" r="4" fill="#e4573d"/><circle cx="32" cy="40" r="4" fill="#f2b04e"/><rect x="18" y="44" width="28" height="12" rx="3" fill="#c9a35c"/><path d="M18 50h28" stroke="#8a6d2f" stroke-width="2.4"/>`;
    case 'kagamimochi': return `<circle cx="32" cy="14" r="6" fill="#f28c28"/><path d="M32 8 C36 4 40 4 43 6 C40 10 36 11 32 8Z" fill="#2e9e6b"/><ellipse cx="32" cy="30" rx="15" ry="9" fill="${c}" stroke="#e8dcc8" stroke-width="2"/><ellipse cx="32" cy="44" rx="21" ry="11" fill="${c}" stroke="#e8dcc8" stroke-width="2"/><rect x="14" y="54" width="36" height="5" rx="2" fill="#a9743f"/>`;
    default: return `<circle cx="32" cy="32" r="18" fill="${c}"/>`;
  }
}
function decoSVG(item, cls){
  return `<svg class="${cls||'deco-svg'}" viewBox="0 0 64 64" aria-hidden="true">${decoShapes(item)}</svg>`;
}

function rollRarity(forceSR){
  const table = forceSR ? [['SSR',17],['SR',83]]
    : (typeof gachaBanner==='function' && gachaBanner()==='limited' ? GACHA_RATES_LIMITED : GACHA_RATES);
  let r = Math.random()*100;
  for(const [rarity, rate] of table){ if(r < rate) return rarity; r -= rate; }
  return table[table.length-1][0];
}
// 期間限定ピックアップ：限定お守り＋週替わりのSR/SSRが排出率アップ
function seasonalGacha(){
  const now = new Date(); const m = now.getMonth()+1; const d = now.getDate();
  if(m===12 && d<=25) return { key:'christmas', name:'クリスマスガチャ', limitedId:'snow-crystal' };
  if((m===12 && d>=26) || (m===1 && d<=15)) return { key:'newyear', name:'正月限定ガチャ', limitedId:'kadomatsu' };
  if(m<=2) return { key:'winter', name:'冬のお守りガチャ', limitedId:'snow-crystal' };
  if(m<=5) return { key:'spring', name:'春のお守りガチャ', limitedId:'comet' };
  if(m<=8) return { key:'summer', name:'夏祭りガチャ', limitedId:'fireworks' };
  return { key:'autumn', name:'秋のお守りガチャ', limitedId:'pumpkin' };
}
function pickupItems(){
  return SEASONAL_PICKUPS[seasonalGacha().key].map(id=>gachaItem(id));
}
function gachaBanner(){ return state.game.gachaBanner==='permanent' ? 'permanent' : 'limited'; }
function setGachaBanner(b){ state.game.gachaBanner = b; save(); renderGacha(); }
function availableItems(){
  if(gachaBanner()==='permanent') return GACHA_ITEMS.filter(i=>i.limited===undefined);
  // 期間限定は排出対象を絞る：季節ピックアップ3種＋週替わりのR1種・N4種の計8種
  const ev = currentEvent();
  const pick = (rarity, n) => {
    const list = GACHA_ITEMS.filter(i=>i.rarity===rarity && i.limited===undefined);
    const start = Math.abs(ev.weekNum) % list.length;
    return Array.from({length:n}, (_,k)=>list[(start+k)%list.length]);
  };
  return [...pickupItems(), ...pick('R',1), ...pick('N',4)];
}
function pullOnce(forceSR){
  let rarity;
  if(state.gacha.pity + 1 >= GACHA_PITY) rarity = 'SSR';
  else rarity = rollRarity(forceSR);
  const pool = availableItems().filter(i=>i.rarity===rarity);
  const pickup = gachaBanner()==='limited' ? pool.filter(i=>pickupItems().some(p=>p.id===i.id)) : [];
  const item = (pickup.length && Math.random()<0.5)
    ? pickup[Math.floor(Math.random()*pickup.length)]
    : pool[Math.floor(Math.random()*pool.length)];
  const isNew = ownedCount(item.id)===0;
  state.gacha.counts[item.id] = ownedCount(item.id) + 1;
  state.gacha.totalPulls++;
  state.gacha.pity = rarity==='SSR' ? 0 : state.gacha.pity + 1;
  const shiny = Math.random() < 0.005;
  const shinyNew = shiny && !state.game.shiny[item.id];
  if(shiny) state.game.shiny[item.id] = true;
  let dupCoins = 0, dupMaterial = false;
  if(!isNew){
    if(charmLevel(item.id) >= CHARM_MAX_LEVEL){ dupCoins = DUP_COINS[rarity]; state.coins += dupCoins; }
    else dupMaterial = true;
  }
  return { item, isNew, dupCoins, dupMaterial, shiny, shinyNew };
}
function gachaCost(count){
  const ticketsUsed = Math.min(state.tickets, count);
  const rest = count - ticketsUsed;
  let coins = count===10
    ? Math.round(GACHA_COST_10 * rest/10)
    : rest * GACHA_COST;
  coins = Math.floor(coins * (1 - effectTotals().gacha/100));
  return { ticketsUsed, coins };
}
function doGacha(count){
  const cost = gachaCost(count);
  if(state.coins < cost.coins){
    toast('コインが足りません（あと'+(cost.coins-state.coins)+'コイン）。ミッションで集めよう');
    return;
  }
  state.tickets -= cost.ticketsUsed;
  state.coins -= cost.coins;
  const results = [];
  for(let i=0;i<count;i++){
    const forceSR = count===10 && i===count-1
      && !results.some(r=>r.item.rarity==='SR' || r.item.rarity==='SSR');
    results.push(pullOnce(forceSR));
  }
  save();
  renderGacha(); renderGameSummary();
  checkNewTitles();
  showGachaResults(results, count);
}
let pendingGachaResults = null, gachaFxTimer = null;
function showGachaResults(results, count){
  pendingGachaResults = { results, count };
  const best = results.some(r=>r.item.rarity==='SSR') ? 'ssr'
    : results.some(r=>r.item.rarity==='SR') ? 'sr'
    : results.some(r=>r.item.rarity==='R') ? 'r' : 'n';
  const fx = document.getElementById('screen-gachafx');
  fx.className = 'screen gacha-fx fx-'+best+(count>1 ? ' fx-ten' : ' fx-single');
  document.getElementById('gachaFxOrbs').innerHTML = count>1
    ? Array.from({length:count}, (_,i)=>
        `<span class="fx-orb-mini" style="--a:${i*360/count}deg; animation-delay:${i*70}ms"></span>`).join('')
    : '';
  document.getElementById('gachaFxText').textContent =
    (count>1 ? count+'連ガチャ！ ' : '') +
    (best==='ssr' ? 'なにかすごいものが…' : best==='sr' ? '光が強くなってきた…' : 'お守りが集まってくる…');
  showScreen('gachafx', { noHistory:true });
  clearTimeout(gachaFxTimer);
  const base = count>1 ? 1900 : 1100;
  gachaFxTimer = setTimeout(revealGachaResults, best==='ssr' ? base+700 : base);
}
function revealGachaResults(){
  if(!pendingGachaResults) return;
  clearTimeout(gachaFxTimer);
  const { results, count } = pendingGachaResults;
  pendingGachaResults = null;
  if(count>1){ startGachaReveal(results, count); return; }
  if(results.some(r=>r.item.rarity==='SSR' || r.item.rarity==='SR')) confetti();
  showGachaResultCards(results, count);
}
let revealQueue = null;
function pullCardHTML(r, i){
  return `<div class="pullcard rarity-${r.item.rarity.toLowerCase()}${r.shiny?' shiny':''}" style="animation-delay:${(i||0)*110}ms">
      ${r.isNew ? '<span class="new-badge">NEW</span>' : ''}
      ${r.shiny ? '<span class="shiny-badge">色違い！</span>' : ''}
      <span class="rarity-label">${r.item.rarity}</span>
      ${decoSVG(r.item)}
      <span class="pull-name">${esc(r.item.name)}</span>
      ${r.dupCoins ? `<span class="pull-dup">+${r.dupCoins}コイン</span>` : ''}
      ${r.dupMaterial ? '<span class="pull-dup">育成素材+1</span>' : ''}
    </div>`;
}
function startGachaReveal(results, count){
  revealQueue = { results, count, index:0 };
  showScreen('gachareveal', { noHistory:true });
  renderGachaReveal();
}
function renderGachaReveal(){
  const { results, count, index } = revealQueue;
  const r = results[index];
  document.getElementById('gachaRevealTitle').textContent = '開封中';
  document.getElementById('screen-gachareveal').className =
    'screen active reveal-' + r.item.rarity.toLowerCase() + (r.shiny ? ' reveal-shiny' : '');
  document.getElementById('gachaRevealSub').textContent = (index+1)+' / '+count+'個目';
  const box = document.getElementById('gachaRevealCard');
  box.className = 'pullcards single reveal-single';
  box.innerHTML = pullCardHTML(r, 0);
  document.getElementById('gachaRevealDots').innerHTML =
    results.map((x,i)=>'<span class="reveal-dot'+(i<index?' done':i===index?' now':'')+'"></span>').join('');
  document.getElementById('gachaRevealNext').textContent =
    index+1>=count ? '結果を見る' : '次へ';
  if(r.item.rarity==='SSR' || r.item.rarity==='SR') confetti();
}
function nextGachaReveal(){
  if(!revealQueue) return;
  if(revealQueue.index+1 >= revealQueue.count){ skipGachaReveal(); return; }
  revealQueue.index++;
  renderGachaReveal();
}
function skipGachaReveal(){
  if(!revealQueue) return;
  const { results, count } = revealQueue;
  revealQueue = null;
  showGachaResultCards(results, count);
}
function showGachaResultCards(results, count){
  const box = document.getElementById('gachaResultCards');
  box.className = 'pullcards' + (count===1 ? ' single' : '');
  box.innerHTML = results.map((r,i)=>pullCardHTML(r,i)).join('');
  const best = 'ガチャ結果';
  document.getElementById('gachaResultTitle').textContent = best;
  document.getElementById('gachaResultSub').textContent =
    count===1 ? '1回引いた結果' : count+'連の結果';
  document.getElementById('gachaAgainBtn').onclick = ()=>doGacha(count);
  showScreen('gacharesult', { noHistory:true });
}
function closeGachaResult(){
  showScreen('gacha');
}
function toggleEquip(id){
  if(ownedCount(id)===0) return;
  const list = state.equippedDecos;
  const at = list.indexOf(id);
  if(at>=0) list.splice(at,1);
  else {
    if(list.length>=3){ toast('装備できるのは3つまで。どれかを外してね'); return; }
    list.push(id);
  }
  save(); renderGacha();
  toast(at>=0 ? '装備を外しました' : '装備しました');
}
function renderGacha(){
  renderEquippedBar();
  const banner = gachaBanner();
  document.querySelectorAll('#gachaSeg button').forEach(b=>{
    const on = b.dataset.banner===banner;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
  });
  document.getElementById('pickupBanner').style.display = banner==='limited' ? '' : 'none';
  const season = seasonalGacha();
  document.getElementById('gachaBannerTitle').textContent =
    banner==='limited' ? season.name : '恒常お守りガチャ';
  document.querySelector('.gacha-banner').className =
    'gacha-banner ' + (banner==='limited' ? 'banner-'+season.key : 'banner-permanent');
  document.getElementById('gachaRates').innerHTML =
    (banner==='limited' ? GACHA_RATES_LIMITED : GACHA_RATES)
      .map(([r,v])=>`<span class="rate ${r.toLowerCase()}">${r} ${v}%</span>`).join('');
  document.getElementById('gachaBannerSub').textContent =
    banner==='limited' ? '排出対象は8種だけ。限定お守りとピックアップが狙いやすい'
                       : '通常のお守り全24種。天井は期間限定と共通';
  const ev = currentEvent();
  const fmt = d => (d.getMonth()+1)+'/'+d.getDate();
  document.getElementById('pickupBanner').innerHTML =
    '<div class="pickup-title">'+seasonalGacha().name+' ピックアップ</div>'
    + '<div class="pickup-items">'
    + pickupItems().map(i=>'<span class="pickup-item rarity-'+i.rarity.toLowerCase()+'">'
        + decoSVG(i) + '<span>'+esc(i.name)+'</span><span class="rarity-label">'+i.rarity+'</span>'
        + (i.limited!==undefined ? '<span class="limited-badge">限定</span>' : '') + '</span>').join('')
    + '</div><div class="small">季節限定の新規お守り3種がピックアップ対象。この季節だけ手に入ります。</div>';
  const fxBox = document.getElementById('effectSummary');
  if(fxBox){
    const t = effectTotals();
    const chips = Object.keys(EFFECT_DEFS).filter(k=>t[k]>0)
      .map(k=>`<span class="fx-chip">${EFFECT_DEFS[k].label} <b>+${t[k]}%</b></span>`).join('');
    fxBox.innerHTML = chips || '<span class="small">効果なし（お守りをタップして装備）</span>';
  }
  renderMilestones();
  document.getElementById('gachaBalance').innerHTML =
    `<span class="chip"><svg class="ic coin"><use href="#i-coin"/></svg>${state.coins}</span>
     <span class="chip"><svg class="ic ticket-ic"><use href="#i-ticket"/></svg>${state.tickets}</span>`;
  const c1 = gachaCost(1), c10 = gachaCost(10);
  const costText = c => (c.ticketsUsed ? 'チケット×'+c.ticketsUsed : '')
    + (c.ticketsUsed && c.coins ? ' ＋ ' : '') + (c.coins ? c.coins+'コイン' : '');
  document.getElementById('gacha1Btn').innerHTML =
    `<svg class="ic"><use href="#i-spark"/></svg>1回引く<span class="btn-sub">${costText(c1)}</span>`;
  document.getElementById('gacha10Btn').innerHTML =
    `<svg class="ic"><use href="#i-spark"/></svg>10連<span class="btn-sub">${costText(c10)}・SR以上確定</span>`;
  document.getElementById('gacha1Btn').disabled = state.coins < c1.coins;
  document.getElementById('gacha10Btn').disabled = state.coins < c10.coins;
  const freeBtn = document.getElementById('freeGachaBtn');
  freeBtn.disabled = !freeGachaAvailable();
  freeBtn.innerHTML = freeGachaAvailable()
    ? '<svg class="ic"><use href="#i-gift"/></svg>デイリー無料ガチャ（1回）'
    : 'デイリー無料ガチャ（今日は引き済み）';
  document.getElementById('gachaPity').textContent =
    'あと'+(GACHA_PITY - state.gacha.pity)+'回でSSR確定（累計'+state.gacha.totalPulls+'回）';
  document.getElementById('collectionCount').textContent =
    collectionCount()+' / '+GACHA_ITEMS.length+' 種類';
  const order = { SSR:0, SR:1, R:2, N:3 };
  const items = GACHA_ITEMS.slice().sort((a,b)=>order[a.rarity]-order[b.rarity]);
  document.getElementById('collectionGrid').innerHTML = items.map(item=>{
    const n = ownedCount(item.id);
    const equipped = state.equippedDecos.includes(item.id);
    return `<button class="collect-card rarity-${item.rarity.toLowerCase()}${n?'':' locked'}${equipped?' equipped':''}${state.game.shiny[item.id]?' shiny':''}"
        onclick="openItemDetail('${item.id}')"
        aria-label="${esc(item.name)}${n?'（'+n+'個）':'（未所持）'}">
      <span class="rarity-label">${item.rarity}</span>
      ${n ? decoSVG(item) : '<span class="locked-mark">?</span>'}
      <span class="collect-name">${n ? esc(item.name) : '？？？'}</span>
      ${n>1 ? `<span class="collect-num">×${n}</span>` : ''}
      ${n && charmLevel(item.id)>1 ? `<span class="collect-lv">Lv.${charmLevel(item.id)}</span>` : ''}
      ${equipped ? '<span class="equipped-badge">装備中</span>' : ''}
      ${item.limited!==undefined ? '<span class="limited-badge collect-limited">限定</span>' : ''}
      ${state.game.shiny[item.id] ? '<span class="shiny-badge collect-shiny">色違い</span>' : ''}
    </button>`;
  }).join('');
}


// ---- ログインボーナス（7日サイクルのスタンプカード） ----
const LOGIN_BONUS = [
  { coins:100 },
  { tickets:1 },
  { coins:150 },
  { tickets:1 },
  { coins:200 },
  { tickets:2 },
  { coins:300, tickets:2 },
];
function ensureLoginBonus(){
  if(!state.loginBonus || typeof state.loginBonus!=='object')
    state.loginBonus = { lastClaim:'', totalDays:0, streak:0 };
  if(!(state.loginBonus.totalDays>=0)) state.loginBonus.totalDays = 0;
  if(!(state.loginBonus.streak>=0)) state.loginBonus.streak = 0;
}
function loginBonusPending(){
  ensureLoginBonus();
  return state.loginBonus.lastClaim !== dayKey();
}
// 次に受け取るのが何日目か（0始まり）
function loginBonusDayIndex(){
  ensureLoginBonus();
  const claimedToday = !loginBonusPending();
  const n = claimedToday ? state.loginBonus.totalDays - 1 : state.loginBonus.totalDays;
  return ((n % 7) + 7) % 7;
}
function claimLoginBonus(){
  if(!loginBonusPending()) return false;
  const lb = state.loginBonus;
  const yesterday = dayKey(new Date(Date.now() - 86400000));
  lb.streak = lb.lastClaim === yesterday ? lb.streak + 1 : 1;
  const reward = LOGIN_BONUS[lb.totalDays % 7];
  lb.totalDays++;
  lb.lastClaim = dayKey();
  grantReward(reward, 'login');
  save();
  renderLoginBonus(); renderGameSummary();
  if(document.getElementById('screen-missions').classList.contains('active')) renderMissions();
  toast('ログインボーナス：'+rewardText(reward)+'（'+lb.streak+'日連続）');
  return true;
}
function stampCardHTML(){
  ensureLoginBonus();
  const todayIdx = loginBonusDayIndex();
  const pending = loginBonusPending();
  return '<div class="stamp-grid">' + LOGIN_BONUS.map((r,i)=>{
    const claimed = i < todayIdx || (i===todayIdx && !pending);
    const isToday = i===todayIdx && pending;
    const icon = r.tickets && !r.coins ? 'i-ticket' : 'i-coin';
    return `<div class="stamp${claimed?' claimed':''}${isToday?' today':''}${i===6?' last':''}">
      <span class="stamp-day">${i+1}日目</span>
      <svg class="ic stamp-ic"><use href="#${icon}"/></svg>
      <span class="stamp-reward">${r.coins&&r.tickets ? r.coins+'コイン＋チケット×'+r.tickets : r.coins ? r.coins+'コイン' : 'チケット×'+r.tickets}</span>
      ${claimed ? '<span class="stamp-mark"><svg class="ic"><use href="#i-check"/></svg></span>' : ''}
    </div>`;
  }).join('') + '</div>';
}
function renderLoginBonus(){
  ensureLoginBonus();
  const lb = state.loginBonus;
  const pending = loginBonusPending();
  document.getElementById('loginStampCard').innerHTML = stampCardHTML();
  document.getElementById('loginBonusInfo').textContent =
    lb.streak>0 ? lb.streak+'日連続ログイン中（累計'+lb.totalDays+'日）' : '毎日開くと報酬がもらえます';
  const btn = document.getElementById('loginClaimBtn');
  btn.disabled = !pending;
  btn.innerHTML = pending
    ? '<svg class="ic"><use href="#i-gift"/></svg>今日のボーナスを受け取る'
    : '<svg class="ic"><use href="#i-check"/></svg>今日は受け取り済み';
  // ミッション画面のカード
  const mCard = document.getElementById('missionLoginCard');
  if(mCard){
    mCard.innerHTML = stampCardHTML();
    document.getElementById('missionLoginInfo').textContent =
      lb.streak>0 ? lb.streak+'日連続・累計'+lb.totalDays+'日' : '毎日もらえます';
    const mBtn = document.getElementById('missionLoginBtn');
    mBtn.disabled = !pending;
    mBtn.textContent = pending ? '受け取る' : '受取済み';
  }
  // ホームのバナー
  const banner = document.getElementById('loginBanner');
  if(banner) banner.style.display = pending ? 'flex' : 'none';
}
function openLoginBonus(){
  renderLoginBonus();
  document.getElementById('loginModal').style.display = 'flex';
}
function closeLoginBonus(){
  document.getElementById('loginModal').style.display = 'none';
}


// ---- お守りの効果 ----
const EFFECT_DEFS = {
  exp:     { label:'EXPアップ',            desc:'学習で得るEXP' },
  coin:    { label:'コインアップ',         desc:'正解で得るコイン' },
  mission: { label:'ミッション報酬アップ', desc:'ミッション報酬のコイン' },
  login:   { label:'ログインボーナスアップ', desc:'ログインボーナスのコイン' },
  gacha:   { label:'ガチャ割引',           desc:'ガチャのコイン消費' },
};
const EFFECT_RATE = { N:3, R:5, SR:8, SSR:12 };   // レアリティごとの効果量（%）
const ITEM_FX = {
  'flag':'coin', 'sign':'exp', 'flower':'mission', 'lantern':'exp',
  'shell':'coin', 'mushroom':'mission', 'boat':'gacha', 'star-sand':'exp',
  'lighthouse':'gacha', 'balloon':'exp', 'fountain':'mission', 'sakura':'login',
  'bridge':'coin', 'telescope':'exp', 'aurora':'login',
  'rainbow':'mission', 'crystal':'exp', 'airship':'gacha', 'gold-tree':'coin',
  'moon-gate':'login', 'dragon':'exp',
  'sky-castle':'mission', 'galaxy':'exp', 'world-tree':'login',
  'snow-crystal':'exp', 'fireworks':'coin', 'pumpkin':'mission', 'comet':'login',
};
const ITEM_LORE = {
  'flag':'冒険のはじまりに立てる旗。風向きが分かるので、コインの集まりも良くなる。',
  'sign':'道しるべの看板。進む方向がはっきりして、経験が身につきやすい。',
  'flower':'島のあちこちに咲く花畑。ミッションを終えたあとの景色が格別。',
  'lantern':'夜の学習を照らすランタン。集中力が続く。',
  'shell':'波の音が聞こえる大きな貝殻。売ると意外と高く売れる。',
  'mushroom':'誰かが住んでいるらしい、きのこの家。お礼に報酬を弾んでくれる。',
  'boat':'次の島へ渡る小舟。ガチャの島までの船賃が安くなる。',
  'star-sand':'星降る谷で拾った砂。きらきらして、覚えたことが定着しやすい。',
  'lighthouse':'遠くの船を導く灯台。ガチャ船の入港料が割引になる。',
  'balloon':'空から島を見渡せる熱気球。視野が広がって学習が進む。',
  'fountain':'願いが叶うという噴水。ミッションの報酬が増える。',
  'sakura':'春に満開になる桜。毎日のログインが楽しみになる。',
  'bridge':'島と島をつなぐ石の橋。商人が来るようになりコインが集まる。',
  'telescope':'星空をのぞく望遠鏡。遠くの単語まで見通せる。',
  'aurora':'世界の果てで拾ったオーロラの欠片。朝の光がきれいに見える。',
  'rainbow':'雨上がりにかかる虹のアーチ。くぐると良いことがある。',
  'crystal':'光を集める水晶の塔。頭の中が澄んでいく。',
  'airship':'空を旅する船。ガチャまでの移動費がぐっと安くなる。',
  'gold-tree':'黄金の葉をつける木。落ち葉まで金色で、コインが増える。',
  'moon-gate':'満月の夜にだけ開く門。毎日の始まりに加護がある。',
  'dragon':'島を守る竜の像。見ているだけでやる気が出る。',
  'sky-castle':'雲の上に浮かぶ城。ミッションの報酬が豪華になる。',
  'galaxy':'銀河を渡る橋。宇宙規模の経験が得られる。',
  'world-tree':'世界の中心に立つ大樹。毎日のログインに大きな加護。',
  'snow-crystal':'EXPアップ祭りの期間限定。溶けない雪の結晶で、頭が冴える。',
  'fireworks':'コイン祭りの期間限定。夜空に咲く大輪の花火。',
  'pumpkin':'宝箱祭りの期間限定。いたずら好きなランタン。',
  'comet':'ボス祭りの期間限定。願いを乗せて流れる彗星。',
};
function itemEffect(item){ return ITEM_FX[item.id] || 'exp'; }
function effectTotals(){
  const totals = { exp:0, coin:0, mission:0, login:0, gacha:0 };
  (state.equippedDecos||[]).forEach(id=>{
    const item = gachaItem(id);
    if(item) totals[itemEffect(item)] += charmEffectPct(item) + (state.game.shiny[id] ? 2 : 0);
  });
  totals.gacha = Math.min(totals.gacha, 30);   // 割引は最大30%
  return totals;
}
function boosted(amount, type){
  const pct = effectTotals()[type] || 0;
  return Math.round(amount * (1 + pct/100));
}
function effectSummaryText(){
  const t = effectTotals();
  const parts = Object.keys(EFFECT_DEFS)
    .filter(k=>t[k]>0)
    .map(k=>EFFECT_DEFS[k].label+' +'+t[k]+'%');
  return parts.length ? parts.join('　') : 'なし（お守りをタップして装備）';
}

// ---- コレクション報酬 ----
const COLLECTION_MILESTONES = [
  { n:6,  reward:{ coins:300 } },
  { n:12, reward:{ tickets:2 } },
  { n:18, reward:{ coins:800, tickets:2 } },
  { n:24, reward:{ coins:2000, tickets:5 } },
  { n:28, reward:{ coins:3000, tickets:5 } },
];
function claimMilestone(n){
  const m = COLLECTION_MILESTONES.find(x=>x.n===n);
  if(!m || collectionCount()<n || state.gacha.milestonesClaimed.includes(n)) return;
  state.gacha.milestonesClaimed.push(n);
  grantReward(m.reward);
  save(); renderGacha(); renderGameSummary();
  toast('コレクション'+n+'種達成！ '+rewardText(m.reward));
}
function renderMilestones(){
  const box = document.getElementById('milestoneRow');
  if(!box) return;
  const count = collectionCount();
  box.innerHTML = COLLECTION_MILESTONES.map(m=>{
    const claimed = state.gacha.milestonesClaimed.includes(m.n);
    const ready = count>=m.n && !claimed;
    return `<button class="milestone${claimed?' claimed':''}${ready?' ready':''}" ${ready?'':'disabled'}
        onclick="claimMilestone(${m.n})">
      <span class="ms-n">${m.n}種</span>
      <span class="ms-reward">${claimed ? '受取済み' : rewardText(m.reward)}</span>
    </button>`;
  }).join('');
}

// ---- お守りの詳細（図鑑） ----
let detailItemId = null;
function openItemDetail(id){
  const item = gachaItem(id);
  if(!item) return;
  detailItemId = id;
  const n = ownedCount(id);
  const equipped = state.equippedDecos.includes(id);
  const fx = itemEffect(item);
  document.getElementById('itemDetailBody').innerHTML = `
    <div class="item-art rarity-${item.rarity.toLowerCase()}">
      <span class="rarity-label">${item.rarity}</span>
      ${n ? decoSVG(item) : '<span class="locked-mark">?</span>'}
    </div>
    <h2>${n ? esc(item.name) : '？？？'}</h2>
    <div class="item-effect">
      <svg class="ic"><use href="#i-spark"/></svg>
      ${EFFECT_DEFS[fx].label} +${charmEffectPct(item)}%
      <span class="small">（${EFFECT_DEFS[fx].desc}）</span>
    </div>
    <p class="small item-lore">${n ? esc(ITEM_LORE[id]||'') : 'まだ手に入れていないお守り。ガチャで当てよう。'}</p>
    <div class="small">所持：${n}個${n>1?'（ダブり'+(n-1)+'個は育成に使えます）':''}</div>
    ${state.game.shiny[id] ? '<div class="item-level shiny-text">色違い個体！ 効果+2%のボーナス付き</div>' : ''}
    ${n ? `<div class="item-level">育成レベル <b>Lv.${charmLevel(id)}</b> ${'★'.repeat(charmLevel(id))}${'☆'.repeat(CHARM_MAX_LEVEL-charmLevel(id))}
      ${charmLevel(id)<CHARM_MAX_LEVEL ? `<span class="small">次のレベルで効果 +${charmEffectPct(item, charmLevel(id)+1)}%</span>` : '<span class="small">最大レベル！</span>'}</div>` : ''}
`;
  const btn = document.getElementById('itemEquipBtn');
  btn.disabled = n===0;
  btn.innerHTML = equipped
    ? '<svg class="ic"><use href="#i-x"/></svg>装備を外す'
    : '<svg class="ic"><use href="#i-check"/></svg>装備する（最大3つ）';
  btn.onclick = ()=>{ toggleEquip(id); openItemDetail(id); };
  const growBtn = document.getElementById('itemGrowBtn');
  const canGrow = n>1 && charmLevel(id)<CHARM_MAX_LEVEL;
  growBtn.style.display = n ? '' : 'none';
  growBtn.disabled = !canGrow;
  growBtn.innerHTML = charmLevel(id)>=CHARM_MAX_LEVEL
    ? '育成MAX'
    : '<svg class="ic"><use href="#i-spark"/></svg>ダブり1個で育成（Lv.'+charmLevel(id)+' → Lv.'+(charmLevel(id)+1)+'）';
  growBtn.onclick = ()=>growCharm(id);
  document.getElementById('itemModal').style.display = 'flex';
}
function closeItemDetail(){
  document.getElementById('itemModal').style.display = 'none';
}




// ---- セッションの保存・復元（閉じても続きから） ----
function serializeSession(){
  if(!session) return null;
  return {
    kind: session.kind, stage: session.stage, round: session.round,
    queue: session.queue, review: session.review, current: session.current || null,
    total: session.kind==='endless' ? 0 : session.total, answered: session.answered, correct: session.correct,
    split: !!session.split, weak: !!session.weak, card: !!session.card,
    combo: session.combo||0, maxCombo: session.maxCombo||0,
    bossHp: session.bossHp, bossMaxHp: session.bossMaxHp, bossLv: session.bossLv, bossShield: !!session.bossShield, playerHp: session.playerHp, golden: !!session.golden,
    answeredCurrent: !!session.answeredCurrent, chests: session.chests || [],
  };
}
function validSessionItem(it){
  if(!it || typeof it.idx!=='number' || !it.w) return false;
  if(it.idx >= CUSTOM_BASE) return state.customWords.some(c=>c.id===it.idx);
  return it.idx >= 0 && it.idx < WORDS.length;
}
function restoreSession(){
  session = null;
  const s = state.savedSession;
  if(!s || !Array.isArray(s.queue)) return;
  const queue = s.queue.filter(validSessionItem);
  const review = (s.review||[]).filter(validSessionItem);
  let current = validSessionItem(s.current) ? s.current : null;
  let round = s.round || 1;
  // 回答済みの問題で閉じていたら、次の問題へ進める（二重カウント防止）
  if(!current || s.answeredCurrent){
    if(queue.length===0 && review.length>0 && (s.kind==='clear' || round<5)){
      round++; queue.push(...review); review.length = 0;
    }
    current = queue.shift() || null;
    if(!current){ state.savedSession = null; return; }
  }
  session = {
    kind: s.kind || 'stage', stage: s.stage||0, round,
    queue, review, current,
    total: s.kind==='endless' ? Infinity : (s.total || (queue.length + (s.answered||0) + 1)),
    answered: s.answered||0, correct: s.correct||0,
    split: !!s.split, weak: !!s.weak, card: !!s.card,
    combo: s.combo||0, maxCombo: s.maxCombo||0,
    bossHp: s.bossHp, bossMaxHp: s.bossMaxHp||100, bossLv: s.bossLv||1, bossShield: !!s.bossShield, playerHp: s.playerHp, golden: !!s.golden,
    answeredCurrent: false, snap: null, chests: Array.isArray(s.chests) ? s.chests : [],
  };
  save();
}


// ---- ゲーム性（コンボ / フィーバー / 宝箱 / ボス / 実績 / 連続日数） ----
function ensureGame(){
  if(!state.game || typeof state.game!=='object') state.game = {};
  const g = state.game;
  if(!g.streak || typeof g.streak!=='object') g.streak = { last:'', days:0, best:0, rewarded:[] };
  if(!Array.isArray(g.streak.rewarded)) g.streak.rewarded = [];
  if(!(g.comboBest>=0)) g.comboBest = 0;
  if(!g.bossWins || typeof g.bossWins!=='object') g.bossWins = {};
  if(!Array.isArray(g.achievementsClaimed)) g.achievementsClaimed = [];
  if(!(g.chests>=0)) g.chests = 0;
  if(!(g.golden>=0)) g.golden = 0;
  if(!g.goalRewardDate) g.goalRewardDate = '';
}
function bossWinTotal(){
  return Object.values(state.game.bossWins).reduce((a,b)=>a+(b||0),0);
}
const ACHIEVEMENTS = [
  { id:'study100',   name:'はじめの一歩',     desc:'累計100語学習',        get:()=>state.totalStudied, goal:100,  coins:100 },
  { id:'study500',   name:'冒険者',           desc:'累計500語学習',        get:()=>state.totalStudied, goal:500,  coins:300 },
  { id:'study1000',  name:'単語ハンター',     desc:'累計1000語学習',       get:()=>state.totalStudied, goal:1000, coins:500, tickets:1 },
  { id:'study3000',  name:'伝説の旅人',       desc:'累計3000語学習',       get:()=>state.totalStudied, goal:3000, coins:1000, tickets:2 },
  { id:'master50',   name:'定着の芽',         desc:'50語定着',             get:()=>state.totalMastered, goal:50,   coins:200 },
  { id:'master200',  name:'言葉の庭師',       desc:'200語定着',            get:()=>state.totalMastered, goal:200,  coins:500, tickets:1 },
  { id:'master500',  name:'語彙の守護者',     desc:'500語定着',            get:()=>state.totalMastered, goal:500,  coins:1000, tickets:2 },
  { id:'master1000', name:'千の言葉',         desc:'1000語定着',           get:()=>state.totalMastered, goal:1000, coins:2000, tickets:3 },
  { id:'streak3',    name:'三日坊主卒業',     desc:'3日連続で学習',        get:()=>state.game.streak.best, goal:3,  coins:150 },
  { id:'streak7',    name:'一週間の習慣',     desc:'7日連続で学習',        get:()=>state.game.streak.best, goal:7,  coins:400, tickets:1 },
  { id:'streak14',   name:'二週間の旅',       desc:'14日連続で学習',       get:()=>state.game.streak.best, goal:14, coins:800, tickets:1 },
  { id:'streak30',   name:'一ヶ月の冒険',     desc:'30日連続で学習',       get:()=>state.game.streak.best, goal:30, coins:1500, tickets:3 },
  { id:'combo10',    name:'フィーバー！',     desc:'10コンボ達成',         get:()=>state.game.comboBest, goal:10, coins:200 },
  { id:'combo20',    name:'止まらない',       desc:'20コンボ達成',         get:()=>state.game.comboBest, goal:20, coins:500, tickets:1 },
  { id:'combo30',    name:'無双',             desc:'30コンボ達成',         get:()=>state.game.comboBest, goal:30, coins:1000, tickets:2 },
  { id:'boss1',      name:'ボス討伐',         desc:'ボスに1回勝つ',        get:()=>bossWinTotal(), goal:1,  coins:300 },
  { id:'boss5',      name:'ボスキラー',       desc:'ボスに5回勝つ',        get:()=>bossWinTotal(), goal:5,  coins:800, tickets:1 },
  { id:'boss10',     name:'魔王の天敵',       desc:'ボスに10回勝つ',       get:()=>bossWinTotal(), goal:10, coins:1500, tickets:2 },
  { id:'collect12',  name:'お守りコレクター', desc:'お守りを12種集める',   get:()=>collectionCount(), goal:12, coins:500 },
  { id:'collect24',  name:'コレクターの頂',   desc:'お守りを24種集める',   get:()=>collectionCount(), goal:24, coins:2000, tickets:5 },
  { id:'collect28',  name:'コンプリート',     desc:'お守りを全39種集める', get:()=>collectionCount(), goal:39, coins:3000, tickets:5 },
  { id:'chest10',    name:'トレジャーハンター', desc:'宝箱を10個開ける',   get:()=>state.game.chests, goal:10, coins:500, tickets:1 },
];
function achievementState(a){
  if(state.game.achievementsClaimed.includes(a.id)) return 'claimed';
  return a.get() >= a.goal ? 'claimable' : 'locked';
}
function claimableAchievements(){
  return ACHIEVEMENTS.filter(a=>achievementState(a)==='claimable').length;
}
function renderAchievements(){
  const el = document.getElementById('achievementList');
  if(!el) return;
  el.innerHTML = ACHIEVEMENTS.map(a=>{
    const st = achievementState(a);
    const cur = Math.min(a.get(), a.goal);
    const reward = a.coins+'コイン' + (a.tickets ? '＋チケット×'+a.tickets : '');
    const btn = st==='claimable'
      ? `<button class="btn ach-claim" onclick="claimAchievement('${a.id}')">受け取る</button>`
      : st==='claimed' ? '<span class="ach-done">受取済み</span>' : `<span class="small">${cur} / ${a.goal}</span>`;
    return `<div class="ach-row${st==='locked'?' locked':''}">
      <span class="ach-ic"><svg class="ic"><use href="#i-trophy"/></svg></span>
      <span class="ach-text"><b>${a.name}</b><span class="small">${a.desc}｜報酬 ${reward}</span>
      <span class="ach-bar"><span style="width:${Math.round(100*cur/a.goal)}%"></span></span></span>
      ${btn}
    </div>`;
  }).join('');
  const badge = document.getElementById('achBadge');
  if(badge){
    const n = claimableAchievements();
    badge.textContent = n; badge.style.display = n ? '' : 'none';
  }
}
function claimAchievement(id){
  const a = ACHIEVEMENTS.find(x=>x.id===id);
  if(!a || achievementState(a)!=='claimable') return;
  state.game.achievementsClaimed.push(id);
  state.coins += a.coins;
  if(a.tickets) state.tickets += a.tickets;
  save(); renderAchievements(); confetti();
  toast('実績「'+a.name+'」達成！ '+a.coins+'コイン'+(a.tickets?'＋チケット×'+a.tickets:''));
}

// 紙吹雪
function confetti(){
  if(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#2e9e6b','#f2b134','#e4572e','#4a90d9','#9b5de5','#f15bb5'];
  const wrap = document.createElement('div');
  wrap.className = 'confetti-wrap'; wrap.setAttribute('aria-hidden','true');
  for(let i=0;i<40;i++){
    const p = document.createElement('span');
    p.style.left = Math.random()*100+'%';
    p.style.background = colors[i%colors.length];
    p.style.animationDelay = (Math.random()*0.4)+'s';
    p.style.transform = 'rotate('+(Math.random()*360)+'deg)';
    wrap.appendChild(p);
  }
  document.body.appendChild(wrap);
  setTimeout(()=>wrap.remove(), 2600);
}

// 連続学習日数とデイリーゴール
function touchStreak(){
  const g = state.game, today = dayKey();
  if(g.streak.last === today) return;
  const y = new Date(); y.setDate(y.getDate()-1);
  if(g.streak.last === dayKey(y)){
    g.streak.days = g.streak.days + 1;
  } else if(g.streak.last && g.items && g.items.freeze>0){
    // 空いた日数ぶんフリーズがあれば連続記録を守る
    const last = new Date(g.streak.last.replace(/-/g,'/'));
    const gap = Math.round((new Date(dayKey().replace(/-/g,'/')) - last)/86400000) - 1;
    if(gap>0 && g.items.freeze>=gap){
      g.items.freeze -= gap;
      g.streak.days = g.streak.days + 1;
      setTimeout(()=>toast('ストリークフリーズで連続記録を守った！'), 600);
    } else g.streak.days = 1;
  } else g.streak.days = 1;
  g.streak.last = today;
  g.streak.best = Math.max(g.streak.best, g.streak.days);
  const milestones = { 3:100, 7:300, 14:600, 30:1200, 50:2000, 100:4000 };
  const reward = milestones[g.streak.days];
  if(reward && !g.streak.rewarded.includes(g.streak.days)){
    g.streak.rewarded.push(g.streak.days);
    state.coins += reward;
    setTimeout(()=>{ toast(g.streak.days+'日連続学習！ ボーナス'+reward+'コイン'); }, 600);
  }
}
function checkDailyGoal(){
  const g = state.game;
  if(state.todayCount >= DAILY_GOAL && g.goalRewardDate !== dayKey()){
    g.goalRewardDate = dayKey();
    state.coins += 100;
    setTimeout(()=>{ toast('今日の目標達成！ +100コイン'); }, 900);
  }
}

// 宝箱ドロップ（学習中は溜めておき、結果画面で開ける）
let pendingChests = [];
function maybeDropChest(){
  if(!session) return;
  if(state.game.chestGuaranteed) state.game.chestGuaranteed = false;
  else if(Math.random() >= eventChestRate()) return;
  const roll = Math.random();
  const chest = roll < 0.2 ? { tickets:1, label:'ガチャチケット×1' }
    : roll < 0.35 ? { exp:50, label:'50 EXP' }
    : { coins: 30 + Math.floor(Math.random()*13)*10, label:'' };
  if(chest.coins) chest.label = chest.coins+'コイン';
  if(!Array.isArray(session.chests)) session.chests = [];
  session.chests.push(chest);
  renderChestChip(false);
  flyChestToChip();
  save();
}
function flyChestToChip(){
  const chip = document.getElementById('chestChip');
  const card = document.getElementById('swipeCard');
  if(!chip || !card || !document.body.animate || matchMedia('(prefers-reduced-motion: reduce)').matches){
    renderChestChip(true); return;
  }
  const from = card.getBoundingClientRect();
  const to = chip.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'chest-fly';
  el.innerHTML = '<svg viewBox="0 0 64 64"><path d="M8 30a24 14 0 0 1 48 0Z" fill="#a9713a"/><rect x="8" y="30" width="48" height="26" rx="4" fill="#8a5a2b"/><rect x="8" y="38" width="48" height="5" fill="#f2b134"/><rect x="28" y="34" width="8" height="12" rx="2" fill="#f2b134"/></svg>';
  el.style.left = (from.left + from.width/2 - 22) + 'px';
  el.style.top = (from.top + from.height/2 - 22) + 'px';
  document.body.appendChild(el);
  const dx = to.left + to.width/2 - (from.left + from.width/2);
  const dy = to.top + to.height/2 - (from.top + from.height/2);
  const anim = el.animate([
    { transform:'translate(0,0) scale(.6) rotate(-6deg)', opacity:0 },
    { transform:'translate(0,-26px) scale(1.05) rotate(3deg)', opacity:1, offset:.28 },
    { transform:`translate(${dx*.75}px, ${dy+34}px) scale(.8) rotate(-3deg)`, opacity:1, offset:.72 },
    { transform:`translate(${dx}px, ${dy}px) scale(.32) rotate(0deg)`, opacity:.9 },
  ], { duration:780, easing:'cubic-bezier(.3,.7,.3,1)' });
  anim.onfinish = ()=>{ el.remove(); renderChestChip(true); };
}
function renderChestChip(pop){
  const chip = document.getElementById('chestChip');
  if(!chip) return;
  const n = session && Array.isArray(session.chests) ? session.chests.length : 0;
  chip.style.display = n ? 'inline-flex' : 'none';
  chip.textContent = '宝箱 ×'+n;
  if(pop && n){
    chip.classList.remove('pop'); void chip.offsetWidth; chip.classList.add('pop');
  }
}
function renderResultChests(){
  const box = document.getElementById('resultChests');
  const visual = document.getElementById('resultChestVisual');
  visual.classList.remove('opening','opened');
  document.getElementById('resultChestRewards').innerHTML = '';
  const btn = document.getElementById('resultChestBtn');
  if(!pendingChests.length){ box.style.display = 'none'; return; }
  box.style.display = 'block';
  document.getElementById('resultChestText').textContent =
    '宝箱を'+pendingChests.length+'個見つけた！';
  btn.style.display = '';
  btn.disabled = false;
  btn.textContent = '宝箱を開ける（×'+pendingChests.length+'）';
}
function applyChestRewards(){
  const rewards = pendingChests;
  pendingChests = [];
  rewards.forEach(c=>{
    if(c.coins) state.coins += c.coins;
    if(c.tickets) state.tickets += c.tickets;
    if(c.exp) state.exp += c.exp;
    state.game.chests++;
  });
  save();
  return rewards;
}
function openResultChests(){
  if(!pendingChests.length) return;
  const btn = document.getElementById('resultChestBtn');
  const visual = document.getElementById('resultChestVisual');
  btn.disabled = true;
  btn.textContent = '開けている…';
  visual.classList.add('opening');
  setTimeout(()=>{
    const rewards = applyChestRewards();
    visual.classList.remove('opening');
    visual.classList.add('opened');
    confetti();
    document.getElementById('resultChestText').textContent = '宝箱の中身';
    document.getElementById('resultChestRewards').innerHTML =
      rewards.map(c=>`<span class="chest-reward">${esc(c.label)}</span>`).join('');
    btn.style.display = 'none';
    renderGameSummary();
  }, 950);
}

// ボスバトル
function bossName(stage){
  return AREA_NAMES[stage%AREA_NAMES.length]+'のボス';
}
function startBoss(){
  const s = state.activeStage;
  const split = !!state.splitMode;
  const items = buildItems(stageWords(s), split);
  const bossLv = Math.min(6, 1 + (state.game.bossWins[s]||0));
  const bossMaxHp = 100 + (bossLv-1)*20;
  session = { kind:'boss', stage:s, round:1, queue: shuffle(items.slice()).slice(0,30),
    review:[], total:30, answered:0, correct:0, split, card: state.answerMode==='card',
    combo:0, maxCombo:0, bossHp:bossMaxHp, bossMaxHp, bossLv, bossShield:false, playerHp:3 };
  showScreen('study');
  toast(bossName(s)+' Lv.'+bossLv+'が現れた！ 正解で攻撃、間違えると反撃される');
  nextQuestion();
}
function renderBossBar(){
  const bar = document.getElementById('bossBar');
  if(!bar) return;
  if(!session || session.kind!=='boss'){ bar.style.display = 'none'; return; }
  bar.style.display = '';
  const maxHp = session.bossMaxHp || 100;
  const enraged = session.bossHp > 0 && session.bossHp <= maxHp*0.3;
  document.getElementById('bossName').textContent = bossName(session.stage)+' Lv.'+(session.bossLv||1);
  document.getElementById('bossHpFill').style.width = Math.max(0, session.bossHp/maxHp*100)+'%';
  document.getElementById('bossHpText').textContent = 'HP '+Math.max(0, session.bossHp)+' / '+maxHp;
  bar.classList.toggle('enraged', enraged);
  const untilSkill = 5 - (session.answered % 5);
  document.getElementById('bossState').textContent =
    (enraged ? '怒り状態（回復量アップ）　' : '') +
    (session.bossShield ? 'シールド展開中（次の攻撃ダメージ半減）　' : '') +
    '次のボススキルまであと'+untilSkill+'問';
  document.getElementById('playerHearts').textContent =
    '♥'.repeat(Math.max(0, session.playerHp)) + '♡'.repeat(Math.max(0, 3-session.playerHp));
}
function finishBoss(won){
  const s = session.stage;
  let rewardText = '';
  let rank = 'C';
  if(won){
    rank = session.playerHp>=3 ? 'S' : session.playerHp===2 ? 'A' : 'B';
    state.game.bossWins[s] = (state.game.bossWins[s]||0) + 1;
    const base = rank==='S' ? 500 : rank==='A' ? 400 : 300;
    const bossReward = base * eventBossMult();
    const tickets = rank==='S' ? 2 : 1;
    state.coins += bossReward; state.tickets += tickets;
    rewardText = 'ランク'+rank+'！ 報酬：'+bossReward+'コイン＋ガチャチケット×'+tickets+(eventBossMult()>1?'（ボス祭りで2倍！）':'');
  } else {
    state.coins += 30;
    rewardText = '参加賞：30コイン。復習して再挑戦しよう';
  }
  trackMission('finish');
  lastSession = { kind:'boss', total:session.total, answered:session.answered, correct:session.correct, unlocked:false };
  pendingChests = Array.isArray(session.chests) ? session.chests : [];
  session = null; save();
  document.getElementById('resultTitle').textContent = won ? 'ボス討伐！ ランク'+rank : '敗北…';
  document.getElementById('resultStats').innerHTML =
    `<div class="rs"><b>${lastSession.correct} / ${lastSession.answered}</b><span class="small">正解</span></div>
     <div class="rs"><b>${state.game.bossWins[s]||0}回</b><span class="small">このボスの討伐数</span></div>
     <div class="rs"><b>${bossWinTotal()}回</b><span class="small">累計討伐</span></div>`;
  document.getElementById('resultNote').textContent = rewardText;
  document.getElementById('resultWeak').disabled = weakItems(state.splitMode).length===0;
  renderResultChests();
  document.getElementById('resultModal').style.display = 'flex';
  if(won) confetti();
}

// コンボ表示
function renderCombo(){
  const chip = document.getElementById('comboChip');
  if(!chip) return;
  const combo = session ? (session.combo||0) : 0;
  if(combo < 2){ chip.style.display = 'none'; return; }
  chip.style.display = '';
  chip.classList.toggle('fever', combo >= 10);
  chip.innerHTML = '<svg class="ic"><use href="#i-flame"/></svg>'+combo+'コンボ'+(combo>=10 ? ' フィーバー中！' : '');
}


// ---- ショップ ----
const SHOP_ITEMS = [
  { id:'shield', name:'コンボシールド', price:150, icon:'i-shield',
    desc:'間違えても1回だけコンボが切れない（自動で使われます）' },
  { id:'freeze', name:'ストリークフリーズ', price:300, icon:'i-snow',
    desc:'1日休んでも連続学習記録が切れない（自動で使われます）' },
  { id:'boost', name:'EXPブースト', price:200, icon:'i-flame',
    desc:'30分間、獲得EXPが2倍になる' },
  { id:'chest', name:'宝箱確定券', price:120, icon:'i-gift',
    desc:'次の正解で必ず宝箱が出る' },
  { id:'revive', name:'ボス復活の羽', price:200, icon:'i-spark',
    desc:'ボスバトルで体力が0になっても1回復活する（自動）' },
  { id:'ticket', name:'ガチャチケット', price:500, icon:'i-ticket',
    desc:'お守りガチャを1回引けるチケットと交換' },
];
function ensureShop(){
  const g = state.game;
  if(!g.items || typeof g.items!=='object') g.items = {};
  ['shield','freeze','revive'].forEach(id=>{ if(!(g.items[id]>=0)) g.items[id] = 0; });
  if(!(g.boostUntil>=0)) g.boostUntil = 0;
  if(typeof g.chestGuaranteed!=='boolean') g.chestGuaranteed = false;
  if(!g.event || typeof g.event!=='object') g.event = { id:'', points:0, claimed:[] };
  if(!g.charmLevels || typeof g.charmLevels!=='object') g.charmLevels = {};
  if(!Array.isArray(g.event.claimed)) g.event.claimed = [];
}
function boostActive(){ return state.game.boostUntil > Date.now(); }
function buyItem(id){
  const item = SHOP_ITEMS.find(i=>i.id===id);
  if(!item) return;
  if(state.coins < item.price){ toast('コインが足りないよ'); return; }
  state.coins -= item.price;
  const g = state.game;
  if(id==='ticket') state.tickets += 1;
  else if(id==='boost') g.boostUntil = Math.max(Date.now(), g.boostUntil) + 30*60*1000;
  else if(id==='chest') g.chestGuaranteed = true;
  else g.items[id] = (g.items[id]||0) + 1;
  save(); renderShop(); confetti();
  toast(item.name+'を購入しました');
}
function shopItemStatus(item){
  const g = state.game;
  if(item.id==='ticket') return '所持 '+state.tickets+'枚';
  if(item.id==='boost'){
    if(!boostActive()) return '未使用';
    const min = Math.ceil((g.boostUntil - Date.now())/60000);
    return '発動中（あと'+min+'分）';
  }
  if(item.id==='chest') return g.chestGuaranteed ? 'セット済み' : '未使用';
  return '所持 '+(g.items[item.id]||0)+'個';
}
function renderShop(){
  const el = document.getElementById('shopList');
  if(!el) return;
  renderTitleDesigns();
  document.getElementById('shopCoins').textContent = state.coins+'コイン';
  el.innerHTML = SHOP_ITEMS.map(item=>`
    <div class="ach-row">
      <span class="ach-ic"><svg class="ic"><use href="#${item.icon}"/></svg></span>
      <span class="ach-text"><b>${item.name}</b><span class="small">${item.desc}</span>
      <span class="small shop-status">${shopItemStatus(item)}</span></span>
      <button class="btn ach-claim" ${state.coins<item.price?'disabled':''} onclick="buyItem('${item.id}')">${item.price}コイン</button>
    </div>`).join('');
}

// ---- 期間限定イベント（週替わり） ----
const EVENTS = [
  { key:'exp',   name:'EXPアップ祭り', desc:'期間中、獲得EXPが1.5倍！' },
  { key:'coin',  name:'コイン祭り',     desc:'期間中、獲得コインが2倍！' },
  { key:'chest', name:'宝箱祭り',       desc:'期間中、宝箱の出現率が3倍！' },
  { key:'boss',  name:'ボス祭り',       desc:'期間中、ボス討伐報酬が2倍！' },
];
const EVENT_MILESTONES = [
  { points:100,  coins:200 },
  { points:300,  coins:500, tickets:1 },
  { points:500,  coins:800, tickets:1 },
  { points:1000, coins:1500, tickets:3 },
];
function eventWeekStart(d){
  d = d || new Date();
  const day = (d.getDay()+6) % 7;   // 月曜=0
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate()-day);
  return mon;
}
function currentEvent(){
  const mon = eventWeekStart();
  const weekNum = Math.floor(mon.getTime() / (7*24*3600*1000));
  const index = ((weekNum % EVENTS.length) + EVENTS.length) % EVENTS.length;
  const ev = EVENTS[index];
  const end = new Date(mon); end.setDate(end.getDate()+6);
  return { ...ev, index, weekNum, id: dayKey(mon), start: mon, end };
}
function ensureCurrentEvent(){
  const ev = currentEvent();
  if(state.game.event.id !== ev.id){
    state.game.event = { id: ev.id, points:0, claimed:[] };
  }
  return ev;
}
function eventExpMult(){ return currentEvent().key==='exp' ? 1.5 : 1; }
function eventCoinMult(){ return currentEvent().key==='coin' ? 2 : 1; }
function eventChestRate(){ return currentEvent().key==='chest' ? 0.12 : 0.04; }
function eventBossMult(){ return currentEvent().key==='boss' ? 2 : 1; }
function addEventPoints(n){
  ensureCurrentEvent();
  state.game.event.points += n;
}
function claimEventMilestone(points){
  ensureCurrentEvent();
  const m = EVENT_MILESTONES.find(x=>x.points===points);
  if(!m || state.game.event.points < points || state.game.event.claimed.includes(points)) return;
  state.game.event.claimed.push(points);
  state.coins += m.coins;
  if(m.tickets) state.tickets += m.tickets;
  save(); renderEvent(); confetti();
  toast('イベント報酬 '+m.coins+'コイン'+(m.tickets?'＋チケット×'+m.tickets:''));
}
// ---- お守りの育成（ダブりを素材にレベルアップ） ----
const CHARM_MAX_LEVEL = 5;
function charmLevel(id){
  const lv = (state.game.charmLevels||{})[id] || 1;
  return Math.min(CHARM_MAX_LEVEL, Math.max(1, lv));
}
function charmEffectPct(item, level){
  const lv = level || charmLevel(item.id);
  return Math.round(EFFECT_RATE[item.rarity] * (1 + 0.25*(lv-1)));
}
function growCharm(id){
  const item = gachaItem(id);
  if(!item || ownedCount(id)<=1 || charmLevel(id)>=CHARM_MAX_LEVEL) return;
  state.gacha.counts[id] = ownedCount(id) - 1;
  state.game.charmLevels[id] = charmLevel(id) + 1;
  save(); renderGacha(); openItemDetail(id); confetti();
  toast(item.name+'が Lv.'+state.game.charmLevels[id]+' になった！ 効果 +'+charmEffectPct(item)+'%');
}
function renderEvent(){
  const el = document.getElementById('eventBody');
  if(!el) return;
  const ev = ensureCurrentEvent();
  const fmt = d => (d.getMonth()+1)+'/'+d.getDate();
  const daysLeft = Math.max(0, Math.ceil((new Date(ev.end.getFullYear(),ev.end.getMonth(),ev.end.getDate()+1) - new Date())/86400000));
  const pts = state.game.event.points;
  const next = EVENT_MILESTONES.find(m=>pts < m.points);
  el.innerHTML = `
    <div class="event-hero">
      <div class="small">${fmt(ev.start)} 〜 ${fmt(ev.end)}（あと${daysLeft}日）</div>
      <h2>${ev.name}</h2>
      <div>${ev.desc}</div>
      <div class="event-points">イベントポイント <b>${pts}</b>${next ? '（次の報酬まであと'+(next.points-pts)+'）' : '（全報酬達成！）'}</div>
      <div class="small">正解するたびに1ポイント貯まります</div>
    </div>
    ${EVENT_MILESTONES.map(m=>{
      const claimed = state.game.event.claimed.includes(m.points);
      const reached = pts >= m.points;
      const reward = m.coins+'コイン'+(m.tickets?'＋チケット×'+m.tickets:'');
      const btn = claimed ? '<span class="ach-done">受取済み</span>'
        : reached ? `<button class="btn ach-claim" onclick="claimEventMilestone(${m.points})">受け取る</button>`
        : `<span class="small">${pts} / ${m.points}</span>`;
      return `<div class="ach-row${reached||claimed?'':' locked'}">
        <span class="ach-ic"><svg class="ic"><use href="#i-star"/></svg></span>
        <span class="ach-text"><b>${m.points}ポイント達成</b><span class="small">報酬 ${reward}</span>
        <span class="ach-bar"><span style="width:${Math.min(100,Math.round(100*pts/m.points))}%"></span></span></span>
        ${btn}
      </div>`;
    }).join('')}
    <div class="card small">イベントは毎週月曜に切り替わります（EXPアップ祭り／コイン祭り／宝箱祭り／ボス祭りのローテーション）。ポイントは週ごとにリセットされるので、報酬の受け取り忘れに注意。</div>`;
  const badge = document.getElementById('homeEventBadge');
  if(badge){
    const n = EVENT_MILESTONES.filter(m=>pts>=m.points && !state.game.event.claimed.includes(m.points)).length;
    badge.textContent = n; badge.style.display = n ? 'flex' : 'none';
  }
}


// ---- デイリー無料ガチャ / 月間ログイン / 学習カレンダー / 称号 / エリア図鑑 ----
function ensureExtras(){
  const g = state.game;
  if(!g.freeGachaDate) g.freeGachaDate = '';
  if(!g.monthlyLogin || typeof g.monthlyLogin!=='object')
    g.monthlyLogin = { lastClaim:'', day:0 };
  if(!(g.monthlyLogin.day>=0)) g.monthlyLogin.day = 0;
  if(!g.history || typeof g.history!=='object') g.history = {};
  if(!g.shiny || typeof g.shiny!=='object') g.shiny = {};
  if(!g.title) g.title = '';
}
function freeGachaAvailable(){ return state.game.freeGachaDate !== dayKey(); }
function doFreeGacha(){
  if(!freeGachaAvailable()){ toast('今日の無料ガチャは引き済み。明日また引けるよ'); return; }
  state.game.freeGachaDate = dayKey();
  const results = [pullOnce(false)];
  save(); renderGacha(); renderGameSummary();
  showGachaResults(results, 1);
}

// 月間ログインボーナス（30日サイクル）
const MONTHLY_LOGIN = Array.from({length:30}, (_,i)=>{
  const d = i+1;
  if(d===30) return { coins:1500, tickets:5 };
  if(d%10===0) return { coins:500, tickets:2 };
  if(d%5===0) return { tickets:1 };
  if(d%7===0) return { coins:300 };
  return { coins: 50 + d*5 };
});
function monthlyLoginPending(){ return state.game.monthlyLogin.lastClaim !== dayKey(); }
function claimMonthlyLogin(){
  if(!monthlyLoginPending()) return;
  const ml = state.game.monthlyLogin;
  if(ml.day >= 30) ml.day = 0;
  const reward = MONTHLY_LOGIN[ml.day];
  ml.day++; ml.lastClaim = dayKey();
  state.coins += reward.coins || 0;
  state.tickets += reward.tickets || 0;
  save(); renderMonthlyLogin(); renderMissions(); renderGameSummary(); confetti();
  toast('月間ログイン'+ml.day+'日目！ '+(reward.coins?reward.coins+'コイン':'')+(reward.tickets?' チケット×'+reward.tickets:''));
}
function renderMonthlyLogin(){
  const el = document.getElementById('monthlyLoginCard');
  if(!el) return;
  const ml = state.game.monthlyLogin;
  const pending = monthlyLoginPending();
  const todayIdx = pending ? ml.day % 30 : ml.day - 1;
  el.innerHTML = '<div class="monthly-grid">' + MONTHLY_LOGIN.map((r,i)=>{
    const done = i < ml.day || (i===todayIdx && !pending);
    const isToday = i===todayIdx && pending;
    const label = r.tickets && r.coins ? r.coins+'＋🎫'+r.tickets
      : r.tickets ? '🎫×'+r.tickets : r.coins;
    return `<div class="monthly-cell${done?' done':''}${isToday?' today':''}">
      <span class="monthly-day">${i+1}日</span><span class="monthly-reward">${done?'✓':label}</span></div>`;
  }).join('') + '</div>';
  const btn = document.getElementById('monthlyLoginBtn');
  btn.disabled = !pending;
  btn.textContent = pending ? '今日の分を受け取る（'+((ml.day%30)+1)+'日目）' : '今日の分は受け取り済み';
  document.getElementById('monthlyLoginInfo').textContent = ml.day+' / 30日';
}

// 学習カレンダー（ヒートマップ）
function renderCalendar(){
  const el = document.getElementById('calendarBody');
  if(!el) return;
  const hist = state.game.history;
  const totalDays = Object.keys(hist).filter(k=>hist[k]>0).length;
  const now = new Date();
  const monthPrefix = now.getFullYear()+'-'+(now.getMonth()+1)+'-';
  const monthCount = Object.keys(hist)
    .filter(k=>k.startsWith(monthPrefix)).reduce((a,k)=>a+hist[k],0);
  // 直近17週（日曜始まりにそろえる）
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end); start.setDate(start.getDate() - 118 - end.getDay());
  let cells = '';
  for(let d = new Date(start); d <= end; d.setDate(d.getDate()+1)){
    const key = dayKey(d);
    const n = hist[key] || 0;
    const lv = n===0 ? 0 : n<20 ? 1 : n<50 ? 2 : n<100 ? 3 : 4;
    cells += `<span class="heat lv${lv}" title="${key}：${n}語"></span>`;
  }
  el.innerHTML = `
    <div class="statgrid">
      <div class="statcell"><span class="small">学習した日</span><b>${totalDays}日</b></div>
      <div class="statcell"><span class="small">今月の学習</span><b>${monthCount}語</b></div>
      <div class="statcell"><span class="small">連続学習</span><b>${state.game.streak.days}日</b></div>
      <div class="statcell"><span class="small">最高連続</span><b>${state.game.streak.best}日</b></div>
    </div>
    <div class="card">
      <div class="row"><h3>直近の学習</h3><span class="small">濃いほど多い</span></div>
      <div class="heatmap">${cells}</div>
      <div class="heat-legend"><span>少</span>
        <span class="heat lv0"></span><span class="heat lv1"></span><span class="heat lv2"></span><span class="heat lv3"></span><span class="heat lv4"></span>
      <span>多</span></div>
    </div>`;
}

// 称号コレクション（ランク付き）
const TITLE_TIERS = {
  bronze:  { label:'銅',   color:'#b87333' },
  silver:  { label:'銀',   color:'#8d9aa5' },
  gold:    { label:'金',   color:'#d9a514' },
  rainbow: { label:'虹',   color:'#c14b9e' },
};
const TITLES = [
  { id:'beginner',   tier:'bronze',  name:'駆け出しの冒険者', desc:'はじめから使える', get:()=>1, goal:1 },
  { id:'first100',   tier:'bronze',  name:'百語の旅人',       desc:'累計100語学習', get:()=>state.totalStudied, goal:100 },
  { id:'master100',  tier:'bronze',  name:'言葉集め',         desc:'100語定着', get:()=>state.totalMastered, goal:100 },
  { id:'streak3',    tier:'bronze',  name:'三日坊主卒業',     desc:'3日連続学習', get:()=>state.game.streak.best, goal:3 },
  { id:'combo10',    tier:'bronze',  name:'連撃の芽生え',     desc:'10コンボ達成', get:()=>state.game.comboBest, goal:10 },
  { id:'boss1',      tier:'bronze',  name:'初討伐',           desc:'ボスを1回討伐', get:()=>bossWinTotal(), goal:1 },
  { id:'chest10',    tier:'bronze',  name:'宝探しの卵',       desc:'宝箱を10個開ける', get:()=>state.game.chests, goal:10 },
  { id:'lv10',       tier:'silver',  name:'一人前の旅人',     desc:'レベル10到達', get:()=>level(), goal:10 },
  { id:'master500',  tier:'silver',  name:'語彙マスター',     desc:'500語定着', get:()=>state.totalMastered, goal:500 },
  { id:'streak7',    tier:'silver',  name:'継続の鬼',         desc:'7日連続学習', get:()=>state.game.streak.best, goal:7 },
  { id:'combo20',    tier:'silver',  name:'コンボ職人',       desc:'20コンボ達成', get:()=>state.game.comboBest, goal:20 },
  { id:'boss5',      tier:'silver',  name:'ボスハンター',     desc:'ボスを5回討伐', get:()=>bossWinTotal(), goal:5 },
  { id:'collect14',  tier:'silver',  name:'お守りコレクター', desc:'お守りを14種集める', get:()=>collectionCount(), goal:14 },
  { id:'custom50',   tier:'silver',  name:'マイ単語職人',     desc:'マイ単語を50語登録', get:()=>state.customWords.length, goal:50 },
  { id:'study3000',  tier:'silver',  name:'千里の道',         desc:'累計3000語学習', get:()=>state.totalStudied, goal:3000 },
  { id:'lv25',       tier:'gold',    name:'ベテラン冒険者',   desc:'レベル25到達', get:()=>level(), goal:25 },
  { id:'master1000', tier:'gold',    name:'千語の賢者',       desc:'1000語定着', get:()=>state.totalMastered, goal:1000 },
  { id:'streak30',   tier:'gold',    name:'鉄の意志',         desc:'30日連続学習', get:()=>state.game.streak.best, goal:30 },
  { id:'combo40',    tier:'gold',    name:'無双の連撃',       desc:'40コンボ達成', get:()=>state.game.comboBest, goal:40 },
  { id:'boss20',     tier:'gold',    name:'魔王殺し',         desc:'ボスを20回討伐', get:()=>bossWinTotal(), goal:20 },
  { id:'collect28',  tier:'gold',    name:'完全コレクター',   desc:'お守りを全39種集める', get:()=>collectionCount(), goal:39 },
  { id:'shiny1',     tier:'gold',    name:'色違いハンター',   desc:'色違いのお守りを手に入れる', get:()=>Object.keys(state.game.shiny).length, goal:1 },
  { id:'chest50',    tier:'gold',    name:'トレジャーハンター', desc:'宝箱を50個開ける', get:()=>state.game.chests, goal:50 },
  { id:'lv50',       tier:'rainbow', name:'伝説の冒険者',     desc:'レベル50到達', get:()=>level(), goal:50 },
  { id:'master2000', tier:'rainbow', name:'歩く辞書',         desc:'2000語定着', get:()=>state.totalMastered, goal:2000 },
  { id:'streak100',  tier:'rainbow', name:'不滅の炎',         desc:'100日連続学習', get:()=>state.game.streak.best, goal:100 },
  { id:'combo100',   tier:'rainbow', name:'百連撃の覇者',     desc:'100コンボ達成', get:()=>state.game.comboBest, goal:100 },
  { id:'study10000', tier:'rainbow', name:'万語の旅路',       desc:'累計10000語学習', get:()=>state.totalStudied, goal:10000 },
];
// 称号エンブレム（称号ごとに絵柄とランク色が変わるSVG）
const TITLE_ICONS = {
  beginner:'i-flag', first100:'i-book', master100:'i-gem', streak3:'i-flame',
  combo10:'i-spark', boss1:'i-sword', chest10:'i-gift',
  lv10:'i-compass', master500:'i-gem', streak7:'i-flame', combo20:'i-spark',
  boss5:'i-sword', collect14:'i-star', custom50:'i-pencil', study3000:'i-map',
  lv25:'i-compass', master1000:'i-book', streak30:'i-flame', combo40:'i-spark',
  boss20:'i-shield', collect28:'i-trophy', shiny1:'i-star', chest50:'i-gift',
  lv50:'i-trophy', master2000:'i-book', streak100:'i-flame', combo100:'i-spark',
  study10000:'i-map',
};
const TIER_RANK = { bronze:1, silver:2, gold:3, rainbow:4 };
const TIER_GRADIENT = {
  bronze:  ['#e0a878','#b87333'],
  silver:  ['#d7e1e8','#8d9aa5'],
  gold:    ['#ffe29a','#d9a514'],
  rainbow: ['#f7a8d8','#9b5de5'],
};
function titleEmblem(t, uid){
  const [c1,c2] = TIER_GRADIENT[t.tier];
  const gid = 'tg-'+t.id+'-'+(uid||'x');
  const stars = Array.from({length:TIER_RANK[t.tier]}, (_,i)=>{
    const x = 32 + (i-(TIER_RANK[t.tier]-1)/2)*11;
    return `<path d="M${x} 52.5l1.7 3.4 3.8.6-2.7 2.7.6 3.8-3.4-1.8-3.4 1.8.6-3.8-2.7-2.7 3.8-.6Z" fill="#fff" opacity=".95"/>`;
  }).join('');
  return `<svg class="title-emblem" viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient></defs>
    <path d="M32 3 54 10v20c0 15-9.5 25.5-22 31C19.5 55.5 10 45 10 30V10Z" fill="url(#${gid})"/>
    <path d="M32 8.5 49 14v16c0 12-7.2 20.8-17 25.6C22.2 50.8 15 42 15 30V14Z" fill="rgba(255,255,255,.22)"/>
    <g transform="translate(19,13) scale(1.08)" color="#fff" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
      <use href="#${TITLE_ICONS[t.id]||'i-flag'}" width="24" height="24"/>
    </g>
    ${stars}
  </svg>`;
}
function renderEquippedBar(){
  const bar = document.getElementById('equippedBar');
  if(!bar) return;
  const slots = [0,1,2].map(i=>{
    const id = (state.equippedDecos||[])[i];
    const item = id ? gachaItem(id) : null;
    if(!item) return '<span class="eq-slot empty"><span class="eq-empty">空き</span></span>';
    const lv = charmLevel(item.id);
    const pct = charmEffectPct(item) + (state.game.shiny[item.id] ? 2 : 0);
    return `<button class="eq-slot rarity-${item.rarity.toLowerCase()}${state.game.shiny[item.id]?' shiny':''}" onclick="openItemDetail('${item.id}')" aria-label="${esc(item.name)}の詳細">
      ${decoSVG(item,'eq-svg')}
      <span class="eq-text"><b>${esc(item.name)}${lv>1?' Lv.'+lv:''}</b>
      <span>${{exp:'EXP',coin:'コイン',mission:'ミッション',login:'ログイン',gacha:'ガチャ割引'}[itemEffect(item)]} +${pct}%</span></span></button>`;
  }).join('');
  bar.innerHTML = slots;
}
function renderHomeTitle(){
  const plate = document.getElementById('homeTitlePlate');
  if(!plate) return;
  const t = currentTitle();
  ensureTitleDesign();
  plate.className = 'home-title-plate tier-'+t.tier+' design-'+state.game.titleDesign;
  plate.innerHTML = titleEmblem(t,'home') +
    `<span class="home-title-text"><span class="home-title-label">称号・${TITLE_TIERS[t.tier].label}</span>` +
    `<b class="title-name tier-${t.tier}">${esc(t.name)}</b></span>` +
    '<svg class="ic home-title-chev"><use href="#i-chev-r"/></svg>';
}

// 称号デザイン（ショップで購入してホームの称号プレートに適用）
const TITLE_DESIGNS = [
  { id:'standard', name:'スタンダード', price:0,    desc:'ランク色のシンプルなプレート' },
  { id:'sakura',   name:'桜色',         price:800,  desc:'淡い桜色のグラデーション' },
  { id:'ocean',    name:'深海',         price:800,  desc:'深い青と水色のグラデーション' },
  { id:'starry',   name:'星空',         price:1500, desc:'夜空に星が光るプレート' },
  { id:'gold',     name:'黄金',         price:2500, desc:'金色に輝く豪華なプレート' },
  { id:'dark',     name:'闇夜',         price:2500, desc:'黒と紫のダークなプレート' },
  { id:'rainbow',  name:'虹彩',         price:5000, desc:'虹色に輝く最上級プレート' },
];
function ensureTitleDesign(){
  const g = state.game;
  if(!Array.isArray(g.titleDesigns)) g.titleDesigns = ['standard'];
  if(!g.titleDesigns.includes('standard')) g.titleDesigns.push('standard');
  if(!g.titleDesign || !g.titleDesigns.includes(g.titleDesign)) g.titleDesign = 'standard';
}
function buyTitleDesign(id){
  ensureTitleDesign();
  const d = TITLE_DESIGNS.find(x=>x.id===id);
  if(!d) return;
  if(state.game.titleDesigns.includes(id)){
    state.game.titleDesign = id;
    save(); renderTitleDesigns(); renderHomeTitle();
    toast('称号デザインを「'+d.name+'」にしました');
    return;
  }
  if(state.coins < d.price){
    toast('コインが足りません（あと'+(d.price-state.coins)+'コイン）');
    return;
  }
  state.coins -= d.price;
  state.game.titleDesigns.push(id);
  state.game.titleDesign = id;
  save(); renderShop(); renderTitleDesigns(); renderHomeTitle(); confetti();
  toast('称号デザイン「'+d.name+'」を購入して装備しました');
}
function titlePlatePreview(d){
  const t = currentTitle();
  return `<span class="home-title-plate design-${d.id} tier-${t.tier} design-preview">
    ${titleEmblem(t,'shop-'+d.id)}
    <span class="home-title-text"><span class="home-title-label">称号・${TITLE_TIERS[t.tier].label}</span>
    <b class="title-name tier-${t.tier}">${esc(t.name)}</b></span></span>`;
}
function renderTitleDesigns(){
  const el = document.getElementById('titleDesignList');
  if(!el) return;
  ensureTitleDesign();
  el.innerHTML = TITLE_DESIGNS.map(d=>{
    const owned = state.game.titleDesigns.includes(d.id);
    const equipped = state.game.titleDesign === d.id;
    return `<div class="design-row">
      <span class="design-main">${titlePlatePreview(d)}
        <span class="small">${d.desc}</span></span>
      ${equipped ? '<span class="ach-done">使用中</span>'
        : owned ? `<button class="btn ach-claim" onclick="buyTitleDesign('${d.id}')">使う</button>`
        : `<button class="btn ach-claim" onclick="buyTitleDesign('${d.id}')">${d.price}コイン</button>`}
    </div>`;
  }).join('');
}
function titleUnlocked(t){ return t.get() >= t.goal; }
function currentTitle(){
  return TITLES.find(t=>t.id===state.game.title && titleUnlocked(t)) || TITLES[0];
}
function equipTitle(id){
  const t = TITLES.find(x=>x.id===id);
  if(!t || !titleUnlocked(t)) return;
  state.game.title = id;
  save(); renderTitles();
  toast('称号を「'+t.name+'」にしました');
}
function checkNewTitles(){
  if(!Array.isArray(state.game.titlesSeen)){
    state.game.titlesSeen = TITLES.filter(titleUnlocked).map(t=>t.id);
    return;
  }
  const fresh = TITLES.filter(t=>titleUnlocked(t) && !state.game.titlesSeen.includes(t.id));
  if(!fresh.length) return;
  fresh.forEach(t=>state.game.titlesSeen.push(t.id));
  save();
  setTimeout(()=>{
    toast('称号解放！「'+fresh[0].name+'」'+(fresh.length>1 ? ' ほか'+(fresh.length-1)+'件' : ''));
    
  }, 600);
}
function renderTitles(){
  const el = document.getElementById('titleList');
  if(!el) return;
  const unlockedCount = TITLES.filter(titleUnlocked).length;
  const head = `<div class="card title-head">
    <div class="row"><h3>解放した称号</h3><span class="small">${unlockedCount} / ${TITLES.length}</span></div>
    <div class="bar"><span style="width:${Math.round(100*unlockedCount/TITLES.length)}%"></span></div>
    <div class="small">現在の称号：<b class="title-name tier-${currentTitle().tier}">${esc(currentTitle().name)}</b></div>
  </div>`;
  el.innerHTML = head + TITLES.map(t=>{
    const unlocked = titleUnlocked(t);
    const equipped = currentTitle().id === t.id;
    const pct = Math.min(100, Math.round(100*t.get()/t.goal));
    return `<div class="title-card tier-${t.tier}${unlocked?'':' locked'}${equipped?' equipped':''}">
      <span class="title-medal">${titleEmblem(t,'list')}</span>
      <span class="title-body">
        <span class="title-line"><b class="title-name tier-${t.tier}">${unlocked ? esc(t.name) : '？？？'}</b>
        <span class="title-tier">${TITLE_TIERS[t.tier].label}</span></span>
        <span class="small">${t.desc}</span>
        <span class="title-progress"><span style="width:${pct}%"></span></span>
      </span>
      ${equipped ? '<span class="ach-done">使用中</span>'
        : unlocked ? `<button class="btn ach-claim" onclick="equipTitle('${t.id}')">使う</button>`
        : `<span class="small title-count">${Math.min(t.get(),t.goal)} / ${t.goal}</span>`}
    </div>`;
  }).join('');
}

// エリアごとの単語図鑑
let dexStage = 0;
function openAreaDex(stage){
  dexStage = stage;
  showScreen('areadex');
}
function renderAreaDex(){
  const el = document.getElementById('areaDexBody');
  if(!el) return;
  const chips = Array.from({length:NUM_STAGES}, (_,i)=>{
    const cnt = stageMasteredCount(i), total = stageWords(i).length;
    return `<button class="dex-chip${i===dexStage?' on':''}" onclick="dexStage=${i}; renderAreaDex()">${i+1}. ${esc(AREA_NAMES[i%AREA_NAMES.length])} ${cnt}/${total}</button>`;
  }).join('');
  const words = stageWords(dexStage);
  const rows = words.map(w=>{
    const st = state.stats[w.idx];
    const status = st && st.mastered ? '<span class="dex-status done">定着</span>'
      : st && (st.c||st.i||st.d) ? '<span class="dex-status learning">学習中</span>'
      : '<span class="dex-status">未学習</span>';
    return `<div class="dex-row"><span class="dex-word">${esc(w.w)}</span>
      <span class="dex-mean">${formatMeaning(w.full)}</span>${status}</div>`;
  }).join('');
  el.innerHTML = `<div class="dex-chips">${chips}</div>
    <div class="card"><div class="row"><h3>${esc(AREA_NAMES[dexStage%AREA_NAMES.length])}</h3>
    <span class="small">${stageMasteredCount(dexStage)} / ${words.length}語 定着</span></div>
    <button class="btn secondary" onclick="selectStage(${dexStage})">このエリアを学習する</button></div>
    <div class="card dex-list">${rows}</div>`;
}

// 端末の戻るボタン対応
let currentScreen = 'home';
function closeAllModals(){
  let closed = false;
  document.querySelectorAll('.modal-backdrop').forEach(m=>{
    if(m.style.display !== 'none'){
      m.style.display = 'none'; closed = true;
    }
  });
  return closed;
}
window.addEventListener('popstate', e=>{
  if(currentScreen==='gachafx'){
    revealGachaResults();
    history.pushState({ screen:'gacha' }, '');
    return;
  }
  if(currentScreen==='gacharesult'){
    showScreen('gacha', { noHistory:true });
    history.pushState({ screen:'gacha' }, '');
    return;
  }
  if(closeAllModals()){
    history.pushState({ screen: currentScreen }, '');
    return;
  }
  const name = (e.state && e.state.screen) || 'home';
  showScreen(name === 'study' && !session ? 'home' : name, { fromHistory:true });
});

document.addEventListener('DOMContentLoaded', ()=>{
  load();
  try{ history.replaceState({ screen:'home' }, ''); }catch(e){}
  restoreSession();
  applyTheme();
  initSwipe();
  showScreen('home');
  if(loginBonusPending()) setTimeout(openLoginBonus, 450);
  // モーダル：背景タップと Esc で閉じる
  document.getElementById('wordModal').addEventListener('click', e=>{
    if(e.target.id==='wordModal') closeWordModal();
  });
  document.addEventListener('keydown', e=>{
    if(e.key==='Escape'){
      if(document.getElementById('wordModal').style.display!=='none') closeWordModal();
      else if(document.getElementById('itemModal').style.display!=='none') closeItemDetail();
      else if(document.getElementById('loginModal').style.display!=='none') closeLoginBonus();
      else if(document.getElementById('resultModal').style.display!=='none') closeResult('home');
    }
  });
  document.getElementById('fBulk').addEventListener('input', updateBulkPreview);
  ['fWord','fMeaning'].forEach(id=>document.getElementById(id).addEventListener('input', ()=>{
    if(dupConfirmed){ dupConfirmed = false; document.getElementById('wordSaveBtn').textContent = editingId ? '保存する' : '追加する'; hideFormMsgs(); }
  }));
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ()=>{
    if(state.theme==='auto') applyTheme();
  });
  // PWA：オフラインでも使えるようにする
  if('serviceWorker' in navigator && /^https?:$/.test(location.protocol)){
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
});
