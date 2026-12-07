'use strict';
/* Mouthful — criador de letras sincronizadas (.lrc) */

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const STORE_KEY = 'mouthful.project.v1';

/* ================= utilidades ================= */
function fmt(t) {
  if (t == null || isNaN(t)) return '--:--.--';
  let cs = Math.round(Math.max(0, t) * 100);
  const m = Math.floor(cs / 6000); cs -= m * 6000;
  const s = Math.floor(cs / 100); cs -= s * 100;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
function parseTime(str) {
  const m = /^\s*(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\s*$/.exec(str || '');
  if (!m) return null;
  const frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac;
}
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.hidden = true), ms);
}
function youtubeId(input) {
  const s = (input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith('http') ? s : 'https://' + s);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1, 12) || null;
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11);
      const m = /\/(?:embed|shorts|live|v)\/([\w-]{11})/.exec(u.pathname);
      if (m) return m[1];
    }
  } catch { /* não é URL */ }
  return null;
}
const isTyping = () => {
  const a = document.activeElement;
  return a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['range', 'checkbox', 'file'].includes(a.type)) || a.tagName === 'SELECT' || a.isContentEditable);
};

/* ================= players ================= */
class AudioPlayer {
  constructor(el) { this.el = el; this.url = null; }
  load(file) {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(file);
    this.el.src = this.url;
    this.el.load();
  }
  play() { this.el.play().catch(() => {}); }
  pause() { this.el.pause(); }
  get playing() { return !this.el.paused && !this.el.ended; }
  get ready() { return !!this.el.src && this.el.readyState >= 1; }
  time() { return this.el.currentTime || 0; }
  duration() { return isFinite(this.el.duration) ? this.el.duration : 0; }
  seek(t) { this.el.currentTime = Math.max(0, Math.min(t, this.duration() || t)); }
  setRate(r) { this.el.playbackRate = r; this.el.preservesPitch = true; }
  destroy() {
    this.el.pause(); this.el.removeAttribute('src'); this.el.load();
    if (this.url) URL.revokeObjectURL(this.url); this.url = null;
  }
}

let ytApiPromise = null;
function loadYouTubeApi() {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytApiPromise = null; reject(new Error('Não foi possível carregar a API do YouTube (sem internet?)')); };
    document.head.appendChild(s);
  });
  return ytApiPromise;
}

class YouTubePlayer {
  constructor() { this.p = null; this.isReady = false; this.rate = 1; this.lastRaw = 0; this.lastAt = 0; }
  async load(videoId, { onReady, onError, onState }) {
    const YT = await loadYouTubeApi();
    $('#ytHolder').innerHTML = '<div id="ytPlayer"></div>';
    this.p = new YT.Player('ytPlayer', {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin, enablejsapi: 1 },
      events: {
        onReady: () => { this.isReady = true; this.p.setPlaybackRate(this.rate); onReady && onReady(); },
        onError: (e) => onError && onError(e.data),
        onStateChange: (e) => { this.lastRaw = -1; onState && onState(e.data); },
      },
    });
  }
  play() { this.isReady && this.p.playVideo(); }
  pause() { this.isReady && this.p.pauseVideo(); }
  get playing() { return this.isReady && this.p.getPlayerState() === 1; }
  get ready() { return this.isReady; }
  // getCurrentTime do YouTube atualiza em saltos; interpolamos para marcações mais precisas
  time() {
    if (!this.isReady) return 0;
    const raw = this.p.getCurrentTime() || 0;
    const now = performance.now();
    if (!this.playing || raw !== this.lastRaw) { this.lastRaw = raw; this.lastAt = now; return raw; }
    return raw + Math.min(0.5, ((now - this.lastAt) / 1000) * this.rate);
  }
  duration() { return this.isReady ? this.p.getDuration() || 0 : 0; }
  seek(t) { if (this.isReady) { this.p.seekTo(Math.max(0, t), true); this.lastRaw = -1; } }
  setRate(r) { this.rate = r; this.isReady && this.p.setPlaybackRate(r); }
  destroy() { try { this.p && this.p.destroy(); } catch { } this.p = null; this.isReady = false; $('#ytHolder').innerHTML = '<div id="ytPlayer"></div>'; }
}

