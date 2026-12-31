-- Webhook receipts are separate from poll cursors. Recording a webhook in
-- last_synced_at would postpone scheduled imports for a busy connector.
ALTER TABLE connectors
  ADD COLUMN last_webhook_at TIMESTAMPTZ,
  ADD COLUMN last_webhook_accepted INTEGER CHECK (last_webhook_accepted > 0),
  ADD COLUMN last_webhook_batch_id UUID;
