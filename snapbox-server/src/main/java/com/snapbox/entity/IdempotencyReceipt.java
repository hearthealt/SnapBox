package com.snapbox.entity;

import java.time.LocalDateTime;

/** 首次成功保存留下的回执，用于识别重试和同键异参。 */
public record IdempotencyReceipt(byte[] digest, long recordId, LocalDateTime expiresAt) {}
