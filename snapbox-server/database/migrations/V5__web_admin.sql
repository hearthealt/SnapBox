-- 管理员与热配置独立于小程序账号。通过迁移账号执行；旧库原有表不变。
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

-- 后台查询按注册/创建日期扫描，只增加覆盖高频统计的索引，迁移时预留 DDL 窗口。
ALTER TABLE sb_user ADD KEY idx_admin_user_created (created_at,id);
ALTER TABLE sb_record ADD KEY idx_admin_record_created (created_at,id);
ALTER TABLE sb_reminder_delivery ADD KEY idx_admin_reminder_finished (finished_at,status,wx_errcode);
