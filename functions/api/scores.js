const MODES = {
  single: { range: 20000, repetitions: 3 },
  multi: { range: 20000, repetitions: 3 }
};
const MAX_BODY_BYTES = 4096;
const RATE_LIMIT_MS = 5 * 60 * 1000;
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1000;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

function isSameOrigin(request, allowMissingOrigin = false) {
  const origin = request.headers.get('Origin');
  return (allowMissingOrigin && origin === null) || origin === new URL(request.url).origin;
}

async function readJson(request) {
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new Error('Content-Type は application/json にしてください。');
  }
  if (!request.body) throw new Error('リクエスト本文がありません。');

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error('リクエストが大きすぎます。');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSONを読み取れません。');
  }
}

function validateSubmission(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('送信データの形式が正しくありません。');
  }
  const mode = Object.hasOwn(MODES, data.mode) ? MODES[data.mode] : null;
  if (!mode) throw new Error('測定モードが正しくありません。');

  const cpuName = typeof data.cpuName === 'string' ? data.cpuName.trim() : '';
  const cpuLength = Array.from(cpuName).length;
  if (cpuLength < 1 || cpuLength > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(cpuName)) {
    throw new Error('CPU名は1～80文字で入力してください。');
  }
  if (data.range !== mode.range || data.repetitions !== mode.repetitions) {
    throw new Error('探索範囲または測定回数が固定設定と一致しません。');
  }
  if (!Number.isSafeInteger(data.threads) || data.threads < 1 || data.threads > 1024) {
    throw new Error('スレッド数が正しくありません。');
  }
  if (data.mode === 'single' && data.threads !== 1) {
    throw new Error('シングル測定のスレッド数は1である必要があります。');
  }

  const rates = [data.averageRate, data.fastestRate, data.slowestRate];
  if (rates.some(rate => typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > 1e9)) {
    throw new Error('測定スコアが有効な範囲外です。');
  }
  if (data.slowestRate > data.averageRate || data.averageRate > data.fastestRate) {
    throw new Error('測定スコアの整合性がありません。');
  }
  return { ...data, cpuName };
}

async function rateLimit(env, request) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !env.RATE_LIMIT_SECRET) return false;

  const keyBytes = new TextEncoder().encode(`${env.RATE_LIMIT_SECRET}\u0000${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', keyBytes));
  const key = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const now = Date.now();
  await env.DB.prepare('DELETE FROM submission_limits WHERE last_submitted_at < ?')
    .bind(now - RATE_LIMIT_RETENTION_MS)
    .run();
  const claim = await env.DB.prepare(`
    INSERT INTO submission_limits (ip_hash, last_submitted_at)
    VALUES (?, ?)
    ON CONFLICT (ip_hash) DO UPDATE SET last_submitted_at = excluded.last_submitted_at
    WHERE submission_limits.last_submitted_at <= ?
    RETURNING ip_hash
  `).bind(key, now, now - RATE_LIMIT_MS).first();
  return claim !== null;
}

export async function onRequestGet({ request, env }) {
  if (!isSameOrigin(request, true)) return jsonResponse({ error: '同一オリジンからのみ利用できます。' }, 403);
  if (!env.DB) return jsonResponse({ error: 'ランキングDBが設定されていません。' }, 503);

  const mode = new URL(request.url).searchParams.get('mode');
  if (!Object.hasOwn(MODES, mode)) return jsonResponse({ error: 'ランキング種別が正しくありません。' }, 400);
  const { results = [] } = await env.DB.prepare(`
    SELECT cpu_name, thread_count, average_rate, created_at
    FROM scores
    WHERE mode = ? AND range_n = ?
    ORDER BY average_rate DESC, created_at ASC, id ASC
    LIMIT 50
  `).bind(mode, MODES[mode].range).all();
  return jsonResponse({
    scores: results.map(score => ({
      cpuName: score.cpu_name,
      threads: score.thread_count,
      averageRate: score.average_rate,
      createdAt: score.created_at
    }))
  });
}

export async function onRequestPost({ request, env }) {
  if (!isSameOrigin(request)) return jsonResponse({ error: '同一オリジンからのみ登録できます。' }, 403);
  if (!env.DB) return jsonResponse({ error: 'ランキングDBが設定されていません。' }, 503);

  let submission;
  try {
    submission = validateSubmission(await readJson(request));
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }

  if (!env.RATE_LIMIT_SECRET) {
    return jsonResponse({ error: '投稿制限の秘密鍵が設定されていません。' }, 503);
  }
  if (!await rateLimit(env, request)) {
    return jsonResponse({ error: '投稿は5分に1回までです。' }, 429);
  }

  await env.DB.prepare(`
    INSERT INTO scores (
      mode, cpu_name, range_n, thread_count, repetitions,
      average_rate, fastest_rate, slowest_rate
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    submission.mode,
    submission.cpuName,
    submission.range,
    submission.threads,
    submission.repetitions,
    submission.averageRate,
    submission.fastestRate,
    submission.slowestRate
  ).run();
  return jsonResponse({ ok: true }, 201);
}