/* ================= estado ================= */
const state = {
  lines: [],      // { text, time: number|null }
  cursor: 0,      // próxima linha a ser marcada
  meta: { ti: '', ar: '', al: '', by: '' },
  source: null,   // { type: 'yt', id } | { type: 'file', name }
  reaction: 0,
  keepBlank: false,
  rawLyrics: '',
};
let player = null;
const audioPlayer = new AudioPlayer($('#audio'));
const ytPlayer = new YouTubePlayer();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      lines: state.lines, cursor: state.cursor, meta: state.meta, reaction: state.reaction,
      keepBlank: state.keepBlank, rawLyrics: state.rawLyrics,
      source: state.source && state.source.type === 'yt' ? state.source : null,
    }));
  } catch { }
}
function restore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!d) return;
    Object.assign(state, d);
    state.meta = Object.assign({ ti: '', ar: '', al: '', by: '' }, d.meta);
  } catch { }
}

/* ================= fonte ================= */
function showPlayerMsg(msg) { const el = $('#playerMsg'); el.textContent = msg || ''; el.hidden = !msg; }

function switchSourceTab(src) {
  $$('.panel.left .tab').forEach((b) => b.classList.toggle('active', b.dataset.src === src));
  $('#srcYt').hidden = src !== 'yt';
  $('#srcFile').hidden = src !== 'file';
}

function useYouTube(id, autoplay = false) {
  if (player === audioPlayer) audioPlayer.destroy();
  ytPlayer.destroy();
  player = ytPlayer;
  state.source = { type: 'yt', id };
  $('#ytUrl').value = 'https://www.youtube.com/watch?v=' + id;
  $('#noSource').hidden = true; $('#audioInfo').hidden = true; $('#ytHolder').hidden = false;
  showPlayerMsg('');
  ytPlayer.setRate(parseFloat($('#rate').value));
  ytPlayer.load(id, {
    onReady: () => { autoplay && ytPlayer.play(); },
    onError: (code) => {
      const msgs = {
        2: 'Link ou ID de vídeo inválido.',
        5: 'Erro do player HTML5 do YouTube.',
        100: 'Vídeo não encontrado, removido ou privado.',
        101: 'O dono deste vídeo não permite reprodução fora do YouTube. Tente outro upload da mesma música ou importe o áudio.',
        150: 'O dono deste vídeo não permite reprodução fora do YouTube. Tente outro upload da mesma música ou importe o áudio.',
        153: 'O YouTube recusou a reprodução: abra o Mouthful pelo Mouthful.bat (http://localhost), não direto do arquivo.',
      };
      showPlayerMsg(msgs[code] || `O YouTube retornou o erro ${code}.`);
    },
    onState: updatePlayButton,
  }).catch((e) => showPlayerMsg(e.message));
  save();
}

function useAudioFile(file) {
  ytPlayer.destroy();
  player = audioPlayer;
  audioPlayer.load(file);
  audioPlayer.setRate(parseFloat($('#rate').value));
  state.source = { type: 'file', name: file.name };
  $('#audioName').textContent = file.name;
  $('#noSource').hidden = true; $('#ytHolder').hidden = true; $('#audioInfo').hidden = false;
  showPlayerMsg('');
  switchSourceTab('file');
  if (!state.meta.ti && !state.meta.ar) {
    // tenta preencher "Artista - Título" pelo nome do arquivo
    const base = file.name.replace(/\.[^.]+$/, '');
    const parts = base.split(' - ');
    if (parts.length >= 2) { state.meta.ar = parts[0].trim(); state.meta.ti = parts.slice(1).join(' - ').trim(); }
    else state.meta.ti = base.trim();
    renderMeta();
  }
  save();
}

