/* =====================================================================
   뮤피 회의실 API — Cloudflare Workers + D1 + R2
   엔드포인트:
     GET  /api/health
     GET  /api/rooms                       POST /api/rooms
     GET  /api/rooms/:id/messages          POST /api/rooms/:id/messages
     GET  /api/rooms/:id/summary           PUT  /api/rooms/:id/summary
     POST /api/upload                      GET  /api/files/:key
   인증: 환경변수 AUTH_TOKEN 이 설정돼 있으면
         Authorization: Bearer <키> | X-API-Key: <키> | ?key=<키> 를 검사합니다.
         설정하지 않으면 누구나 열람 가능한 오픈 서버로 동작합니다.
   바인딩: env.DB (D1), 파일 저장소는 env.BUCKET (R2) 또는 env.KV (Workers KV)
   ===================================================================== */

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

/* ------------------------------------------------------------ 공통 유틸 */

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const configured = String(env.CORS_ORIGIN || '*').trim();
  let allowOrigin = '*';
  if (configured !== '*') {
    const list = configured.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = list.includes(origin) ? origin : (list[0] || '*');
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(data, status = 200, cors = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...cors },
  });
}

function fail(message, status = 400, cors = {}) {
  return json({ ok: false, error: message }, status, cors);
}

function newId(prefix, len = 12) {
  const raw = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return prefix + raw.slice(0, len);
}

