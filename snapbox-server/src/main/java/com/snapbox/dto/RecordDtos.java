package com.snapbox.dto;

import com.fasterxml.jackson.databind.JsonNode;
import com.snapbox.entity.ReminderDelivery;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;

/** 对外 ID 用十进制字符串，避免 JavaScript 精度损失。 */
public final class RecordDtos {
    private RecordDtos() {}

    public record CreateRequest(String title, String content, String note, Integer sourceType, String zoneId,
                                List<String> tagIds, List<String> attachmentIds, JsonNode recognitionOverride,
                                Integer contentType) {
        public CreateRequest(String title,String content,String note,Integer sourceType,String zoneId,List<String> tagIds,
                             List<String> attachmentIds,JsonNode override) {
            this(title,content,note,sourceType,zoneId,tagIds,attachmentIds,override,null);
        }
    }
    public record Created(String id, String title, int contentType, int status, int version, Instant createdAt) {}
    public record Detail(String id, String title, int contentType, int status, boolean favorite, String excerpt,
                         int attachmentCount, int version, Instant createdAt, String content, String note, String zoneId,
                         Object recognizedData, Object recognitionOverride, List<String> tagIds, List<String> attachmentIds,
                         Instant updatedAt, Instant remindAt, List<AttachmentDtos.Item> attachments,
                         String wechatReminderTemplateId, ReminderDelivery.Status wechatReminderStatus,
                         String reminderRepeat, String reminderZone, Instant reminderFirstAt, Instant lastRemindedAt) {}
    public record Summary(String id, String title, int contentType, int status, boolean favorite, String excerpt,
                          int attachmentCount, int version, Instant createdAt, String coverPath, Instant remindAt,
                          String reminderRepeat, Instant lastRemindedAt) {}
    public record Page(List<Summary> items, String nextCursor) {}
    public record TrashItem(String id, String title, int version, Instant deletedAt, Instant purgeAfter) {}
    public record TrashPage(List<TrashItem> items, String nextCursor) {}
    public record Filter(Integer contentType, Integer status, Boolean favorite, Long tagId, String keyword,
                         LocalDateTime startAt, LocalDateTime endAt) {
        public String cursorScope() {
            return (keyword==null ? "0:" : keyword.length()+":"+keyword)+"|"+contentType+"|"+status+"|"+favorite+"|"+tagId+"|"+startAt+"|"+endAt;
        }
    }
    public record StatusChange(Integer status) {}
    public record FavoriteChange(Boolean favorite) {}
    public record ReminderChange(Instant remindAt, String wechatTemplateId, String repeat) {}
    public record BatchTarget(String id, Integer version) {}
    public record BatchChange(String action, List<BatchTarget> records) {}
    public record BatchResult(int updated) {}
    public record DuplicateCheck(String content, List<String> attachmentIds) {}
    public record Duplicate(String id, String title, int status) {}
    public record Tag(String id, String name) {}
    public record TagName(String name) {}
}