$('#audio').addEventListener('error', () => {
  if (player === audioPlayer && $('#audio').getAttribute('src')) showPlayerMsg('Este formato de áudio não é suportado pelo navegador. Tente MP3, M4A, OGG, WAV ou FLAC.');
});
['play', 'pause', 'ended'].forEach((ev) => $('#audio').addEventListener(ev, updatePlayButton));

/* ================= letra ================= */
const TS_RE = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_RE = /^\[(ti|ar|al|by|au|length|offset|re|ve|#):(.*)\]\s*$/i;

/** Converte texto (letra simples ou LRC) em linhas. */
function parseLyrics(text, keepBlank, { sort = true } = {}) {
  const lines = [];
  const meta = {};
  let anyTs = false;
  let offset = 0;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const mm = META_RE.exec(raw.trim());
    if (mm) {
      const k = mm[1].toLowerCase(), v = mm[2].trim();
      if (k === 'offset') offset = (parseInt(v, 10) || 0) / 1000;
      else if (['ti', 'ar', 'al', 'by'].includes(k)) meta[k] = v;
      continue;
    }
    const times = [];
    TS_RE.lastIndex = 0;
    let m, lastEnd = 0;
    while ((m = TS_RE.exec(raw)) && m.index === lastEnd) {
      const frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
      times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
      lastEnd = TS_RE.lastIndex;
    }
    const txt = raw.slice(lastEnd).replace(/<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim(); // remove tags de palavra (enhanced LRC)
    if (times.length) {
      anyTs = true;
      for (const t of times) lines.push({ text: txt, time: Math.max(0, t - offset) });
    } else if (txt || keepBlank) {
      lines.push({ text: txt, time: null });
    }
  }
  if (anyTs && sort) lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  // remove linhas vazias em excesso no começo/fim
  while (lines.length && !lines[0].text && lines[0].time == null) lines.shift();
  while (lines.length && !lines[lines.length - 1].text && lines[lines.length - 1].time == null) lines.pop();
  return { lines, meta, anyTs };
}

function applyLyrics(text, { fromFile = false } = {}) {
  const { lines, meta } = parseLyrics(text, state.keepBlank || fromFile);
  if (!lines.length) { toast('Nenhuma linha encontrada.'); return false; }
  if (state.lines.some((l) => l.time != null) && !fromFile && !lines.some((l) => l.time != null)) {
    // tenta preservar as marcações existentes quando só o texto mudou
    const same = state.lines.length === lines.length;
    const msg = same
      ? 'A letra já tem marcações. Manter os tempos (o número de linhas é o mesmo)?\n\nOK = manter tempos · Cancelar = começar do zero'
      : 'A letra já tem marcações e o número de linhas mudou. Começar a sincronização do zero?';
    if (same) {
      if (confirm(msg)) lines.forEach((l, i) => (l.time = state.lines[i].time));
    } else if (!confirm(msg)) return false;
  }
  state.lines = lines;
  for (const k of Object.keys(meta)) if (meta[k]) state.meta[k] = meta[k];
  const firstUntimed = lines.findIndex((l) => l.time == null);
  state.cursor = firstUntimed === -1 ? lines.length : firstUntimed;
  state.rawLyrics = text;
  renderMeta(); renderLines(); save();
  return true;
}

/**
 * Monta o LRC.
 * editor=true: versão para o editor da aba LRC — mantém a ordem da lista e inclui linhas
 * ainda sem tempo (como texto puro), para nada se perder ao editar.
 */
function buildLrc({ editor = false } = {}) {
  const out = [];
  const { ti, ar, al, by } = state.meta;
  if (ti) out.push(`[ti:${ti}]`);
  if (ar) out.push(`[ar:${ar}]`);
  if (al) out.push(`[al:${al}]`);
  if (by) out.push(`[by:${by}]`);
  if (editor) {
    if (out.length) out.push('');
    state.lines.forEach((l) => {
      if (l.time != null) out.push(`[${fmt(l.time)}]${l.text}`);
      else if (l.text) out.push(l.text);
    });
    return out.join('\n') + '\n';
  }
  const dur = player && player.duration();
  if (dur) out.push(`[length:${fmt(dur).slice(0, 5)}]`);
  out.push('[re:Mouthful]');
  if (out.length) out.push('');
  state.lines
    .filter((l) => l.time != null)
    .slice()
    .sort((a, b) => a.time - b.time)
    .forEach((l) => out.push(`[${fmt(l.time)}]${l.text}`));
  return out.join('\n') + '\n';
}

function lrcFileName() {
  const { ti, ar } = state.meta;
  const base = (ar && ti ? `${ar} - ${ti}` : ti || ar || (state.source && state.source.name ? state.source.name.replace(/\.[^.]+$/, '') : 'letra'));
  return base.replace(/[\\/:*?"<>|]/g, '_') + '.lrc';
}

function downloadLrc() {
  if (!state.lines.some((l) => l.time != null)) { toast('Nada sincronizado ainda.'); return; }
  const untimed = state.lines.filter((l) => l.time == null && l.text).length;
  if (untimed && !confirm(`${untimed} linha(s) ainda sem marcação serão deixadas de fora. Baixar mesmo assim?`)) return;
  const blob = new Blob([buildLrc()], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = lrcFileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('LRC baixado: ' + a.download);
}

/* ================= sincronização ================= */
function requirePlayer() {
  if (!player || !player.ready) { toast('Carregue uma música primeiro (YouTube ou arquivo).'); return false; }
  return true;
}

function markLine() {
  if (!state.lines.length) { toast('Cole a letra na aba “1. Letra” primeiro.'); return; }
  if (!requirePlayer()) return;
  if (state.cursor >= state.lines.length) { toast('Todas as linhas já foram marcadas.'); return; }
  if (!player.playing) player.play();
  const t = Math.max(0, player.time() - state.reaction);
  state.lines[state.cursor].time = t;
  state.cursor++;
  const b = $('#markBtn'); b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 90);
  renderLines(); save();
}

function undoMark() {
  if (state.cursor <= 0) return;
  state.cursor--;
  const t = state.lines[state.cursor].time;
  state.lines[state.cursor].time = null;
  if (t != null && player && player.ready) player.seek(Math.max(0, t - 2.5));
  renderLines(); save();
}

function moveCursor(delta) {
  if (!state.lines.length) return;
  state.cursor = Math.max(0, Math.min(state.lines.length, state.cursor + delta));
  renderLines();
}

function insertBlank() {
  if (!state.lines.length) return;
  const i = Math.min(state.cursor, state.lines.length);
  state.lines.splice(i, 0, { text: '', time: null });
  renderLines(); save();
}

function shiftAll(delta) {
  let n = 0;
  state.lines.forEach((l) => { if (l.time != null) { l.time = Math.max(0, l.time + delta); n++; } });
  if (!n) return toast('Nenhuma marcação para deslocar.');
  renderLines(); save();
  toast(`${n} marcações ${delta < 0 ? 'adiantadas' : 'atrasadas'} em ${Math.abs(delta).toFixed(2)}s`);
}

/* ================= render ================= */
let playingIdx = -1;

function renderMeta() {
  $('#metaTi').value = state.meta.ti || '';
  $('#metaAr').value = state.meta.ar || '';
  $('#metaAl').value = state.meta.al || '';
  $('#metaBy').value = state.meta.by || '';
}

function lineHtmlText(l) {
  const span = document.createElement('span');
  span.className = 'text' + (l.text ? '' : ' blank');
  span.textContent = l.text || '♪ (pausa)';
  span.title = 'Duplo clique para editar o texto';
  return span;
}

function renderLines() {
  const ol = $('#lines');
  ol.innerHTML = '';
  const frag = document.createDocumentFragment();
  state.lines.forEach((l, i) => {
    const li = document.createElement('li');
    li.className = 'line' + (i === state.cursor ? ' cursor' : '');
    li.dataset.i = i;
    li.innerHTML = `<span class="idx">${i + 1}</span>
      <button class="time ${l.time != null ? 'set' : ''}" data-act="edit-time" title="Clique para editar o tempo">${fmt(l.time)}</button>`;
    li.appendChild(lineHtmlText(l));
    const acts = document.createElement('span');
    acts.className = 'acts';
    acts.innerHTML = `
      <button data-act="play" title="Tocar a partir desta linha">▶</button>
      <button data-act="minus" title="−0,1s">−.1</button>
      <button data-act="plus" title="+0,1s">+.1</button>
      <button data-act="now" title="Usar o tempo atual do player">⌖</button>
      <button data-act="clear" title="Apagar marcação">⌫</button>
      <button data-act="del" title="Remover linha">✕</button>`;
    li.appendChild(acts);
    frag.appendChild(li);
  });
  ol.appendChild(frag);
  if (!state.lines.length) {
    ol.innerHTML = '<li class="line" style="cursor:default"><span></span><span></span><span class="text blank">Nenhuma letra ainda — cole na aba “1. Letra” ou importe um .lrc</span></li>';
  }
  const done = state.lines.filter((l) => l.time != null).length;
  $('#syncProgress').textContent = `${done} / ${state.lines.length}`;
  playingIdx = -1;
  updateStage(true);
  scrollToCursor();
  if (!$('#viewLrc').hidden) renderLrcView();
}

function scrollToCursor() {
  const el = $(`#lines .line[data-i="${Math.min(state.cursor, state.lines.length - 1)}"]`);
  if (!el) return;
  const box = $('#lines');
  const top = el.offsetTop - box.offsetTop - box.clientHeight / 3;
  box.scrollTo({ top, behavior: 'smooth' });
}

function lineAt(t) {
  let best = -1, bestT = -Infinity;
  state.lines.forEach((l, i) => { if (l.time != null && l.time <= t && l.time >= bestT) { best = i; bestT = l.time; } });
  return best;
}

function setStage(el, l, fallback = '') {
  if (!l) { el.textContent = fallback; el.classList.remove('blank'); return; }
  el.textContent = l.text || '♪';
  el.classList.toggle('blank', !l.text);
}

function updateStage(force) {
  if (!state.lines.length) {
    setStage($('#stagePrev'), null); setStage($('#stageNext'), null);
    $('#stageCur').textContent = 'Cole a letra na aba “1. Letra”';
    return;
  }
  // durante a marcação mostra a linha a ser marcada; quando tudo estiver marcado, vira "preview" estilo karaokê
  const allDone = state.cursor >= state.lines.length;
  const t = player && player.ready ? player.time() : 0;
  const idx = allDone ? lineAt(t) : state.cursor;
  if (!force && idx === updateStage.last) return;
  updateStage.last = idx;
  setStage($('#stagePrev'), state.lines[idx - 1]);
  if (idx < 0) setStage($('#stageCur'), null, '…');
  else setStage($('#stageCur'), state.lines[idx], allDone ? '' : '');
  setStage($('#stageNext'), state.lines[idx + 1], allDone || idx + 1 < state.lines.length ? '' : '— fim —');
  if (!allDone && idx >= 0) $('#stageCur').title = 'Próxima linha a marcar';
}

let applyingFromEditor = false;
function renderLrcView({ force = false } = {}) {
  const ta = $('#lrcOutput');
  // não reescreve o texto enquanto a pessoa está digitando nele (o cursor pularia)
  if (force || !(applyingFromEditor || document.activeElement === ta)) {
    ta.value = buildLrc({ editor: true });
    setLrcStatus('');
  }
  updateLrcWarn();
}

function updateLrcWarn() {
  const untimed = state.lines.filter((l) => l.time == null && l.text).length;
  const warn = $('#lrcWarn');
  warn.hidden = !untimed;
  warn.textContent = untimed ? `${untimed} linha(s) ainda sem marcação — elas ficam de fora do arquivo baixado/copiado.` : '';
}

function setLrcStatus(msg, ok = false) {
  const el = $('#lrcStatus');
  el.textContent = msg; el.classList.toggle('ok', ok);
}

/** Aplica o texto do editor LRC à lista de linhas (o editor passa a ser a fonte). */
function applyLrcEditor() {
  const text = $('#lrcOutput').value;
  const { lines, meta } = parseLyrics(text, false, { sort: false });
  state.lines = lines;
  state.meta = { ti: meta.ti || '', ar: meta.ar || '', al: meta.al || '', by: meta.by || '' };
  const firstUntimed = lines.findIndex((l) => l.time == null);
  state.cursor = firstUntimed === -1 ? lines.length : firstUntimed;
  state.rawLyrics = lines.map((l) => l.text).join('\n');
  $('#lyricsInput').value = state.rawLyrics;
  applyingFromEditor = true;
  try { renderMeta(); renderLines(); } finally { applyingFromEditor = false; }
  save();
  setLrcStatus('✓ alterações aplicadas', true);
}

function updatePlayButton() { $('#playPause').textContent = player && player.playing ? '❚❚' : '▶'; }

let seeking = false;
function tick() {
  if (player && player.ready) {
    const t = player.time(), d = player.duration();
    $('#curTime').textContent = fmt(t);
    $('#durTime').textContent = fmt(d);
    if (!seeking && d) $('#seek').value = Math.round((t / d) * 1000);
    const pi = lineAt(t);
    if (pi !== playingIdx) {
      const prev = $(`#lines .line.playing`); prev && prev.classList.remove('playing');
      const cur = $(`#lines .line[data-i="${pi}"]`); cur && cur.classList.add('playing');
      if (cur && state.cursor >= state.lines.length && player.playing) {
        const box = $('#lines');
        box.scrollTo({ top: cur.offsetTop - box.offsetTop - box.clientHeight / 3, behavior: 'smooth' });
      }
      playingIdx = pi;
    }
    updateStage(false);
    if (player === ytPlayer) updatePlayButton();
  }
  requestAnimationFrame(tick);
}

/* ================= eventos ================= */
// abas da fonte
$$('.panel.left .tab').forEach((b) => b.addEventListener('click', () => switchSourceTab(b.dataset.src)));
// abas da direita
function switchView(v) {
  $$('.panel.right .tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#viewEdit').hidden = v !== 'edit';
  $('#viewSync').hidden = v !== 'sync';
  $('#viewLrc').hidden = v !== 'lrc';
  if (v === 'lrc') renderLrcView();
  if (v === 'edit' && !$('#lyricsInput').value) {
    $('#lyricsInput').value = state.rawLyrics || state.lines.map((l) => l.text).join('\n');
  }
  if (v === 'sync') scrollToCursor();
}
$$('.panel.right .tab').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));

$('#ytForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = youtubeId($('#ytUrl').value);
  if (!id) { showPlayerMsg('Não reconheci esse link do YouTube.'); return; }
  useYouTube(id);
});

$('#audioFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) useAudioFile(f); e.target.value = ''; });

// arrastar e soltar (áudio ou .lrc) em qualquer lugar da janela
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  const f = e.dataTransfer.files[0];
  if (!f) {
    const txt = e.dataTransfer.getData('text');
    const id = youtubeId(txt);
    if (id) { switchSourceTab('yt'); useYouTube(id); }
    return;
  }
  if (/\.(lrc|txt)$/i.test(f.name)) importLrcFile(f);
  else useAudioFile(f);
});

