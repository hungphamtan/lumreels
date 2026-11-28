#!/usr/bin/env node
// CLI cho người và AI agent.
//   node cli.mjs make --template 009 --content <file|chuỗi> [--duration 8] [--mode manual|agent|claude|api|ollama|auto] [--at 2026-11-28T07:00] [--json]
//   node cli.mjs rewrite --template 009 --content <file|chuỗi> [--duration 30] [--engine auto|api|claude|ollama] [--json]
//   node cli.mjs run-due            (chạy các job hẹn giờ đã tới giờ — cho Windows Task Scheduler)
//   node cli.mjs render <jobId> [--quality draft|looks|delivery] [--audio file]
//   node cli.mjs audio <jobId> [--export]   (trộn + ghép tiếng theo scene/audio.json, không render lại hình)
//   node cli.mjs list [--json]
//   node cli.mjs show <jobId>
//   node cli.mjs templates [--json]
//   node cli.mjs edit <video> --style <id> [--music file] [--content "dặn thêm"] [--names "Lumfin, …"] [--draft] [--llm off] [--json]
//   node cli.mjs edit-revise <editId> "<lời sửa>" [--file f]   ·   edit-show <editId>   ·   edit-run <editId>   ·   edit-rm <editId>
import fs from 'node:fs';
import path from 'node:path';
import { createJob, runJob, renderJob, runDue, listJobs, readJob, readLog, jobPaths, loadCatalog, hasGuidance, exportOutput } from './generator/jobs.mjs';
import { parseArgs, probe } from './engine/lib.mjs';
import { rewriteScript } from './generator/rewrite.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const { pos, opt } = parseArgs(rest);
const out = (o) => console.log(opt.json ? JSON.stringify(o, null, 2) : o);
/** --music <style|auto|none> --voice <tên|auto|none> --no-sfx → {music, voice, sfx}; trường không truyền = undefined (giữ như cũ). */
const audioOpts = () => ({ music: opt.music === true ? undefined : opt.music, voice: opt.voice === true ? undefined : opt.voice, sfx: opt['no-sfx'] ? false : opt.sfx ? true : undefined });

function usage() {
  console.log(`LumReels CLI
  make --template <id> --content <file|chuỗi> [--duration 8] [--mode manual|claude|api|ollama|auto] [--model auto|opus|sonnet|haiku] [--at <giờ>] [--json]
       --music <style|auto|none> --voice <tên giọng|auto|none> --no-sfx : âm thanh (mặc định auto, auto, có sfx)
       --duration: 3 giây → 10 phút, số giây (90) hoặc phút:giây (1:30, 10:00). Mặc định 8.
       manual (mặc định): ghi jobs/<id>/PROMPT.md, job ở trạng thái waiting_agent. Agent viết
                          jobs/<id>/brief.json + scene/index.html rồi gọi: node cli.mjs render <id>
       claude: chạy Claude Code headless sinh cảnh, rồi tự render.
       api: gọi Anthropic API (ANTHROPIC_API_KEY trong .env). auto: api → claude → manual.
       ollama: model cục bộ (OLLAMA_MODEL, mặc định qwen2.5:7b), chỉ chữ, không duyệt ảnh. Chọn tay, auto không dùng.
       --at 2026-11-28T07:00 : hẹn giờ (giờ máy). Job ở trạng thái scheduled; server đang bật tự chạy,
                              hoặc Task Scheduler gọi: node cli.mjs run-due
  rewrite --template <id> --content <file|chuỗi> [--duration 8] [--engine auto|api|claude|ollama] [--json]
                       viết lại nội dung thành kịch bản hợp mẫu + thời lượng (in ra, không tạo job)
  run-due              chạy mọi job hẹn giờ đã tới giờ
  run <jobId>          chạy trọn 1 job (sinh cảnh + render), bỏ qua giờ hẹn
  render <jobId> [--quality draft|looks|delivery] [--audio file]   preview.jpg + out.mp4
                       (có scene/audio.json thì tự trộn nhạc + sfx + lời và ghép vào out.mp4)
  audio <jobId> [--music <style|auto|none>] [--voice <tên|auto|none>] [--no-sfx] [--export] [--json]
                       trộn tiếng mới theo scene/audio.json (+ tuỳ chọn) và ghép vào hình đã dựng, KHÔNG render lại hình.
                       out.mp4 = bản mới nhất, bản cũ → versions/out-<n>.mp4, hình không tiếng: out.silent.mp4.
                       Chọn giọng mà chưa có lời đọc → AI viết lời ngắn. --export: chép ra OUTPUT_DIR
  audio-options [--json]   style nhạc + giọng đọc có trên máy
  list [--json]        danh sách job
  show <jobId>         trạng thái + log + đường dẫn
  templates [--json]   mẫu nào đã có guidance
  edit <video> --style <id> [--music file] [--content "dặn thêm"] [--names "tên riêng, …"] [--draft] [--llm off] [--json]
                       dựng lại video tự quay theo thẻ kiểu edit (edit-styles/<id>.md) → edits/<id>/out.mp4
                       cắt ngập ngừng/nói lại (LLM), phụ đề tiếng Việt, zoom, reframe 9:16, nhạc tự hạ, sfx, −14 LUFS.
                       --draft: phụ đề PIL vẽ thẳng (nhanh), mặc định phụ đề HyperFrames. Cài trước: node edit/setup.mjs
  edit-revise <editId> "<lời>" | --file <f>   sửa bằng lời ("bỏ 3 giây đầu", "zoom ít lại") rồi render lại, không phân tích lại
  edit-show <editId> [--json]     trạng thái, tiến độ, chữ LLM đã sửa, log
  edit-run <editId>               chạy 1 edit đã tạo (MCP/REST dùng)
  edit-rm <editId>                xoá hẳn 1 edit (thư mục edits/<id>)`);
}

