package com.snapbox.entity;

/** 有效账号查询的结果，只映射后续业务需要的列。 */
public record UserAccount(long id, String nickname, String zoneId, String appId) {}
