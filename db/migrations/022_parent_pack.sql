-- Weekly coloring pack for parents (growth plan R4). Off until config
-- parent_pack_enabled = true (/admin/stats -> Parent pack). lib/parent-pack.js.
-- Subscribers: only what docs/STORE_PRIVACY.md lists. No IP, no usage ID, no
-- family-account link. Unsubscribe deletes the row; unconfirmed rows go after 72 h.
CREATE TABLE IF NOT EXISTS parent_pack_subscribers (
  id             BIGSERIAL   PRIMARY KEY,
  email          TEXT        NOT NULL UNIQUE,      -- lower case
  lang           TEXT        NOT NULL,
  page           TEXT,                             -- our page path of the sign-up form
  requested_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at   TIMESTAMPTZ,                      -- NULL = not confirmed yet
  renew_asked_at TIMESTAMPTZ,                      -- "still want it?" sent after 12 months
  last_issue     TEXT                              -- last pack sent: a second run cannot send twice
);

-- One row per weekly pack, e.g. '2027-w02'.
CREATE TABLE IF NOT EXISTS parent_pack_issues (
  week        TEXT        PRIMARY KEY,
  send_date   DATE        NOT NULL,                -- the Friday (Berlin)
  pictures    JSONB       NOT NULL DEFAULT '[]',   -- [{topic,url,slug,subject,difficulty,role}]
  excluded    JSONB       NOT NULL DEFAULT '[]',   -- picture urls taken out in /admin/stats
  released_at TIMESTAMPTZ,                         -- page is public from here on
  sent_at     TIMESTAMPTZ,                         -- every subscriber handled
  recipients  INTEGER     NOT NULL DEFAULT 0,
  alerted_at  TIMESTAMPTZ
);

-- Totals only, so numbers survive the deletion of a subscriber.
CREATE TABLE IF NOT EXISTS parent_pack_counts (
  day  DATE    NOT NULL,
  kind TEXT    NOT NULL,                           -- requested | confirmed | unsubscribed | expired | bounced | renewed
  lang TEXT    NOT NULL,
  page TEXT    NOT NULL DEFAULT '',
  n    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, lang, page)
);
