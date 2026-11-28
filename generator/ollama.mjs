// Chế độ "ollama": chạy model cục bộ qua Ollama (http://localhost:11434), không cần ANTHROPIC_API_KEY.
// Chỉ có chữ, không có ảnh: không duyệt ảnh preview như chế độ api. Sinh cảnh → kiểm tĩnh (1 lần sửa) → render.
// Biến .env: OLLAMA_HOST (mặc định http://127.0.0.1:11434), OLLAMA_MODEL (mặc định qwen2.5:7b),
// OLLAMA_NUM_CTX (mặc định 16384), OLLAMA_TIMEOUT_MS (mặc định 30 phút/lần gọi).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { lintScene, syncLib } from '../engine/lib.mjs';
import { block } from './api.mjs';

export const ollamaConfig = {
  host: () => (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
  model: () => process.env.OLLAMA_MODEL || 'qwen2.5:7b',
  numCtx: () => Number(process.env.OLLAMA_NUM_CTX) || 16384,
  timeoutMs: () => Number(process.env.OLLAMA_TIMEOUT_MS) || 30 * 60 * 1000,
};

const OLLAMA_NOTE = `

---
# Chế độ Ollama (đọc kỹ, thay cho bước 4–7 ở trên)
Mày không chạy được lệnh và không có ảnh mẫu. Hệ thống sẽ tự chạy kiểm tra.
Trả lời ĐÚNG 2 khối code, không gì khác:
1. \`\`\`json … \`\`\` = nội dung brief.json
2. \`\`\`html … \`\`\` = TOÀN BỘ file scene/index.html (tự chứa, theo AUTHORING).`;

/**
 * Gọi /api/chat của Ollama (stream NDJSON, dùng node:http để không dính headersTimeout 5 phút của fetch
 * trong lúc CPU còn đang đọc prompt). Trả { text, inputTokens, outputTokens, truncated }.
 */
export function ollamaChat(prompt, { model = ollamaConfig.model(), maxTokens = 4000, timeoutMs = ollamaConfig.timeoutMs(), json = false } = {}) {
  const url = new URL(ollamaConfig.host() + '/api/chat');
  const body = JSON.stringify({
    model, stream: true, ...(json ? { format: 'json' } : {}),
    messages: [{ role: 'user', content: prompt }],
    options: { num_ctx: ollamaConfig.numCtx(), num_predict: maxTokens, temperature: 0.6 },
  });
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      if (res.statusCode !== 200) {
        let err = '';
        res.on('data', (d) => { err += d; });
        res.on('end', () => {
          let msg = err;
          try { msg = JSON.parse(err).error || err; } catch { /* giữ nguyên */ }
          reject(new Error(res.statusCode === 404
            ? `Ollama chưa có model ${model}. Chạy: ollama pull ${model}`
            : `Ollama ${res.statusCode}: ${String(msg).slice(0, 300)}`));
        });
        return;
      }
      let text = ''; let buf = ''; let inTok = 0; let outTok = 0; let reason = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          let j; try { j = JSON.parse(line); } catch { continue; }
          if (j.error) return req.destroy(new Error('Ollama: ' + String(j.error).slice(0, 300)));
          text += j.message?.content || '';
          if (j.done) { inTok = j.prompt_eval_count || 0; outTok = j.eval_count || 0; reason = j.done_reason || ''; }
        }
      });
      res.on('end', () => resolve({ text, inputTokens: inTok, outputTokens: outTok, truncated: reason === 'length' }));
      res.on('error', reject);
    });
    // hạn cứng cho cả lần gọi (req.setTimeout chỉ đo thời gian im lặng, stream token liên tục thì không bao giờ tới hạn)
    const timer = setTimeout(() => req.destroy(new Error(`Ollama quá ${Math.round(timeoutMs / 1000)}s, đã dừng (tăng OLLAMA_TIMEOUT_MS / OLLAMA_REWRITE_TIMEOUT_MS hoặc dùng model nhỏ hơn)`)), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', (e) => reject(e.code === 'ECONNREFUSED'
      ? new Error(`Không nối được Ollama ở ${ollamaConfig.host()}. Chạy: ollama serve`)
      : e));
    req.end(body);
  });
}

export async function runOllama(job, dir, prompt, log) {
  const model = ollamaConfig.model();
  const usage = { calls: [], inputTokens: 0, outputTokens: 0, costUSD: 0 };
  const call = async (purpose, text) => {
    log(`ollama: ${purpose} bằng ${model} (CPU có thể mất vài phút)…`);
    const r = await ollamaChat(text, { model, maxTokens: 8192 });
    usage.calls.push({ model, purpose, input_tokens: r.inputTokens, output_tokens: r.outputTokens, costUSD: 0 });
    usage.inputTokens += r.inputTokens; usage.outputTokens += r.outputTokens;
    log(`ollama ${purpose}: in ${r.inputTokens} out ${r.outputTokens}${r.truncated ? ' (chạm num_predict, đầu ra có thể bị cắt)' : ''}`);
    return r.text;
  };
  const sceneDir = path.join(dir, 'scene');
  const writeScene = (html) => {
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'index.html'), html);
    syncLib(sceneDir);
    return lintScene(sceneDir);
  };
  try {
    let text = await call('sinh cảnh', prompt + OLLAMA_NOTE);
    const brief = block(text, 'json');
    if (brief) fs.writeFileSync(path.join(dir, 'brief.json'), brief);
    let html = block(text, 'html');
    if (!html) return { ok: false, error: `${model} không trả khối \`\`\`html (model nhỏ hay lạc đề, thử lại hoặc đổi OLLAMA_MODEL)`, usage };
    let lint = writeScene(html);
    if (lint.errors.length) {
      log('ollama: kiểm tĩnh lỗi → nhờ sửa: ' + lint.errors.join('; '));
      text = await call('sửa lỗi kiểm tĩnh', prompt + OLLAMA_NOTE + '\n\n---\n# Bản mày vừa viết bị engine từ chối\nLỗi:\n- ' + lint.errors.join('\n- ') + '\n\nBản cũ:\n```html\n' + html + '\n```\nTrả lại brief (```json) và TOÀN BỘ html đã sửa (```html).');
      html = block(text, 'html') || html;
      lint = writeScene(html);
      if (lint.errors.length) return { ok: false, error: 'cảnh vẫn lỗi kiểm tĩnh: ' + lint.errors.join('; '), usage };
    }
    return { ok: true, usage };
  } catch (e) {
    return { ok: false, error: e.message, usage };
  }
}
