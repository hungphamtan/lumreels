// UI 1 trang: lưới mẫu, ô nội dung, danh sách job. Không framework.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = {
    scheduled: 'Đã hẹn', queued: 'Đang chờ', generating: 'AI đang viết cảnh', waiting_agent: 'Chờ agent viết cảnh',
    previewing: 'Đang dựng preview', rendering: 'Đang render', done: 'Xong', error: 'Lỗi',
  };
  const RUNNING = ['queued', 'generating', 'previewing', 'rendering'];
  const CAT = { faceless: 'Faceless', ads: 'Quảng cáo', 'multi-style': 'Đa phong cách' };
  const MODE_LABEL = { auto: 'tự động', api: 'Claude API', claude: 'Claude Code', ollama: 'Ollama', manual: 'agent ngoài' };
  const fmtTime = (iso) => new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  // datetime-local trả giờ máy không múi giờ → đổi sang ISO có múi giờ để server hiểu đúng.
  const runAtValue = () => { const v = $('#runAt').value; return v ? new Date(v).toISOString() : undefined; };

  // Thời lượng: số giây (90, 90s) hoặc phút:giây (1:30). Cùng luật với generator/jobs.mjs parseDuration.
  const DUR_MIN = 3, DUR_MAX = 600;
  function parseDur(v) {
    const t = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '');
    if (!t) return { error: 'Nhập thời lượng, vd 8 hoặc 1:30' };
    let m, s;
    if ((m = /^(\d{1,4})(?:s|giây|giay)?$/.exec(t))) s = Number(m[1]);
    else if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(t))) s = Number(m[1]) * 60 + Number(m[2]);
    else if ((m = /^(\d{1,2})(?:m|p|phút|phut)$/.exec(t))) s = Number(m[1]) * 60;
    else return { error: 'Gõ số giây (90) hoặc phút:giây (1:30)' };
    if (s < DUR_MIN) return { error: 'Ngắn nhất 3 giây' };
    if (s > DUR_MAX) return { error: 'Dài nhất 10 phút (10:00)' };
    return { s };
  }
  const fmtDur = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  // Khoảng thời gian ước tính: "40–120 giây", "4–11 phút", "2–5 giờ"… (đơn vị theo đầu trên)
  const fmtRange = (a, b) => (b < 120 ? `${Math.round(a)}–${Math.round(b)} giây`
    : b < 7200 ? `${Math.max(1, Math.round(a / 60))}–${Math.round(b / 60)} phút` : `${(a / 3600).toFixed(1).replace('.', ',')}–${(b / 3600).toFixed(1).replace('.', ',')} giờ`);
  const durS = () => parseDur($('#duration').value).s;

  let templates = [];
  let selected = null;
  let cat = '';
  let pollTimer = null;
  const JOB_PAGE = 6;
  let showAll = false;
  let allJobsCount = 0;

  // ---------- bản mới ----------
  async function checkVersion(retry = 3) {
    let d;
    try { d = await (await fetch('/api/version')).json(); } catch { return; }
    const u = d && d.update;
    if (!u) { if (retry > 0) setTimeout(() => checkVersion(retry - 1), 8000); return; }
    const box = $('#update-banner');
    if (!box || !u.ok || !u.behind) return;
    const key = 'lumreels-hide-update-' + (u.upstream || '') + '-' + u.behind;
    try { if (localStorage.getItem(key)) return; } catch { /* bỏ qua */ }
    const t = box.querySelector('.ub-text');
    t.textContent = '';
    t.append(`Có ${u.behind} cập nhật mới cho LumReels${u.changes && u.changes[0] ? ' (' + u.changes[0] + (u.behind > 1 ? ', …' : '') + ')' : ''}. Tắt app rồi chạy lại `);
    const c = document.createElement('code'); c.textContent = 'npm start';
    t.append(c, ' để cập nhật.');
    box.hidden = false;
    box.querySelector('.ub-close').onclick = () => { box.hidden = true; try { localStorage.setItem(key, '1'); } catch { /* bỏ qua */ } };
  }
  setTimeout(checkVersion, 1500);

  // ---------- mẫu ----------
  async function loadTemplates() {
    $('#grid').innerHTML = '<div class="empty-grid">Đang tải mẫu…</div>';
    try {
      templates = await (await fetch('/api/templates')).json();
      renderGrid();
    } catch {
      $('#grid').innerHTML = '<div class="empty-grid">Không tải được danh sách mẫu. Kiểm tra server rồi tải lại trang.</div>';
    }
  }

  function renderGrid() {
    const q = $('#q').value.trim().toLowerCase();
    const readyOnly = $('#readyOnly').checked;
    const list = templates.filter((t) => (!cat || t.category === cat) && (!readyOnly || t.hasGuidance) &&
      (!q || `${t.name} ${t.genre} ${t.blurb}`.toLowerCase().includes(q) || t.id.includes(q)));
    const ready = templates.filter((t) => t.hasGuidance).length;
    $('#tplCount').textContent = `${ready}/${templates.length} mẫu dùng được`;
    if (!list.length) {
      $('#grid').innerHTML = '<div class="empty-grid">Không có mẫu khớp. Thử bỏ lọc hoặc đổi từ khoá.</div>';
      return;
    }
    $('#grid').innerHTML = list.map((t) => `
      <div class="tpl ${t.hasGuidance ? '' : 'off'} ${selected?.id === t.id ? 'sel' : ''}" data-id="${t.id}"
           role="button" tabindex="0" aria-disabled="${!t.hasGuidance}" aria-pressed="${selected?.id === t.id}"
           aria-label="Mẫu ${t.id}: ${esc(t.name)}${t.hasGuidance ? '' : ' (chưa có guidance, chưa dùng được)'}">
        ${t.thumb ? `<img class="thumb" src="${t.thumb}" alt="" loading="lazy" decoding="async" width="540" height="960">`
                  : '<div class="thumb ph">chưa có ảnh</div>'}
        <span class="badge ${t.hasGuidance ? 'ready' : ''}">${t.hasGuidance ? 'Sẵn sàng' : 'Chưa có guidance'}</span>
        ${t.video ? `<button class="play" data-play="${t.id}" aria-label="${t.videoKind === 'demo' ? 'Xem video demo' : 'Xem video tham chiếu'} mẫu ${t.id}"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>` : ''}
        <div class="meta"><div class="id">${t.id} · ${esc(CAT[t.category] || t.category)}</div><div class="t">${esc(t.name)}</div></div>
      </div>`).join('');
  }

  function pick(id) {
    const t = templates.find((x) => x.id === id);
    if (!t || !t.hasGuidance) return;
    selected = t;
    renderGrid();
    $('#picked').className = 'picked';
    window.dispatchEvent(new Event('lumreels:picked'));
    $('#picked').innerHTML = `${t.thumb ? `<img src="${t.thumb}" alt="">` : ''}<div><div class="t">${t.id} · ${esc(t.name)}</div><div class="d">${esc(t.blurb || t.genre || '')}</div></div>`;
    updateGo();
  }

  function openViewer(id) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    $('#vTitle').textContent = `${t.id} · ${t.name}`;
    $('#vDesc').textContent = (t.videoKind === 'demo' ? 'Video demo dựng bằng LumReels. ' : t.videoKind === 'ref' ? 'Video tham chiếu trên máy mày (không có trong repo). ' : '') + (t.blurb || '');
    const v = $('#vVideo');
    v.hidden = !t.video;
    if (t.video) { v.src = t.video; v.play().catch(() => {}); }
    $('#viewer').showModal();
  }
  function closeViewer() { const v = $('#vVideo'); v.pause(); v.removeAttribute('src'); v.load(); $('#viewer').close(); }

  // ---------- form ----------
  function updateGo() {
    const n = $('#content').value.length;
    $('#chars').textContent = n;
    const enough = $('#content').value.trim().length >= 10;
    const dur = !!durS();
    const ok = !!selected && enough && dur;
    $('#go').disabled = !ok;
    $('#go').title = !selected ? 'Chọn 1 mẫu trước' : !enough ? 'Nội dung tối thiểu 10 ký tự' : !dur ? 'Thời lượng chưa đúng' : '';
    const rw = $('#rewrite');
    rw.disabled = !ok || rwBusy;
    rw.title = rwBusy ? 'Đang viết lại…' : !selected ? 'Chọn 1 mẫu trước' : !enough ? 'Gõ nội dung trước (tối thiểu 10 ký tự)' : !dur ? 'Thời lượng chưa đúng' : '';
  }

  // ---------- thời lượng ----------
  function updateDur() {
    const r = parseDur($('#duration').value);
    $('#duration').setAttribute('aria-invalid', r.error ? 'true' : 'false');
    document.querySelectorAll('.pre').forEach((b) => b.classList.toggle('on', Number(b.dataset.dur) === r.s));
    const hint = $('#durHint');
    hint.classList.toggle('bad', !!r.error);
    hint.textContent = r.error ? r.error + '.' : r.s >= 60 ? `= ${r.s} giây (${fmtDur(r.s)}).` : `= ${r.s} giây. Gõ số giây (90) hoặc phút:giây (1:30).`;
    const warn = $('#durWarn');
    if (r.s > 60) {
      warn.hidden = false;
      warn.textContent = `Video dài ${fmtDur(r.s)}: render ước tính ${fmtRange(r.s / 8 * 20, r.s / 8 * 60)} (đo thực tế: video 8 giây mất 20–60 giây render), chưa tính lúc AI viết cảnh. `
        + `AI phải viết khoảng ${Math.round(r.s / 8)} cảnh nối nhau nên tốn token và chi phí hơn hẳn video 8 giây.`;
    } else warn.hidden = true;
    updateGo();
  }

  // ---------- viết lại kịch bản ----------
  let rwBusy = false;
  let rwResult = null; // bản AI vừa viết, chưa dùng
  let rwUndo = null;   // nội dung trước khi bấm "Dùng bản này"
  function rwShow(cls, html) { const b = $('#rwBox'); b.className = 'rw ' + cls; b.innerHTML = html; b.hidden = !html; }
  async function rewrite() {
    if (rwBusy || !selected) return;
    const dur = durS();
    rwBusy = true; rwResult = null;
    const btn = $('#rewrite');
    btn.classList.add('busy'); btn.querySelector('span').textContent = 'Đang viết lại';
    updateGo();
    rwShow('load', `Đang viết lại cho mẫu ${esc(selected.id)} · ${fmtDur(dur)}… (thường 20–60 giây)`);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 100_000);
    try {
      const r = await fetch('/api/rewrite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ templateId: selected.id, content: $('#content').value, durationS: dur }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
      rwResult = j;
      const eng = j.engine === 'api' ? 'Claude API' : j.engine === 'ollama' ? 'Ollama' : 'Claude Code';
      const cost = j.usage?.costUSD != null ? ` · ≈ $${Number(j.usage.costUSD).toFixed(3)}` : '';
      rwShow('', `<div class="rw-h"><span>Bản viết lại · mẫu ${esc(j.templateId)} · ${fmtDur(j.durationS)}</span><span class="eng">${eng}${cost}</span></div>
        <pre id="rwScript">${esc(j.script)}</pre>
        ${j.notes ? `<div class="rw-n">${esc(j.notes)}</div>` : ''}
        ${j.fallbackFrom ? `<div class="rw-n">Đã chuyển sang Claude Code vì ${esc(j.fallbackFrom)}.</div>` : ''}
        <div class="rw-a"><button type="button" class="use" data-rw="use">Dùng bản này</button><button type="button" data-rw="drop">Bỏ</button></div>`);
    } catch (e) {
      rwShow('err-box', esc(e.name === 'AbortError' ? 'Quá 100 giây chưa xong, đã dừng chờ. Bấm lại thử.' : e.message));
    } finally {
      clearTimeout(timer);
      rwBusy = false;
      btn.classList.remove('busy'); btn.querySelector('span').textContent = 'Viết lại kịch bản';
      updateGo();
    }
  }
  $('#rwBox').addEventListener('click', (e) => {
    const a = e.target.closest('[data-rw]')?.dataset.rw;
    if (!a) return;
    if (a === 'use' && rwResult) {
      rwUndo = $('#content').value;
      $('#content').value = rwResult.script.slice(0, 4000);
      rwResult = null;
      rwShow('', '<div class="rw-h"><span>Đã thay nội dung bằng bản viết lại.</span></div><div class="rw-a"><button type="button" data-rw="undo">Hoàn tác</button><button type="button" data-rw="close">Đóng</button></div>');
    } else if (a === 'undo' && rwUndo !== null) {
      $('#content').value = rwUndo; rwUndo = null;
      rwShow('', '');
    } else { rwResult = null; rwShow('', ''); }
    updateGo();
  });

  async function submit() {
    $('#formErr').textContent = '';
    const btn = $('#go');
    btn.disabled = true; btn.classList.add('busy'); btn.querySelector('span').textContent = 'Đang gửi';
    try {
      const r = await fetch('/api/jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: selected.id, content: $('#content').value, durationS: durS(), mode: $('#mode').value, model: $('#model').value, runAt: runAtValue(), audio: window.LumAudio?.value() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Tạo job lỗi');
      await loadJobs();
      document.getElementById('job-' + j.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      $('#formErr').textContent = e.message + '. Sửa rồi bấm lại.';
    } finally {
      btn.classList.remove('busy'); updateWhen(); updateGo();
    }
  }

  // ---------- jobs ----------
  async function loadJobs() {
    let jobs = [];
    try { jobs = await (await fetch('/api/jobs')).json(); } catch { return; }
    // log chi tiết cho job đang chạy
    allJobsCount = jobs.length;
    const detailed = await Promise.all(jobs.slice(0, showAll ? 60 : JOB_PAGE).map(async (j) =>
      (RUNNING.includes(j.status) || j.status === 'error' || j.status === 'waiting_agent')
        ? (await fetch('/api/jobs/' + j.id)).json().catch(() => j) : j));
    renderJobs(detailed);
    clearTimeout(pollTimer);
    if (jobs.some((j) => RUNNING.includes(j.status))) pollTimer = setTimeout(loadJobs, 2000);
    else if (jobs.some((j) => j.status === 'scheduled')) pollTimer = setTimeout(loadJobs, 10000);
  }

  function renderJobs(jobs) {
    const box = $('#jobs');
    if (!jobs.length) {
      box.innerHTML = '<div class="no-jobs">Chưa có video nào. Chọn mẫu, dán nội dung rồi bấm <b>Dựng video</b>.</div>';
      return;
    }
    // giữ video đang phát, không vẽ lại job không đổi
    const prev = new Map([...box.querySelectorAll('.job')].map((el) => [el.id, el.dataset.sig]));
    const html = jobs.map((j) => {
      const sig = `${j.status}|${j.updatedAt}`;
      if (prev.get('job-' + j.id) === sig && j.status === 'done') return null;
      return { id: j.id, sig, html: jobHtml(j) };
    });
    const frag = [];
    jobs.forEach((j, i) => {
      const h = html[i];
      if (!h) frag.push(document.getElementById('job-' + j.id));
      else { const d = document.createElement('div'); d.innerHTML = h.html.trim(); const el = d.firstChild; el.dataset.sig = h.sig; frag.push(el); }
    });
    if (allJobsCount > frag.length) {
      const more = document.createElement('button');
      more.className = 'more'; more.type = 'button'; more.dataset.sig = 'more';
      more.textContent = showAll ? 'Thu gọn' : `Xem thêm (${allJobsCount - frag.length} video cũ hơn)`;
      more.addEventListener('click', () => { showAll = !showAll; loadJobs(); });
      frag.push(more);
    } else if (showAll && allJobsCount > JOB_PAGE) {
      const less = document.createElement('button'); less.className = 'more'; less.type = 'button'; less.textContent = 'Thu gọn';
      less.addEventListener('click', () => { showAll = false; loadJobs(); }); frag.push(less);
    }
    box.replaceChildren(...frag);
  }

  function jobHtml(j) {
    const running = RUNNING.includes(j.status);
    const media = j.links?.mp4
      ? `<video src="${j.links.mp4}" controls playsinline preload="metadata" ${j.links.preview ? '' : ''}></video>`
      : j.links?.preview ? `<img src="${j.links.preview}?v=${encodeURIComponent(j.updatedAt)}" alt="Preview 16 khung">`
      : `<span>${running ? 'Đang dựng…' : j.status === 'waiting_agent' ? 'Chờ cảnh' : 'Chưa có hình'}</span>`;
    const last = (j.log || []).slice(-1)[0] || '';
    const out = j.output ? `${j.output.width}×${j.output.height} · ${j.output.fps} · ${Number(j.output.duration).toFixed(1)}s` : '';
    return `<article class="job" id="job-${j.id}">
      <div class="media">${media}</div>
      <div>
        <div class="head"><span class="st ${j.status} ${running ? 'run' : ''}">${STATUS[j.status] || j.status}</span>
          <span class="tt">Mẫu ${j.templateId} · ${esc(j.templateTitle || '')}</span></div>
        <div class="jid">${j.id} · ${fmtDur(j.durationS)} · ${MODE_LABEL[j.engine || j.mode] || j.mode}${j.model && j.model.alias && (j.engine || j.mode) !== 'manual' ? ' · ' + esc(j.model.alias) : ''} ${out ? '· ' + out : ''}</div>
        ${j.status === 'scheduled' ? `<div class="cost">Hẹn dựng lúc ${fmtTime(j.runAt)}</div>` : ''}
        ${j.usage ? `<div class="cost">API: ${(j.usage.inputTokens / 1000).toFixed(1)}k vào · ${(j.usage.outputTokens / 1000).toFixed(1)}k ra · ≈ $${j.usage.costUSD.toFixed(3)}</div>` : ''}
        ${j.output?.exported ? `<div class="cost">Đã chép ra: ${esc(j.output.exported)}</div>` : ''}
        <div class="content">${esc(j.content)}</div>
        ${running && last ? `<div class="jid">${esc(last)}</div>` : ''}
        ${j.status === 'error' ? `<div class="errmsg">${esc(j.error || 'Lỗi không rõ')}. Xem log, sửa cảnh rồi bấm Render lại.</div>` : ''}
        ${j.status === 'waiting_agent' ? `<div class="cmd">Agent đọc: ${esc(j.paths?.prompt)}\nViết: ${esc(j.paths?.scene)}\nRồi chạy: node cli.mjs render ${j.id}</div>` : ''}
        <div class="links">
          ${j.links?.mp4 ? `<a href="${j.links.mp4}" download>Tải MP4</a>` : ''}
          ${j.links?.preview ? `<a href="${j.links.preview}" target="_blank" rel="noopener">Preview 16 khung</a>` : ''}
          <a href="${j.links?.prompt}" target="_blank" rel="noopener">Prompt</a>
          ${j.links?.brief ? `<a href="${j.links.brief}" target="_blank" rel="noopener">Brief</a>` : ''}
          ${['waiting_agent', 'error', 'done'].includes(j.status) ? `<button data-render="${j.id}">${j.status === 'done' ? 'Render lại' : 'Render'}</button>` : ''}
        </div>
        ${j.log?.length ? `<details class="log"><summary>Log (${j.log.length} dòng)</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : ''}
      </div>
    </article>`;
  }

  async function rerender(id) {
    await fetch(`/api/jobs/${id}/render`, { method: 'POST' });
    loadJobs();
  }

  // ---------- sự kiện ----------
  $('#grid').addEventListener('click', (e) => {
    const play = e.target.closest('[data-play]');
    if (play) { e.stopPropagation(); openViewer(play.dataset.play); return; }
    const card = e.target.closest('.tpl');
    if (card) pick(card.dataset.id);
  });
  $('#grid').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('tpl')) { e.preventDefault(); pick(e.target.dataset.id); }
  });
  $('#q').addEventListener('input', renderGrid);
  $('#readyOnly').addEventListener('change', renderGrid);
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    cat = c.dataset.cat;
    document.querySelectorAll('.chip').forEach((x) => { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', x === c); });
    renderGrid();
  }));
  $('#content').addEventListener('input', updateGo);
  $('#rewrite').addEventListener('click', rewrite);
  $('#duration').addEventListener('input', updateDur);
  document.querySelectorAll('.pre').forEach((b) => b.addEventListener('click', () => { $('#duration').value = b.dataset.dur; updateDur(); }));
  $('#go').addEventListener('click', submit);
  $('#vClose').addEventListener('click', closeViewer);
  $('#viewer').addEventListener('cancel', (e) => { e.preventDefault(); closeViewer(); });
  $('#jobs').addEventListener('click', (e) => { const b = e.target.closest('[data-render]'); if (b) { b.disabled = true; rerender(b.dataset.render); } });

  function updateWhen() {
    const v = $('#runAt').value;
    const btn = $('#go').querySelector('span');
    if (!btn.closest('.busy')) btn.textContent = v ? 'Hẹn dựng video' : 'Dựng video';
    $('#clearAt').hidden = !v;
  }
  $('#runAt').addEventListener('input', updateWhen);
  $('#clearAt').addEventListener('click', () => { $('#runAt').value = ''; updateWhen(); });
  updateWhen();

  let cfg = {};
  const modeHint = () => {
    const m = $('#mode').value;
    $('#modeHint').textContent = {
      auto: `Tự động: đang dùng ${MODE_LABEL[cfg.autoResolves] || '…'}.`,
      api: 'Gọi Claude API bằng khoá trong .env (tốn tiền theo token, ghi chi phí vào job).',
      claude: 'Chạy Claude Code trên máy này (dùng gói Claude của mày).',
      manual: 'Chỉ tạo đề bài; agent bên ngoài (MCP/CLI) viết cảnh rồi gọi render.',
    }[m] + (cfg.outputDir ? ' Xong sẽ chép MP4 ra thư mục xuất.' : '');
  };
  $('#mode').addEventListener('change', modeHint);
  // Model: tự chọn = Opus cho mẫu 3D/shader, Sonnet cho mẫu 2D (rẻ hơn, đủ tốt cho DOM/SVG/Canvas)
  const MODEL_NAME = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
  const heavy = (t) => (t?.technique || []).some((x) => /three|webgl|shader/i.test(x));
  function modelHint() {
    const m = $('#model').value;
    const rec = selected ? (heavy(selected) ? 'opus' : 'sonnet') : null;
    const recTxt = rec ? `Mẫu này ${heavy(selected) ? 'dựng 3D/shader' : 'là 2D'} → đề xuất ${MODEL_NAME[rec]}.` : 'Chọn mẫu để xem đề xuất.';
    const opt = $('#model').querySelector('[value=auto]');
    opt.textContent = rec ? `Tự chọn theo mẫu (${MODEL_NAME[rec]})` : 'Tự chọn theo mẫu';
    const warn = m === 'haiku' && rec === 'opus' ? ' Haiku hay làm phẳng cảnh 3D, nên dùng Opus.' : m !== 'auto' && rec && m !== rec ? ` (đang chọn ${MODEL_NAME[m]} thay vì đề xuất)` : '';
    $('#modelHint').textContent = recTxt + warn + ' Agent ngoài thì model do agent đó quyết.';
  }
  $('#model').addEventListener('change', modelHint);
  window.addEventListener('lumreels:picked', modelHint);
  modelHint();
  fetch('/api/config').then((r) => r.json()).then((c) => {
    cfg = c;
    $('#mode').value = c.defaultMode;
    if (!c.claudeAvailable) $('#mode').querySelector('[value=claude]').disabled = true;
    if (!c.apiAvailable) $('#mode').querySelector('[value=api]').disabled = true;
    modeHint();
  }).catch(() => {});
  updateDur();
  loadTemplates();
  loadJobs();
})();
