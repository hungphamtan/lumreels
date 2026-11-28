// Chế độ "api": gọi thẳng Anthropic Messages API (SDK @anthropic-ai/sdk, anthropic-version 2026-10-21 là mặc định của SDK).
//  1) GEN_MODEL (mặc định claude-haiku-5-5) viết brief.json + scene/index.html từ PROMPT.md + ảnh lưới mẫu gốc.
//  2) Engine preview → REVIEW_MODEL (mặc định claude-opus-5-5) nhìn preview.jpg cạnh ref-sheet.jpg, đối chiếu §12 Tự kiểm,
//     trả "OK" hoặc bản HTML sửa. Tối đa 2 vòng.
// Khoá lấy từ ANTHROPIC_API_KEY (.env). Không bao giờ ghi khoá ra log/file.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config, costOf } from './config.mjs';
import { preview } from '../engine/preview.mjs';
import { lintScene, syncLib } from '../engine/lib.mjs';

const API_NOTE = `

---
# Chế độ API (đọc kỹ, thay cho bước 4–7 ở trên)
Mày không chạy được lệnh. Hệ thống sẽ tự chạy preview và gửi lại ảnh cho vòng duyệt.
Trả lời ĐÚNG 2 khối code, không gì khác:
1. \`\`\`json … \`\`\` = nội dung brief.json
2. \`\`\`html … \`\`\` = TOÀN BỘ file scene/index.html (tự chứa, theo AUTHORING).
Ảnh đính kèm là lưới 4×4 khung của video mẫu gốc (đọc trái→phải, trên→dưới, cách nhau duration/16 giây) để mày bám phong cách.`;