function importLrcFile(f) {
  f.text().then((txt) => {
    if (applyLyrics(txt, { fromFile: true })) {
      $('#lyricsInput').value = txt;
      switchView('sync');
      toast('Importado: ' + f.name);
    }
  });
}
$('#lrcFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importLrcFile(f); e.target.value = ''; });

$('#newProject').addEventListener('click', () => {
  if (state.lines.length && !confirm('Apagar a letra e as marcações atuais?')) return;
  state.lines = []; state.cursor = 0; state.rawLyrics = ''; state.meta = { ti: '', ar: '', al: '', by: '' };
  $('#lyricsInput').value = '';
  renderMeta(); renderLines(); save();
  switchView('edit');
});

$('#keepBlank').addEventListener('change', (e) => { state.keepBlank = e.target.checked; save(); });
$('#applyLyrics').addEventListener('click', () => {
  if (applyLyrics($('#lyricsInput').value)) switchView('sync');
});

// player
$('#playPause').addEventListener('click', () => { if (!requirePlayer()) return; player.playing ? player.pause() : player.play(); setTimeout(updatePlayButton, 50); });
const jump = (d) => { if (requirePlayer()) player.seek(player.time() + d); };
$('#back5').addEventListener('click', () => jump(-5));
$('#back2').addEventListener('click', () => jump(-2));
$('#fwd2').addEventListener('click', () => jump(2));
$('#fwd5').addEventListener('click', () => jump(5));
$('#rate').addEventListener('change', (e) => { const r = parseFloat(e.target.value); audioPlayer.setRate(r); ytPlayer.setRate(r); e.target.blur(); });
$('#seek').addEventListener('input', () => { seeking = true; });
$('#seek').addEventListener('change', (e) => {
  seeking = false;
  if (player && player.ready && player.duration()) player.seek((e.target.value / 1000) * player.duration());
  e.target.blur();
});

// metadados
[['#metaTi', 'ti'], ['#metaAr', 'ar'], ['#metaAl', 'al'], ['#metaBy', 'by']].forEach(([sel, k]) =>
  $(sel).addEventListener('input', (e) => { state.meta[k] = e.target.value; save(); }));
$('#reaction').addEventListener('input', (e) => { state.reaction = Math.max(0, parseFloat(e.target.value) || 0); save(); });
$('#shiftEarlier').addEventListener('click', () => shiftAll(-(parseFloat($('#shiftAmount').value) || 0)));
$('#shiftLater').addEventListener('click', () => shiftAll(parseFloat($('#shiftAmount').value) || 0));

// sincronização
$('#markBtn').addEventListener('click', (e) => { markLine(); e.currentTarget.blur(); });
$('#undoBtn').addEventListener('click', (e) => { undoMark(); e.currentTarget.blur(); });
$('#insertBlank').addEventListener('click', (e) => { insertBlank(); e.currentTarget.blur(); });

$('#lines').addEventListener('click', (e) => {
  const li = e.target.closest('.line'); if (!li || li.dataset.i == null) return;
  const i = +li.dataset.i, l = state.lines[i];
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'edit-time') return editTime(li, i);
  if (act === 'play') { if (requirePlayer()) { player.seek(Math.max(0, (l.time ?? 0) - 0.5)); player.play(); } return; }
  if (act === 'minus' || act === 'plus') {
    if (l.time == null) return;
    l.time = Math.max(0, l.time + (act === 'plus' ? 0.1 : -0.1));
    if (requirePlayer()) { player.seek(Math.max(0, l.time - 0.5)); player.play(); }
    renderLines(); save(); return;
  }
  if (act === 'now') { if (requirePlayer()) { l.time = Math.max(0, player.time() - state.reaction); renderLines(); save(); } return; }
  if (act === 'clear') { l.time = null; renderLines(); save(); return; }
  if (act === 'del') {
    state.lines.splice(i, 1);
    if (state.cursor > i) state.cursor--;
    renderLines(); save(); return;
  }
  if (e.target.closest('input')) return;
  // clique simples: torna esta a linha atual
  state.cursor = i;
  renderLines();
});

