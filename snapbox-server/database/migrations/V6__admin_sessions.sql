-- Web 管理会话独立持久化，仅保存随机令牌的摘要；已执行 V5 的库只补此迁移。
CREATE TABLE sb_admin_session (
  token_digest BINARY(32) NOT NULL PRIMARY KEY,
  admin_id BIGINT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY idx_admin_session_account (admin_id),
  KEY idx_admin_session_expiry (expires_at),
  CONSTRAINT fk_admin_session_admin FOREIGN KEY (admin_id) REFERENCES sb_admin_account(id) ON DELETE CASCADE
) ENGINE=InnoDB;
