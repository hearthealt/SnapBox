-- 只给已初始化的 1.0.0 库执行一次；无数据重写，无需重传已有附件。
ALTER TABLE `sb_attachment`
  ADD COLUMN `text_status` varchar(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'NONE',
  ADD COLUMN `extracted_text` text DEFAULT NULL,
  ADD COLUMN `recognition_at` datetime(3) DEFAULT NULL,
  ADD COLUMN `recognition_run` char(36) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  ADD KEY `idx_attachment_recognition` (`text_status`,`recognition_at`,`id`),
  ADD CONSTRAINT `ck_attachment_text_status` CHECK (`text_status` IN ('NONE','PENDING','RUNNING','READY','EMPTY','FAILED'));
