package com.snapbox.admin.mapper;

import com.snapbox.admin.service.AdminAccounts.Principal;
import java.time.LocalDateTime;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AdminSessionMapper {
    private final JdbcTemplate db;
    public AdminSessionMapper(JdbcTemplate db) { this.db=db; }

    public int insert(byte[] digest,long adminId,LocalDateTime now,LocalDateTime expiresAt) {
        return db.update("""
            INSERT INTO sb_admin_session(token_digest,admin_id,created_at,expires_at)
            SELECT ?,id,?,? FROM sb_admin_account WHERE id=? AND enabled=TRUE
            """,digest,now,expiresAt,adminId);
    }

    public Principal active(byte[] digest,LocalDateTime now) {
        // 权限与停用状态每次从账号表读取；SQL 本身保证过期记录不能使用。
        var rows=db.query("""
            SELECT a.id,a.username,a.role FROM sb_admin_session s JOIN sb_admin_account a ON a.id=s.admin_id
            WHERE s.token_digest=? AND s.expires_at>? AND a.enabled=TRUE
            """,(r,n)->new Principal(r.getLong(1),r.getString(2),r.getString(3)),digest,now);
        return rows.isEmpty()?null:rows.getFirst();
    }

    public void delete(byte[] digest) {
        db.update("DELETE FROM sb_admin_session WHERE token_digest=?",digest);
    }

    public void deleteExpired(LocalDateTime now) {
        db.update("DELETE FROM sb_admin_session WHERE expires_at<=? ORDER BY expires_at,token_digest LIMIT 500",now);
    }
}
