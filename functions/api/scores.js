const MODES = new Set(['single', 'multi']);
const REPETITIONS = 3;
const MIN_RANGE = 1;
const MAX_RANGE = 50000;
const MAX_BODY_BYTES = 4096;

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
  if (!MODES.has(data.mode)) throw new Error('測定モードが正しくありません。');

  const cpuName = typeof data.cpuName === 'string' ? data.cpuName.trim() : '';
  const cpuLength = Array.from(cpuName).length;
  if (cpuLength < 1 || cpuLength > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(cpuName)) {
    throw new Error('CPU名は1～80文字で入力してください。');
  }
  if (!Number.isSafeInteger(data.range) || data.range < MIN_RANGE || data.range > MAX_RANGE) {
    throw new Error(`探索範囲Nは${MIN_RANGE}～${MAX_RANGE}の整数で指定してください。`);
  }
  if (data.repetitions !== REPETITIONS) {
    throw new Error(`測定回数は${REPETITIONS}回である必要があります。`);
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

export async function onRequestGet({ request, env }) {
  if (!isSameOrigin(request, true)) return jsonResponse({ error: '同一オリジンからのみ利用できます。' }, 403);
  if (!env.DB) return jsonResponse({ error: 'ランキングDBが設定されていません。' }, 503);

  const mode = new URL(request.url).searchParams.get('mode');
  const range = Number(new URL(request.url).searchParams.get('range'));
  if (!MODES.has(mode)) return jsonResponse({ error: 'ランキング種別が正しくありません。' }, 400);
  if (!Number.isSafeInteger(range) || range < MIN_RANGE || range > MAX_RANGE) {
    return jsonResponse({ error: `探索範囲Nは${MIN_RANGE}～${MAX_RANGE}の整数で指定してください。` }, 400);
  }
  const { results = [] } = await env.DB.prepare(`
    SELECT cpu_name, thread_count, average_rate, created_at
    FROM scores
    WHERE mode = ? AND range_n = ?
    ORDER BY average_rate DESC, created_at ASC, id ASC
    LIMIT 50
  `).bind(mode, range).all();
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
