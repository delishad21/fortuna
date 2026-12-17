-- The time zone dates and "today" are shown in (Settings › Account › Time
-- zone): an IANA name, Singapore by default, or the device's own zone when
-- use_device_timezone is on (the device's zone is then kept in timezone).
--
-- Reversible: down.sql next to this file.

ALTER TABLE "user_settings" ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Singapore';
ALTER TABLE "user_settings" ADD COLUMN "use_device_timezone" BOOLEAN NOT NULL DEFAULT false;
