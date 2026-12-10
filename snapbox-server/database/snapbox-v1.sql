-- SnapBox 1.0.0 · MySQL 8 全量结构（小程序、Web 管理后台）
-- 仅在已选中的空库执行，不用于升级、重置或导入业务数据。
-- 库默认字符集建议使用 utf8mb4，排序规则使用 utf8mb4_0900_ai_ci。
-- 应用运行账号与执行建表的账号分开。

-- 小程序账号与资料
CREATE TABLE `sb_user` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `app_id` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `openid` varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `nickname` varchar(100) NOT NULL DEFAULT '收纳用户',
  `zone_id` varchar(64) NOT NULL DEFAULT 'Asia/Shanghai',
  `status` varchar(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'ACTIVE',
  `last_login_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  `avatar_path` varchar(180) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_wechat` (`app_id`,`openid`),
  KEY `idx_admin_user_created` (`created_at`,`id`),
  CONSTRAINT `ck_user_status` CHECK ((`status` in (_ascii'ACTIVE',_ascii'LOCKED',_ascii'PENDING_DELETION')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 应用会话：只存令牌摘要
CREATE TABLE `sb_session` (
  `token_digest` binary(32) NOT NULL,
  `user_id` bigint NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  PRIMARY KEY (`token_digest`),
  KEY `idx_session_expiry` (`expires_at`,`token_digest`),
  KEY `idx_session_user` (`user_id`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 收纳记录与站内提醒时间
CREATE TABLE `sb_record` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `title` varchar(100) NOT NULL,
  `content` text,
  `note` varchar(2000) DEFAULT NULL,
  `content_type` tinyint unsigned NOT NULL DEFAULT '0',
  `source_type` tinyint unsigned NOT NULL DEFAULT '0',
  `status` tinyint unsigned NOT NULL DEFAULT '0',
  `is_favorite` tinyint unsigned NOT NULL DEFAULT '0',
  `version` int unsigned NOT NULL DEFAULT '1',
  `zone_id` varchar(64) NOT NULL,
  `recognized_data` json DEFAULT NULL,
  `recognition_override` json DEFAULT NULL,
  `url_search_text` text,
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  `deleted_at` datetime(3) DEFAULT NULL,
  `purge_after` datetime(3) DEFAULT NULL,
  `purge_requested_at` datetime(3) DEFAULT NULL,
  `remind_at` datetime(3) DEFAULT NULL,
  `reminder_repeat` varchar(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'once',
  `reminder_zone` varchar(64) DEFAULT NULL,
  `content_digest` binary(32) GENERATED ALWAYS AS (UNHEX(SHA2(NULLIF(TRIM(`content`), ''), 256))) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_record_owner_id` (`user_id`,`id`),
  KEY `idx_record_owner_live` (`user_id`,`deleted_at`,`created_at` DESC,`id` DESC),
  KEY `idx_record_owner_status` (`user_id`,`deleted_at`,`status`,`created_at` DESC,`id` DESC),
  KEY `idx_record_purge_due` (`purge_after`,`id`),
  KEY `idx_record_reminder` (`user_id`,`status`,`deleted_at`,`remind_at`,`id`),
  KEY `idx_record_duplicate` (`user_id`,`content_digest`,`deleted_at`,`id`),
  KEY `idx_admin_record_created` (`created_at`,`id`),
  CONSTRAINT `fk_record_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`),
  CONSTRAINT `ck_record_source` CHECK ((`source_type` in (0,1,2))),
  CONSTRAINT `ck_record_status` CHECK ((`status` in (0,1,2))),
  CONSTRAINT `ck_record_type` CHECK ((`content_type` between 0 and 7)),
  CONSTRAINT `ck_record_reminder_repeat` CHECK (
    (`reminder_repeat` = 'once' AND `reminder_zone` IS NULL)
    OR (`reminder_repeat` IN ('daily','weekly','monthly') AND `reminder_zone` IS NOT NULL AND `remind_at` IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 创建收纳的幂等回执
CREATE TABLE `sb_idempotency_key` (
  `user_id` bigint NOT NULL,
  `operation` varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `client_key` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `request_digest` binary(32) NOT NULL,
  `resource_id` bigint NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  PRIMARY KEY (`user_id`,`operation`,`client_key`),
  KEY `idx_idempotency_expires` (`expires_at`,`user_id`),
  CONSTRAINT `fk_idempotency_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 已暂存或绑定的附件
CREATE TABLE `sb_attachment` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `record_id` bigint DEFAULT NULL,
  `upload_key` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `digest` binary(32) NOT NULL,
  `kind` varchar(8) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `stored_path` varchar(180) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `thumb_path` varchar(180) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `mime_type` varchar(32) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `size_bytes` bigint NOT NULL,
  `width_px` int NOT NULL DEFAULT '0',
  `height_px` int NOT NULL DEFAULT '0',
  `duration_ms` int NOT NULL DEFAULT '0',
  `status` varchar(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `expires_at` datetime(3) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `created_at` datetime(3) NOT NULL,
  `text_status` varchar(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'NONE',
  `extracted_text` text DEFAULT NULL,
  `recognition_at` datetime(3) DEFAULT NULL,
  `recognition_run` char(36) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attachment_upload` (`user_id`,`upload_key`),
  UNIQUE KEY `uk_attachment_file` (`stored_path`),
  KEY `idx_attachment_parent` (`user_id`,`record_id`,`status`,`sort_order`,`id`),
  KEY `idx_attachment_sweep` (`status`,`expires_at`,`id`),
  KEY `idx_attachment_recognition` (`text_status`,`recognition_at`,`id`),
  CONSTRAINT `ck_attachment_text_status` CHECK (`text_status` IN ('NONE','PENDING','RUNNING','READY','EMPTY','FAILED')),
  CONSTRAINT `fk_attachment_record` FOREIGN KEY (`user_id`, `record_id`) REFERENCES `sb_record` (`user_id`, `id`),
  CONSTRAINT `fk_attachment_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`),
  CONSTRAINT `ck_attachment_kind` CHECK ((`kind` in (_utf8mb4'image',_utf8mb4'voice'))),
  CONSTRAINT `ck_attachment_status` CHECK ((`status` in (_utf8mb4'UPLOADING',_utf8mb4'FAILED',_utf8mb4'STAGED',_utf8mb4'BOUND',_utf8mb4'DELETING',_utf8mb4'DELETED')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 失败后可续作的媒体清理任务
CREATE TABLE `sb_media_gc` (
  `path` varchar(180) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `eligible_at` datetime(3) NOT NULL,
  PRIMARY KEY (`path`),
  KEY `idx_media_gc_due` (`eligible_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 用户自己的标签
CREATE TABLE `sb_tag` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `name` varchar(32) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tag_name` (`user_id`,`name`),
  UNIQUE KEY `uk_tag_owner_id` (`user_id`,`id`),
  CONSTRAINT `fk_tag_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 同一账号下的记录与标签关联
CREATE TABLE `sb_record_tag` (
  `user_id` bigint NOT NULL,
  `record_id` bigint NOT NULL,
  `tag_id` bigint NOT NULL,
  PRIMARY KEY (`user_id`,`record_id`,`tag_id`),
  KEY `idx_record_tags_lookup` (`user_id`,`tag_id`,`record_id`),
  CONSTRAINT `fk_record_tag_record` FOREIGN KEY (`user_id`, `record_id`) REFERENCES `sb_record` (`user_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `fk_record_tag_tag` FOREIGN KEY (`user_id`, `tag_id`) REFERENCES `sb_tag` (`user_id`, `id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 当前微信提醒投递状态
CREATE TABLE `sb_reminder_delivery` (
  `record_id` bigint NOT NULL,
  `user_id` bigint NOT NULL,
  `schedule_version` int unsigned NOT NULL,
  `remind_at` datetime(3) NOT NULL,
  `template_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `target_state` varchar(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `status` varchar(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PENDING',
  `dispatch_started_at` datetime(3) DEFAULT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  `wx_errcode` int DEFAULT NULL,
  PRIMARY KEY (`record_id`),
  KEY `idx_reminder_due` (`status`,`remind_at`,`record_id`),
  KEY `idx_reminder_sending` (`status`,`dispatch_started_at`,`record_id`),
  KEY `idx_reminder_owner` (`user_id`,`record_id`),
  KEY `idx_admin_reminder_finished` (`finished_at`,`status`,`wx_errcode`),
  CONSTRAINT `fk_reminder_record` FOREIGN KEY (`user_id`, `record_id`) REFERENCES `sb_record` (`user_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `ck_delivery_state` CHECK ((`target_state` in (_utf8mb4'developer',_utf8mb4'trial',_utf8mb4'formal'))),
  CONSTRAINT `ck_delivery_status` CHECK ((`status` in (_utf8mb4'PENDING',_utf8mb4'SENDING',_utf8mb4'SENT',_utf8mb4'FAILED',_utf8mb4'UNKNOWN',_utf8mb4'EXPIRED')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 保留已恢复备份包的回执，重复上传同一文件不会再插入记录；注销时随账号移除。
CREATE TABLE `sb_backup_import` (
  `user_id` bigint NOT NULL,
  `archive_sha256` binary(32) NOT NULL,
  `records_count` int NOT NULL,
  `attachments_count` int NOT NULL,
  `tags_added` int NOT NULL,
  `restored_at` datetime(3) NOT NULL,
  PRIMARY KEY (`user_id`,`archive_sha256`),
  CONSTRAINT `fk_backup_import_user` FOREIGN KEY (`user_id`) REFERENCES `sb_user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Web 管理后台与运行配置（独立于小程序账号）
CREATE TABLE sb_admin_account (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  password_hash VARCHAR(100) CHARACTER SET ascii NOT NULL,
  role VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL,
  last_login_at DATETIME(3) NULL,
  CHECK (role IN ('OWNER','VIEWER'))
) ENGINE=InnoDB;

CREATE TABLE sb_runtime_config_revision (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  settings_json JSON NOT NULL,
  actor_id BIGINT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_runtime_revision_actor FOREIGN KEY (actor_id) REFERENCES sb_admin_account(id)
) ENGINE=InnoDB;

CREATE TABLE sb_runtime_config (
  id TINYINT NOT NULL PRIMARY KEY,
  active_version BIGINT NULL,
  CONSTRAINT ck_runtime_singleton CHECK (id = 1),
  CONSTRAINT fk_runtime_active FOREIGN KEY (active_version) REFERENCES sb_runtime_config_revision(id)
) ENGINE=InnoDB;
INSERT INTO sb_runtime_config (id) VALUES (1);

CREATE TABLE sb_runtime_secret (
  id TINYINT NOT NULL PRIMARY KEY,
  app_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  credential_version BIGINT NOT NULL,
  key_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  nonce BINARY(12) NOT NULL,
  sealed VARBINARY(128) NOT NULL,
  CONSTRAINT fk_runtime_secret_head FOREIGN KEY (id) REFERENCES sb_runtime_config(id),
  CONSTRAINT fk_runtime_secret_version FOREIGN KEY (credential_version) REFERENCES sb_runtime_config_revision(id)
) ENGINE=InnoDB;

CREATE TABLE sb_admin_audit (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT NULL,
  action VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  config_version BIGINT NULL,
  summary VARCHAR(1000) NOT NULL,
  request_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL,
  KEY idx_admin_audit_action(action, id),
  CONSTRAINT fk_admin_audit_actor FOREIGN KEY (actor_id) REFERENCES sb_admin_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 管理台登录会话：只存令牌摘要，不与小程序会话混用。
CREATE TABLE sb_admin_session (
  token_digest BINARY(32) NOT NULL PRIMARY KEY,
  admin_id BIGINT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY idx_admin_session_account (admin_id),
  KEY idx_admin_session_expiry (expires_at),
  CONSTRAINT fk_admin_session_admin FOREIGN KEY (admin_id) REFERENCES sb_admin_account(id) ON DELETE CASCADE
) ENGINE=InnoDB;
