-- RSS / Atom completion (owner directive "TWINS — Complete RSS / Atom and Website Crawler Integration Audit & Completion", 21 November 2026; docs/twins/SOURCE_LIFECYCLE_2026-11-21.md).
-- ADDITIVE: five NULLABLE columns on news_collection_runs; no existing row is changed (old runs keep NULL = "not recorded"). Each collection records what the publisher actually answered:
--   http_status          the HTTP status of the feed request (NULL when no answer arrived: address refused, network error, time-out);
--   response_class       how the answer was classified (apps/api/src/news/feedFetch.ts FEED_RESPONSE_CLASSES): a feed, an empty feed, "not modified", a web page instead of a feed,
--                        a redirect (never followed), a refusal (401/403/418/451), a rate limit, a server error, ...;
--   etag, last_modified  the validators the publisher sent with a successful answer; the next collection sends them back (If-None-Match / If-Modified-Since), so an unchanged
--                        feed costs the publisher a 304 instead of the whole document. Short printable text only (they are sent back verbatim);
--   retry_after_seconds  the publisher's Retry-After on a 429 / 503 answer: no collection is started before it has passed.
-- The existing guard (twins_news_guard) already makes a finished run immutable and lets a RUNNING run be completed; the new columns follow the same rule. Runtime roles keep their table-level
-- grants (infrastructure/staging/app-role.sql), which cover the new columns. PRECONDITIONS. 0083 applied. LOCKING. ALTER TABLE ... ADD COLUMN without defaults (catalogue-only change).
--> statement-breakpoint
ALTER TABLE public.news_collection_runs
	ADD COLUMN http_status integer CONSTRAINT news_runs_http_status_check CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
	ADD COLUMN response_class text CONSTRAINT news_runs_response_class_check CHECK (response_class IS NULL OR response_class IN ('FEED_OK', 'FEED_EMPTY', 'NOT_MODIFIED', 'NOT_A_FEED', 'FEED_UNSAFE_CONSTRUCT', 'FEED_TOO_LARGE', 'REDIRECTED', 'HTTP_REFUSED', 'RATE_LIMITED', 'SERVER_ERROR', 'HTTP_ERROR', 'ADDRESS_REFUSED', 'NETWORK_ERROR', 'TIMEOUT')),
	ADD COLUMN etag text CONSTRAINT news_runs_etag_check CHECK (etag IS NULL OR (char_length(etag) BETWEEN 1 AND 200 AND etag ~ '^[ -~]+$')),
	ADD COLUMN last_modified text CONSTRAINT news_runs_last_modified_check CHECK (last_modified IS NULL OR (char_length(last_modified) BETWEEN 1 AND 64 AND last_modified ~ '^[ -~]+$')),
	ADD COLUMN retry_after_seconds integer CONSTRAINT news_runs_retry_after_check CHECK (retry_after_seconds IS NULL OR retry_after_seconds BETWEEN 0 AND 86400);
--> statement-breakpoint
COMMENT ON COLUMN public.news_collection_runs.response_class IS '0084: how the publisher answered this collection (feedFetch.ts FEED_RESPONSE_CLASSES); NULL on runs before 0084 or runs that never fetched.';
