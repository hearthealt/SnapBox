-- 保留已恢复备份包的回执，重复上传同一文件不会再插入记录；注销时随账号移除。
CREATE TABLE IF NOT EXISTS `sb_backup_import` (
  `user_id` bigint NOT NULL,
  `archive_sha256` binary(32) NOT NULL,
  `records_count` int NOT NULL,
  `attachments_count` int NOT NULL,
  `tags_added` int NOT NULL,
  `restored_at` datetime(3) NOT NULL,
  PRIMARY KEY (`user_id`,`archive_sha256`),
  CONSTRAINT `fk_backup_import_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