$('#lines').addEventListener('dblclick', (e) => {
  const span = e.target.closest('.text'); const li = e.target.closest('.line');
  if (!span || !li || li.dataset.i == null) return;
  const i = +li.dataset.i;
  const inp = document.createElement('input');
  inp.type = 'text'; inp.className = 'text-edit'; inp.value = state.lines[i].text;
  span.replaceWith(inp); inp.focus(); inp.select();
  const finish = (ok) => { if (ok) { state.lines[i].text = inp.value.trim(); save(); } renderLines(); };
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); ev.stopPropagation(); });
  inp.addEventListener('blur', () => finish(true), { once: true });
});

function editTime(li, i) {
  const btn = li.querySelector('.time');
  const inp = document.createElement('input');
  inp.type = 'text'; inp.className = 'time'; inp.value = state.lines[i].time != null ? fmt(state.lines[i].time) : '';
  inp.placeholder = 'mm:ss.xx';
  btn.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (ok) => {
    if (done) return; done = true;
    if (ok) {
      const v = inp.value.trim();
      if (!v) state.lines[i].time = null;
      else { const t = parseTime(v); if (t == null) toast('Formato inválido. Use mm:ss.xx'); else state.lines[i].time = t; }
      save();
    }
    renderLines();
  };
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); ev.stopPropagation(); });
  inp.addEventListener('blur', () => finish(true));
}

