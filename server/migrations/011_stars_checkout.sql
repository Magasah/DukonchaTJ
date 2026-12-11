ALTER TABLE stars_payments ADD COLUMN precheckout TEXT;
CREATE UNIQUE INDEX stars_precheckout_unique ON stars_payments(precheckout);