const readContent = (c) => (fs.existsSync(c) && fs.statSync(c).isFile() ? fs.readFileSync(c, 'utf8') : c);

try {
  if (cmd === 'rewrite') {
    if (!opt.template || !opt.content) { usage(); process.exit(2); }
    const r = await rewriteScript({ templateId: String(opt.template), content: readContent(String(opt.content)), durationS: opt.duration === true ? undefined : opt.duration, engine: typeof opt.engine === 'string' ? opt.engine : undefined });
    if (opt.json) out(r);
    else {
      console.log(r.script + (r.notes ? `\n\n--- ghi chú ---\n${r.notes}` : ''));
      console.error(`\n(engine ${r.engine}${r.fallbackFrom ? ', sau khi ' + r.fallbackFrom : ''}${r.usage ? `, ${r.usage.inputTokens} token vào / ${r.usage.outputTokens} ra${r.usage.costUSD != null ? ` ≈ $${r.usage.costUSD}` : ''}` : ''})`);
    }
    process.exit(0);
  } else if (cmd === 'make') {
    if (!opt.template || !opt.content) { usage(); process.exit(2); }
    const content = readContent(String(opt.content));
    const mode = opt.mode || process.env.VIDEOAI_CLI_MODE || 'manual';
    const job = createJob({ templateId: String(opt.template), content, durationS: opt.duration === true ? undefined : opt.duration, mode, model: typeof opt.model === 'string' ? opt.model : undefined, runAt: opt.at, source: 'cli',
      audio: (({ music, voice, sfx }) => ({ music: music ?? 'auto', voice: voice ?? 'auto', sfx: sfx ?? true }))(audioOpts()) });
    const p = jobPaths(job.id);
    const done = await runJob(job.id);
    if (opt.json) out({ ...done, paths: p });
    else {
      console.log(`job: ${job.id}  trạng thái: ${done.status}`);
      if (done.status === 'scheduled') console.log(`Hẹn chạy lúc: ${new Date(done.runAt).toLocaleString('vi-VN')} — server đang bật sẽ tự chạy, hoặc: node cli.mjs run-due`);
      else if (done.status === 'waiting_agent') {
        console.log(`Prompt: ${p.prompt}\nViết: ${p.scene}\\index.html (+ brief.json)\nRồi chạy: node cli.mjs render ${job.id}`);
      } else if (done.status === 'done') console.log(`MP4: ${p.mp4}\nPreview: ${p.preview}`);
      else if (done.error) console.log('Lỗi: ' + done.error);
    }
    process.exit(done.status === 'error' ? 1 : 0);
  } else if (['edit', 'edit-run', 'edit-revise', 'edit-show', 'edit-rm'].includes(cmd)) {
    const E = await import('./edit/jobs.mjs');
    const log = opt.json ? () => {} : console.log;
    let r;
    if (cmd === 'edit-rm') {
      if (!pos[0]) { usage(); process.exit(2); }
      E.deleteEdit(pos[0]);
      console.log('đã xoá edit ' + pos[0]);
      process.exit(0);
    }
    if (cmd === 'edit-show') {
      const v = pos[0] && E.editView(pos[0]);
      if (!v) { console.error('không thấy edit ' + (pos[0] || '')); process.exit(1); }
      if (opt.json) out(v);
      else {
        console.log(`${v.id} · ${v.status}${v.step ? ` · ${v.step} ${v.pct}%` : ''}`);
        console.log(`MP4: ${v.files.out || '-'}`);
        if (v.fixes.length) console.log('Chữ LLM sửa: ' + v.fixes.map((f) => `${f.heard} → ${f.text || '(ẩn)'}`).join(', '));
        console.log((v.log || []).slice(-8).join('\n'));
      }
      process.exit(0);
    }
    if (cmd === 'edit') {
      if (!pos[0]) { usage(); process.exit(2); }
      const job = await E.createEdit({ video: pos[0], style: typeof opt.style === 'string' ? opt.style : 'sach-gon', music: typeof opt.music === 'string' ? opt.music : undefined,
        content: typeof opt.content === 'string' ? readContent(opt.content) : undefined, names: typeof opt.names === 'string' ? opt.names : undefined,
        draft: !!opt.draft, llm: opt.llm === 'off' ? 'off' : 'on' });
      r = await E.runEditJob(job.id, { log });
    } else if (cmd === 'edit-run') {
      if (!pos[0]) { usage(); process.exit(2); }
      r = await E.runEditJob(pos[0], { log });
    } else {
      // lời sửa: đối số, hoặc --file <đường dẫn> (MCP dùng: lời bắt đầu bằng "--" không bị hiểu nhầm thành cờ)
      const text = typeof opt.file === 'string' ? fs.readFileSync(opt.file, 'utf8') : pos.slice(1).join(' ');
      if (!pos[0] || !text.trim()) { usage(); process.exit(2); }
      r = await E.reviseEditJob(pos[0], text, { log });
    }
    if (opt.json) out(E.editView(r.id));
    else console.log(r.ok ? [`edit: ${r.id}`, `MP4: ${r.out}`, `EDL: ${r.edl}`, `Xem trước: ${path.join(r.dir, 'preview.jpg')}`].join('\n') : 'Lỗi: ' + r.error);
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === 'render') {
    if (!pos[0]) { usage(); process.exit(2); }
    const done = await renderJob(pos[0], { quality: opt.quality || 'looks', audio: opt.audio });
    const p = jobPaths(pos[0]);
    if (opt.json) out({ ...done, paths: p });
    else {
      console.log(`job: ${done.id}  trạng thái: ${done.status}${done.error ? '  lỗi: ' + done.error : ''}`);
      if (done.status === 'done') console.log(`MP4: ${p.mp4}\nPreview: ${p.preview}`);
    }
    process.exit(done.status === 'done' ? 0 : 1);
  } else if (cmd === 'audio') {
    // Trộn tiếng mới + ghép vào hình đã dựng, KHÔNG render lại hình. Bản cũ (nếu có tiếng) → versions/out-<n>.mp4.
    if (!pos[0]) { usage(); process.exit(2); }
    const { reAudio } = await import('./generator/audio-job.mjs');
    const res = await reAudio(pos[0], audioOpts(), { log: (l) => console.log(l), exportOut: !!opt.export });
    if (opt.json) out(res);
    else console.log(`MP4: ${jobPaths(pos[0]).mp4} (bản ${res.version})${res.warnings.length ? `
${res.warnings.length} cảnh báo âm thanh (xem trên)` : ''}`);
    process.exit(0);
  } else if (cmd === 'audio-options') {
    const { audioOptions } = await import('./engine/audio/prefs.mjs');
    const o = audioOptions();
    if (opt.json) out(o);
    else {
      console.log('Nhạc: ' + o.music.map((m) => m.id).join(', '));
      console.log('Giọng: ' + o.voices.map((v) => v.id).join(', '));
      if (o.hint) console.log(o.hint);
    }
  } else if (cmd === 'run') {
    // Chạy trọn 1 job (sinh cảnh theo chế độ + render). MCP dùng lệnh này ở tiến trình tách riêng.
    if (!pos[0]) { usage(); process.exit(2); }
    const done = await runJob(pos[0], { force: true });
    if (opt.json) out(done); else console.log(`job: ${done.id}  trạng thái: ${done.status}${done.error ? '  lỗi: ' + done.error : ''}`);
    process.exit(done.status === 'error' ? 1 : 0);
  } else if (cmd === 'run-due') {
    const res = await runDue({ log: (l) => console.log(l) });
    if (opt.json) out(res); else if (!res.length) console.log('Không có job hẹn giờ nào tới giờ.'); else for (const r of res) console.log(`${r.id}  ${r.status}${r.error ? '  ' + r.error : ''}`);
    process.exit(res.some((r) => r.status === 'error') ? 1 : 0);
  } else if (cmd === 'list') {
    const jobs = listJobs();
    if (opt.json) out(jobs);
    else for (const j of jobs) console.log(`${j.id}  ${j.status.padEnd(13)} ${j.templateId}  ${j.content.slice(0, 50).replace(/\s+/g, ' ')}`);
  } else if (cmd === 'show') {
    const j = readJob(pos[0] || '');
    if (!j) { console.error('Không thấy job'); process.exit(1); }
    out({ ...j, paths: jobPaths(j.id), log: readLog(j.id, 40) });
  } else if (cmd === 'templates') {
    const list = loadCatalog().map((t) => ({ id: t.id, name: t.name, category: t.category, genre: t.genre, technique: t.technique, difficulty: t.difficulty, guidance: hasGuidance(t.id) }));
    if (opt.json) out(list);
    else for (const t of list) console.log(`${t.id} ${t.guidance ? '✓' : ' '} [${t.category}] ${t.name}`);
  } else usage();
} catch (e) {
  console.error('Lỗi: ' + e.message);
  process.exit(1);
}
