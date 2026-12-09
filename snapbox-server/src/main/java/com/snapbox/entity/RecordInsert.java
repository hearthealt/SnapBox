package com.snapbox.entity;

import java.time.LocalDateTime;

/** 建档或编辑时已验证的内容，归属从服务端会话获取。 */
public record RecordInsert(long ownerId, String title, String content, String note, int sourceType, int contentType,
                           String zoneId, String recognized, String overrideJson, LocalDateTime createdAt) {}
