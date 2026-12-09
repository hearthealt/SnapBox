-- 支持站内循环提醒，并为重复正文提示生成索引。已有记录默认为单次，原文不改写。
ALTER TABLE `sb_record`
  ADD COLUMN `reminder_repeat` varchar(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'once',
  ADD COLUMN `reminder_zone` varchar(64) DEFAULT NULL,
  ADD COLUMN `content_digest` binary(32) GENERATED ALWAYS AS (UNHEX(SHA2(NULLIF(TRIM(`content`), ''), 256))) STORED,
  ADD KEY `idx_record_duplicate` (`user_id`,`content_digest`,`deleted_at`,`id`),
  ADD CONSTRAINT `ck_record_reminder_repeat` CHECK (
    (`reminder_repeat` = 'once' AND `reminder_zone` IS NULL)
    OR (`reminder_repeat` IN ('daily','weekly','monthly') AND `reminder_zone` IS NOT NULL AND `remind_at` IS NOT NULL)
  );