function img(file) {
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(file).toString('base64') } };
}
function textOf(msg) {
  return (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}
export function block(text, lang) {
  const re = new RegExp('```' + lang + '\\s*\\n([\\s\\S]*?)\\n```', 'i');
  const m = text.match(re);
  if (m) return m[1];
  if (lang === 'html') { // khối cuối bị cắt / không đóng
    const i = text.search(/```html\s*\n/i);
    if (i >= 0) return text.slice(text.indexOf('\n', i) + 1).replace(/```\s*$/, '');
    const d = text.indexOf('<!doctype html');
    if (d >= 0) return text.slice(d);
  }
  return null;
}

export async function runApi(job, dir, prompt, log, saveUsage = () => {}) {
  if (!config.hasApiKey()) return { ok: false, error: 'Thiếu ANTHROPIC_API_KEY trong .env' };
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });
  const usage = { calls: [], inputTokens: 0, outputTokens: 0, costUSD: 0 };
  const record = (model, purpose, u) => {
    const c = costOf(model, u);
    usage.calls.push({ model, purpose, input_tokens: u.input_tokens, output_tokens: u.output_tokens,
      cache_read_input_tokens: u.cache_read_input_tokens || 0, cache_creation_input_tokens: u.cache_creation_input_tokens || 0, costUSD: +c.toFixed(5) });
    usage.inputTokens += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    usage.outputTokens += u.output_tokens || 0;
    usage.costUSD = +(usage.costUSD + c).toFixed(5);
    saveUsage(usage);
    log(`api ${purpose}: ${model} in ${u.input_tokens}+${u.cache_read_input_tokens || 0}c out ${u.output_tokens} ≈ $${c.toFixed(4)} (tổng $${usage.costUSD.toFixed(4)})`);
  };
  const call = async (model, purpose, content, maxTokens = 64000) => {
    const msg = await client.messages.stream({
      model, max_tokens: maxTokens,
      messages: [{ role: 'user', content }],
    }).finalMessage();
    record(model, purpose, msg.usage);
    if (msg.stop_reason === 'refusal') throw new Error(`${model} từ chối (${msg.stop_details?.category || 'không rõ'})`);
    if (msg.stop_reason === 'max_tokens') log(`api ${purpose}: chạm max_tokens, đầu ra có thể bị cắt`);
    return textOf(msg);
  };

  const refSheet = path.join(dir, 'ref-sheet.jpg');
  const hasRef = fs.existsSync(refSheet);
  const sceneDir = path.join(dir, 'scene');
  const writeScene = (html) => {
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'index.html'), html);
    syncLib(sceneDir);
    return lintScene(sceneDir);
  };

  try {
    // ---- 1. sinh cảnh ----
    const genModel = job.model?.id || config.genModel();
    log(`api: sinh cảnh bằng ${genModel}`);
    const genContent = [...(hasRef ? [img(refSheet)] : []), { type: 'text', text: prompt + API_NOTE }];
    let text = await call(genModel, 'sinh cảnh', genContent);
    const brief = block(text, 'json');
    if (brief) fs.writeFileSync(path.join(dir, 'brief.json'), brief);
    let html = block(text, 'html');
    if (!html) return { ok: false, error: 'GEN_MODEL không trả khối ```html' };
    let lint = writeScene(html);
    if (lint.errors.length) { // 1 lần sửa lỗi kiểm tĩnh
      log('api: kiểm tĩnh lỗi → nhờ sửa: ' + lint.errors.join('; '));
      text = await call(genModel, 'sửa lỗi kiểm tĩnh', [{ type: 'text', text: prompt + API_NOTE + '\n\n---\n# Bản mày vừa viết bị engine từ chối\nLỗi:\n- ' + lint.errors.join('\n- ') + '\n\nBản cũ:\n```html\n' + html + '\n```\nTrả lại brief (```json) và TOÀN BỘ html đã sửa (```html).' }]);
      html = block(text, 'html') || html;
      lint = writeScene(html);
      if (lint.errors.length) return { ok: false, error: 'cảnh vẫn lỗi kiểm tĩnh: ' + lint.errors.join('; ') };
    }

    // ---- 2. duyệt bằng ảnh preview, tối đa 2 vòng ----
    const reviewModel = config.reviewModel();
    const rounds = config.maxReviewRounds();
    for (let round = 1; round <= rounds; round++) {
      const pv = await preview(sceneDir, path.join(dir, 'preview.jpg'), log);
      if (!pv.ok) {
        log(`api: preview lỗi vòng ${round}: ${pv.errors.join('; ')}`);
      }
      const content = [
        { type: 'text', text: 'ẢNH 1: preview.jpg — lưới 4×4 khung của cảnh vừa dựng.' },
        ...(pv.ok ? [img(path.join(dir, 'preview.jpg'))] : []),
        ...(hasRef ? [{ type: 'text', text: 'ẢNH 2: ref-sheet.jpg — lưới 4×4 của video mẫu gốc.' }, img(refSheet)] : []),
        { type: 'text', text: prompt + `

---
# Việc của mày bây giờ: DUYỆT (vòng ${round}/${rounds})
Cảnh hiện tại (scene/index.html):
\`\`\`html
${html}
\`\`\`
${pv.ok ? '' : 'Preview KHÔNG chạy được, lỗi: ' + pv.errors.join('; ') + '\n'}
So ẢNH 1 với ẢNH 2 và guidance. Trả lời từng câu §12 "Tự kiểm" (có/không) + soát: chữ tiếng Việt đủ dấu không bị cắt/đè, số liệu đúng brief, không phần tử tràn khung, cùng chất với mẫu.
- Nếu mọi câu đều "có" và không có lỗi rõ: viết danh sách kiểm rồi dòng cuối đúng chữ: KẾT LUẬN: OK
- Nếu có lỗi: viết danh sách kiểm ngắn, rồi trả TOÀN BỘ index.html đã sửa trong 1 khối \`\`\`html. Giữ nguyên contract AUTHORING (VideoScene.define, ./lib, không gọi mạng).` },
      ];
      const r = await call(reviewModel, `duyệt vòng ${round}`, content);
      const fixed = block(r, 'html');
      const verdict = r.split('\n').filter((l) => /KẾT LUẬN/i.test(l)).pop() || '';
      log(`api: duyệt vòng ${round}: ${fixed ? 'có bản sửa' : verdict || 'không có bản sửa'}`);
      fs.writeFileSync(path.join(dir, `review-${round}.md`), r.replace(/```html[\s\S]*?```/i, '```html\n(… html đã ghi vào scene/index.html …)\n```'));
      if (!fixed || /KẾT LUẬN:\s*OK/i.test(r) && !fixed) break;
      const l2 = writeScene(fixed);
      if (l2.errors.length) {
        log('api: bản sửa lỗi kiểm tĩnh, giữ bản trước: ' + l2.errors.join('; '));
        writeScene(html);
        break;
      }
      html = fixed;
    }
    return { ok: true, usage };
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `API ${e.status ?? ''} ${e.name}: ${String(e.message).slice(0, 300)}` : e.message;
    return { ok: false, error: msg, usage };
  }
}
