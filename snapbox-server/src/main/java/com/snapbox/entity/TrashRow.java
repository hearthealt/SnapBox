package com.snapbox.entity;

import java.time.LocalDateTime;

public record TrashRow(long id, long userId, String title, int version, LocalDateTime deletedAt, LocalDateTime purgeAfter) {}
