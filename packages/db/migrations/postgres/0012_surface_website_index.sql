-- Additive upgrade: allow product surfaces to store a public HTTPS website/app URL
-- and its latest sanitized site-index snapshot.
ALTER TABLE product_surfaces
  ADD COLUMN IF NOT EXISTS website_url TEXT
    CHECK (website_url IS NULL OR (website_url ~ '^https://' AND length(website_url) <= 2048)),
  ADD COLUMN IF NOT EXISTS website_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS website_crawled_at TIMESTAMPTZ;