// LRC
$('#downloadLrc').addEventListener('click', downloadLrc);
$('#downloadLrc2').addEventListener('click', downloadLrc);
let lrcEditTimer = null;
$('#lrcOutput').addEventListener('input', () => {
  setLrcStatus('editando…');
  clearTimeout(lrcEditTimer);
  lrcEditTimer = setTimeout(applyLrcEditor, 400);
});
$('#lrcOutput').addEventListener('blur', () => {
  if (lrcEditTimer) { clearTimeout(lrcEditTimer); lrcEditTimer = null; applyLrcEditor(); }
});
$('#lrcOutput').addEventListener('keydown', (e) => e.stopPropagation());
$('#formatLrc').addEventListener('click', () => {
  if (lrcEditTimer) { clearTimeout(lrcEditTimer); lrcEditTimer = null; applyLrcEditor(); }
  // ordena por tempo; linhas ainda sem tempo vão para o fim
  const timed = state.lines.filter((l) => l.time != null).sort((a, b) => a.time - b.time);
  const untimed = state.lines.filter((l) => l.time == null);
  state.lines = [...timed, ...untimed];
  state.cursor = timed.length < state.lines.length ? timed.length : state.lines.length;
  renderLines(); save();
  renderLrcView({ force: true });
  toast('LRC ordenado e formatado');
});
$('#copyLrc').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(buildLrc()); toast('LRC copiado!'); }
  catch {
    const tmp = document.createElement('textarea');
    tmp.value = buildLrc(); document.body.appendChild(tmp); tmp.select();
    document.execCommand('copy'); tmp.remove(); toast('LRC copiado!');
  }
});

