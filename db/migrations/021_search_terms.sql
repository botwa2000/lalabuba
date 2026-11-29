-- 021: search terms on /admin/stats (lib/search-terms.js, nightly, read-only
-- scope webmasters.readonly). Google's search queries for our own pages:
-- aggregated by Google, no user is identified anywhere in it. Google leaves out
-- rare ("anonymized") queries, so these rows never add up to gsc_pages.

-- Search Analytics API, dimensions date + query + page + country, per search type.
CREATE TABLE IF NOT EXISTS gsc_queries (
  day          DATE    NOT NULL,
  search_type  TEXT    NOT NULL,              -- 'web' | 'image'
  query        TEXT    NOT NULL,
  page         TEXT    NOT NULL,              -- absolute URL as Google reports it
  country      TEXT    NOT NULL,              -- ISO 3166-1 alpha-3, lower case ('deu')
  clicks       INTEGER NOT NULL,
  impressions  INTEGER NOT NULL,
  position_sum NUMERIC NOT NULL,              -- avg position × impressions, so periods add up
  PRIMARY KEY (day, search_type, query, page, country)
);
CREATE INDEX IF NOT EXISTS gsc_queries_type_day_idx ON gsc_queries (search_type, day);

-- The SEO work list, rebuilt after every nightly import from the last 28 days.
-- kind: almost (position 4–20, ≥20 impressions) | noclick (position ≤5, CTR <2 %)
--       | competing (2+ of our pages rank for the term) | missing (only a hub or an
--       unrelated page ranks). rank = order of the list (1 = do first).
CREATE TABLE IF NOT EXISTS gsc_worklist (
  rank         INTEGER     NOT NULL,
  built_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_type  TEXT        NOT NULL,
  kind         TEXT        NOT NULL,
  query        TEXT        NOT NULL,
  page         TEXT,                          -- the page to work on (competing: the strongest one)
  pages        JSONB,                         -- competing / missing: every page that ranks [{page, impressions, clicks, position}]
  clicks       INTEGER     NOT NULL,
  impressions  INTEGER     NOT NULL,
  position     NUMERIC,
  PRIMARY KEY (rank)
);
