-- =====================================================================
-- 뮤피 회의실 — Cloudflare D1 (SQLite) 스키마 + 기본 방 4개 시드
-- 적용: npx wrangler d1 execute mupi-db --file=./schema.sql --remote
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 방(주제별 회의실)
CREATE TABLE IF NOT EXISTS rooms (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  emoji       TEXT NOT NULL DEFAULT '💬',
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

-- 메시지 (텍스트 / 이미지 / 일반 파일)
CREATE TABLE IF NOT EXISTS messages (
  id          TEXT PRIMARY KEY,
  room_id     TEXT NOT NULL,
  sender      TEXT NOT NULL DEFAULT 'user',   -- user | pickle | muse | 기타
  sender_name TEXT NOT NULL DEFAULT '',
  type        TEXT NOT NULL DEFAULT 'text',   -- text | image | file
  text        TEXT NOT NULL DEFAULT '',
  file        TEXT,                            -- JSON: { key, url, name, size, mime }
  created_at  TEXT NOT NULL,
  FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_room_time
  ON messages (room_id, created_at);

-- 방별 회의 요약 (핵심 요약 / 결정사항 / 할 일)
CREATE TABLE IF NOT EXISTS summaries (
  room_id    TEXT PRIMARY KEY,
  summary    TEXT NOT NULL DEFAULT '',
  decisions  TEXT NOT NULL DEFAULT '[]',       -- JSON 배열: ["결정사항", ...]
  todos      TEXT NOT NULL DEFAULT '[]',       -- JSON 배열: [{ id, text, done }, ...]
  updated_at TEXT,
  updated_by TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);

-- 기본 방 4개 (이미 있으면 그대로 둠)
INSERT OR IGNORE INTO rooms (id, name, emoji, description, created_at) VALUES
  ('webtoon', '웹툰 연재',       '🎨', '스레드·인스타·네이버 클립 웹툰 발행과 다음 화', '2026-12-01T00:00:00.000Z'),
  ('blog',    '블로그·유튜브',   '✍️', '네이버·구글 블로그 글과 유튜브 영상',           '2026-12-01T00:01:00.000Z'),
  ('class',   '강사·수업',       '🎓', '강사 공고, 수업 자료와 일정',                     '2026-12-01T00:02:00.000Z'),
  ('free',    '자유 회의',       '💬', '떠오르는 아이디어와 잡담',                        '2026-12-01T00:03:00.000Z');