function checkAuth(request, url, env) {
  const expected = String(env.AUTH_TOKEN || '').trim();
  if (!expected) return true;

  let given = '';
  const auth = request.headers.get('Authorization') || '';
  if (/^Bearer\s+/i.test(auth)) given = auth.replace(/^Bearer\s+/i, '').trim();
  if (!given) given = (request.headers.get('X-API-Key') || '').trim();
  if (!given) given = (url.searchParams.get('key') || '').trim();
  if (!given) return false;
  if (given.length !== expected.length) return false;

  let diff = 0;
  for (let i = 0; i < given.length; i += 1) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function rowToMessage(r) {
  let file = null;
  if (r.file) {
    try { file = typeof r.file === 'string' ? JSON.parse(r.file) : r.file; } catch (_) { file = null; }
  }
  return {
    id: r.id,
    room_id: r.room_id,
    sender: r.sender || 'user',
    sender_name: r.sender_name || '',
    type: r.type || 'text',
    text: r.text || '',
    file,
    created_at: r.created_at,
  };
}

function rowToSummary(r) {
  let decisions = [];
  let todos = [];
  try { decisions = JSON.parse(r.decisions || '[]'); } catch (_) { decisions = []; }
  try { todos = JSON.parse(r.todos || '[]'); } catch (_) { todos = []; }
  if (!Array.isArray(decisions)) decisions = [];
  if (!Array.isArray(todos)) todos = [];

  decisions = decisions
    .map((d) => (typeof d === 'string' ? d : String((d && d.text) || '')))
    .filter(Boolean);

  todos = todos
    .map((t) => (typeof t === 'string'
      ? { id: newId('t_', 8), text: t, done: false }
      : { id: String(t.id || newId('t_', 8)), text: String(t.text || ''), done: !!t.done }))
    .filter((t) => t.text);

  return {
    room_id: r.room_id,
    summary: r.summary || '',
    decisions,
    todos,
    updated_at: r.updated_at || null,
    updated_by: r.updated_by || '',
  };
}

/* ------------------------------------------------------------ 핸들러: rooms */

async function listRooms(env, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요. wrangler.toml을 확인해 주세요.');
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.name, r.emoji, r.description, r.created_at,
            m.sender        AS last_sender,
            m.sender_name   AS last_sender_name,
            m.type          AS last_type,
            m.text          AS last_text,
            m.created_at    AS last_created_at
       FROM rooms r
       LEFT JOIN messages m ON m.id = (
         SELECT id FROM messages WHERE room_id = r.id ORDER BY created_at DESC, rowid DESC LIMIT 1
       )
      ORDER BY r.created_at ASC, r.id ASC`
  ).all();

  const rooms = (results || []).map((r) => ({
    ...r,
    last_text: r.last_text == null ? '' : String(r.last_text),
  }));
  return json({ ok: true, rooms }, 200, cors);
}

async function createRoom(request, env, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요.');
  let body;
  try { body = await request.json(); } catch (_) { return fail('JSON 본문이 필요해요.', 400, cors); }

  const name = String(body.name || '').trim();
  if (!name) return fail('방 이름(name)을 입력해 주세요.', 400, cors);
  if (name.length > 60) return fail('방 이름은 60자까지 쓸 수 있어요.', 400, cors);
  const emoji = (String(body.emoji || '💬').trim().slice(0, 8)) || '💬';
  const description = String(body.description || '').trim().slice(0, 200);
  const id = newId('r_', 12);
  const now = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO rooms (id, name, emoji, description, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(id, name, emoji, description, now).run();

  return json({ ok: true, room: { id, name, emoji, description, created_at: now } }, 201, cors);
}

/* ------------------------------------------------------------ 핸들러: messages */

async function listMessages(env, roomId, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요.');
  const room = await env.DB.prepare('SELECT * FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) return fail('방을 찾을 수 없어요.', 404, cors);

  const { results } = await env.DB.prepare(
    `SELECT id, room_id, sender, sender_name, type, text, file, created_at
       FROM messages
      WHERE room_id = ?
      ORDER BY created_at ASC, rowid ASC
      LIMIT 500`
  ).bind(roomId).all();

  return json({ ok: true, room, messages: (results || []).map(rowToMessage) }, 200, cors);
}

async function createMessage(request, env, roomId, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요.');
  const room = await env.DB.prepare('SELECT id FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) return fail('방을 찾을 수 없어요.', 404, cors);

  let body;
  try { body = await request.json(); } catch (_) { return fail('JSON 본문이 필요해요.', 400, cors); }

  const senderRaw = String(body.sender || 'user').toLowerCase();
  const sender = ['user', 'me', 'pickle', 'muse'].includes(senderRaw) ? senderRaw : 'user';
  const defaultName = sender === 'pickle' ? '피클' : sender === 'muse' ? '뮤즈' : '성훈';
  const senderName = String(body.sender_name || '').trim().slice(0, 40) || defaultName;
  const type = ['text', 'image', 'file'].includes(body.type) ? body.type : 'text';
  const text = String(body.text || '').trim().slice(0, 4000);

  let file = null;
  if (type === 'image' || type === 'file') {
    const f = body.file || {};
    if (!f.url && !f.key) return fail('첨부 파일 정보(file)가 필요해요.', 400, cors);
    file = {
      key: String(f.key || '').slice(0, 300),
      url: String(f.url || '').slice(0, 1000),
      name: String(f.name || (type === 'image' ? '사진' : '파일')).slice(0, 200),
      size: Number(f.size) || 0,
      mime: String(f.mime || f.type || '').slice(0, 100),
    };
  }
  if (type === 'text' && !text) return fail('메시지 내용(text)을 입력해 주세요.', 400, cors);

  const id = newId('m_', 14);
  const now = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO messages (id, room_id, sender, sender_name, type, text, file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, roomId, sender, senderName, type, text, file ? JSON.stringify(file) : null, now).run();

  const message = { id, room_id: roomId, sender, sender_name: senderName, type, text, file, created_at: now };
  return json({ ok: true, message }, 201, cors);
}

/* ------------------------------------------------------------ 핸들러: summary */

async function getSummary(env, roomId, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요.');
  const room = await env.DB.prepare('SELECT id FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) return fail('방을 찾을 수 없어요.', 404, cors);

  const row = await env.DB.prepare('SELECT * FROM summaries WHERE room_id = ?').bind(roomId).first();
  const summary = row
    ? rowToSummary(row)
    : { room_id: roomId, summary: '', decisions: [], todos: [], updated_at: null, updated_by: '' };
  return json({ ok: true, summary }, 200, cors);
}

async function putSummary(request, env, roomId, cors) {
  if (!env.DB) throw new Error('D1 바인딩(DB)이 설정되지 않았어요.');
  const room = await env.DB.prepare('SELECT id FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) return fail('방을 찾을 수 없어요.', 404, cors);

  let body;
  try { body = await request.json(); } catch (_) { return fail('JSON 본문이 필요해요.', 400, cors); }

  const summary = String(body.summary || '').trim().slice(0, 8000);
  const decisions = (Array.isArray(body.decisions) ? body.decisions : [])
    .map((d) => String(typeof d === 'string' ? d : (d && d.text) || '').trim())
    .filter(Boolean)
    .slice(0, 100);
  const todos = (Array.isArray(body.todos) ? body.todos : [])
    .map((t) => (typeof t === 'string'
      ? { id: newId('t_', 8), text: t.trim(), done: false }
      : { id: String(t.id || newId('t_', 8)).slice(0, 60), text: String(t.text || '').trim(), done: !!t.done }))
    .filter((t) => t.text)
    .slice(0, 200);
  const updatedBy = String(body.updated_by || '').trim().slice(0, 40);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO summaries (room_id, summary, decisions, todos, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(room_id) DO UPDATE SET
       summary    = excluded.summary,
       decisions  = excluded.decisions,
       todos      = excluded.todos,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).bind(roomId, summary, JSON.stringify(decisions), JSON.stringify(todos), now, updatedBy).run();

  return json({
    ok: true,
    summary: { room_id: roomId, summary, decisions, todos, updated_at: now, updated_by: updatedBy },
  }, 200, cors);
}

/* ------------------------------------------------------------ 핸들러: files (R2) */

async function uploadFile(request, url, env, cors) {
  if (!env.BUCKET && !env.KV) {
    return fail('파일 저장소(binding: BUCKET 또는 KV)가 설정되지 않았어요. wrangler.toml을 확인해 주세요.', 503, cors);
  }
  const contentType = request.headers.get('Content-Type') || '';
  if (!/multipart\/form-data/i.test(contentType)) {
    return fail('multipart/form-data 로 파일을 올려 주세요. (필드 이름: file)', 400, cors);
  }

  let form;
  try { form = await request.formData(); } catch (_) { return fail('업로드 본문을 해석하지 못했어요.', 400, cors); }
  const file = form.get('file');
  if (!file || typeof file === 'string') return fail('file 필드에 파일이 없어요.', 400, cors);

  const maxBytes = Number(env.MAX_UPLOAD_BYTES) || 20 * 1024 * 1024;
  if (file.size > maxBytes) {
    return fail(`파일이 너무 커요. 최대 ${Math.round(maxBytes / 1024 / 1024)}MB까지 올릴 수 있어요.`, 413, cors);
  }

  const originalName = file.name || 'file';
  const extMatch = originalName.match(/\.([A-Za-z0-9]{1,10})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const key = `${day}/${newId('', 24)}${ext ? '.' + ext : ''}`;
  const mime = file.type || 'application/octet-stream';
  const buf = await file.arrayBuffer();

  if (env.BUCKET) {
    await env.BUCKET.put(key, buf, {
      httpMetadata: { contentType: mime, contentDisposition: 'inline' },
      customMetadata: { name: encodeURIComponent(originalName) },
    });
  } else {
    /* R2가 없을 때의 무료 저장소 (Workers KV) */
    await env.KV.put(key, buf, {
      metadata: { contentType: mime, name: encodeURIComponent(originalName) },
    });
  }

  return json({
    ok: true,
    file: {
      key,
      url: `${url.origin}/api/files/${key}`,
      name: originalName,
      size: file.size || buf.byteLength,
      mime,
    },
  }, 201, cors);
}

async function getFile(keyEncoded, url, env, cors) {
  if (!env.BUCKET && !env.KV) return fail('파일 저장소(binding: BUCKET 또는 KV)가 설정되지 않았어요.', 503, cors);

  let key;
  try { key = decodeURIComponent(keyEncoded); } catch (_) { key = keyEncoded; }
  if (!key || key.includes('..')) return fail('잘못된 파일 경로예요.', 400, cors);

  let body = null;
  let contentType = 'application/octet-stream';
  let etag = null;
  let storedName = '';

  if (env.BUCKET) {
    const obj = await env.BUCKET.get(key);
    if (!obj) return fail('파일을 찾을 수 없어요.', 404, cors);
    body = obj.body;
    contentType = (obj.httpMetadata && obj.httpMetadata.contentType) || contentType;
    etag = obj.httpEtag || null;
    storedName = obj.customMetadata && obj.customMetadata.name ? String(obj.customMetadata.name) : '';
  } else {
    const got = await env.KV.getWithMetadata(key, { type: 'arrayBuffer' });
    if (!got || !got.value) return fail('파일을 찾을 수 없어요.', 404, cors);
    body = got.value;
    const meta = got.metadata || {};
    contentType = meta.contentType || contentType;
    storedName = meta.name ? String(meta.name) : '';
  }

  let name = '';
  try {
    name = storedName ? decodeURIComponent(storedName) : '';
  } catch (_) { name = ''; }
  if (!name) name = key.split('/').pop() || 'file';

  const ext = (name.match(/\.[A-Za-z0-9]{1,10}$/) || [''])[0];
  const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
  const safeName = name.replace(/[\r\n"\\]/g, '_');

  const headers = new Headers(cors);
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (etag) headers.set('ETag', etag);
  headers.set('Content-Disposition', `${disposition}; filename="file${ext}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);

  return new Response(body, { status: 200, headers });
}

/* ------------------------------------------------------------ 라우터 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    /* health — 접근 키 없이도 열려 있고, 서버 상태와 최근 활동을 돌려준다 */
    if (path === '/api/health' && request.method === 'GET') {
      const activity = { user: null, pickle: null, muse: null };
      try {
        if (env.DB) {
          const { results } = await env.DB.prepare(
            "SELECT sender, MAX(created_at) AS last FROM messages WHERE sender IN ('user','me','pickle','muse') GROUP BY sender"
          ).all();
          for (const row of results || []) {
            const k = row.sender === 'me' ? 'user' : row.sender;
            if (k in activity) activity[k] = row.last || null;
          }
        }
      } catch (_) { /* DB가 아직 설정되지 않았어도 health는 응답한다 */ }

      return json({
        ok: true,
        name: 'mupi-api',
        time: new Date().toISOString(),
        auth: !!String(env.AUTH_TOKEN || '').trim(),
        db: !!env.DB,
        r2: !!env.BUCKET,
        kv: !!env.KV,
        storage: env.BUCKET ? 'r2' : (env.KV ? 'kv' : null),
        activity,
      }, 200, cors);
    }

    if (!path.startsWith('/api/')) return fail('Not found', 404, cors);
    if (!checkAuth(request, url, env)) {
      return fail('접근 키가 필요해요. Authorization: Bearer <키> 또는 X-API-Key 헤더를 확인해 주세요.', 401, cors);
    }

    try {
      if (path === '/api' || path === '/api/') {
        return json({
          ok: true,
          service: '뮤피 회의실 API',
          endpoints: [
            'GET /api/health',
            'GET|POST /api/rooms',
            'GET|POST /api/rooms/:id/messages',
            'GET|PUT /api/rooms/:id/summary',
            'POST /api/upload',
            'GET /api/files/:key',
          ],
        }, 200, cors);
      }

      if (path === '/api/rooms') {
        if (request.method === 'GET') return await listRooms(env, cors);
        if (request.method === 'POST') return await createRoom(request, env, cors);
        return fail('Method not allowed: GET 또는 POST만 지원해요.', 405, cors);
      }

      const roomMatch = path.match(/^\/api\/rooms\/([^/]+)(?:\/(messages|summary))?$/);
      if (roomMatch) {
        const roomId = decodeURIComponent(roomMatch[1]);
        const sub = roomMatch[2];
        if (sub === 'messages') {
          if (request.method === 'GET') return await listMessages(env, roomId, cors);
          if (request.method === 'POST') return await createMessage(request, env, roomId, cors);
          return fail('Method not allowed: GET 또는 POST만 지원해요.', 405, cors);
        }
        if (sub === 'summary') {
          if (request.method === 'GET') return await getSummary(env, roomId, cors);
          if (request.method === 'PUT') return await putSummary(request, env, roomId, cors);
          return fail('Method not allowed: GET 또는 PUT만 지원해요.', 405, cors);
        }
        return fail('Not found', 404, cors);
      }

      if (path === '/api/upload') {
        if (request.method === 'POST') return await uploadFile(request, url, env, cors);
        return fail('Method not allowed: POST만 지원해요.', 405, cors);
      }

      const fileMatch = path.match(/^\/api\/files\/(.+)$/);
      if (fileMatch) {
        if (request.method === 'GET') return await getFile(fileMatch[1], url, env, cors);
        return fail('Method not allowed: GET만 지원해요.', 405, cors);
      }

      return fail('Not found', 404, cors);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (/no such table/i.test(msg)) {
        return fail('D1 테이블이 없어요. README의 schema.sql 적용 단계를 먼저 실행해 주세요.', 500, cors);
      }
      return fail('서버 오류: ' + msg, 500, cors);
    }
  },
};