// teclado
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); downloadLrc(); return; }
  if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
  switch (e.key) {
    case ' ':
    case 'Spacebar':
      e.preventDefault(); if (!e.repeat) markLine(); break;
    case 'Backspace':
      e.preventDefault(); undoMark(); break;
    case 'p': case 'P': case 'k': case 'K':
      e.preventDefault(); $('#playPause').click(); break;
    case 'ArrowLeft': e.preventDefault(); jump(e.shiftKey ? -5 : -2); break;
    case 'ArrowRight': e.preventDefault(); jump(e.shiftKey ? 5 : 2); break;
    case 'ArrowUp': e.preventDefault(); moveCursor(-1); break;
    case 'ArrowDown': e.preventDefault(); moveCursor(1); break;
  }
});
// o iframe do YouTube rouba o foco ao ser clicado; devolvemos para a página para os atalhos continuarem funcionando
window.addEventListener('blur', () => setTimeout(() => {
  if (document.activeElement && document.activeElement.tagName === 'IFRAME') { document.activeElement.blur(); window.focus(); }
}, 0));

/* ================= início ================= */
if (location.protocol === 'file:') $('#fileWarning').hidden = false;
restore();
renderMeta();
$('#reaction').value = state.reaction;
$('#keepBlank').checked = state.keepBlank;
$('#lyricsInput').value = state.rawLyrics || '';
renderLines();
if (state.source && state.source.type === 'yt') useYouTube(state.source.id);
if (!state.lines.length) switchView('edit');
requestAnimationFrame(tick);
