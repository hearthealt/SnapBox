package com.snapbox.entity;

/** 只在读取本人资料时加载头像，鉴权及记录查询不读取图片字节。 */
public record UserProfile(long id, String nickname, String zoneId, String avatarPath) {}
