import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';

mkdirSync('data', { recursive: true });
export const db = new DatabaseSync('data/bulten.db');

db.exec(`
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,          -- örn. 2026-W48
  number INTEGER NOT NULL,      -- sayı no: 48
  published_at TEXT NOT NULL    -- yayın zamanı
);
CREATE TABLE IF NOT EXISTS news (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  category TEXT NOT NULL,
  data TEXT NOT NULL            -- başlık, özet, metin, terimler (TR + EN, JSON olarak)
);
`);