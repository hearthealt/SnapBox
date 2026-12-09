package com.snapbox.service.impl;

import com.snapbox.exception.ApiProblem;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.Set;

/** 站内循环由首次提醒推算，不改记录版本，不为下次循环复用微信授权。 */
final class ReminderRecurrence {
    private static final Set<String> OPTIONS = Set.of("once", "daily", "weekly", "monthly");

    static String repeat(String value) {
        if (value == null) return "once";
        if (!OPTIONS.contains(value)) throw ApiProblem.invalidInput("提醒重复频率无效");
        return value;
    }

    static ZoneId zone(String id) {
        if (id == null || id.length() > 64 || !ZoneId.getAvailableZoneIds().contains(id)) {
            throw ApiProblem.invalidInput("提醒时区无效");
        }
        return ZoneId.of(id);
    }

    static Slots slots(Instant first, String repeat, String zone, Instant now) {
        if (first == null || "once".equals(repeat) || first.isAfter(now)) return new Slots(first, null);
        ZonedDateTime anchor = first.atZone(zone(zone));
        LocalDate from = anchor.toLocalDate(), today = now.atZone(anchor.getZone()).toLocalDate();
        long days = ChronoUnit.DAYS.between(from, today);
        long index = Math.max(0, switch (repeat) {
            case "daily" -> days;
            case "weekly" -> days / 7;
            case "monthly" -> ChronoUnit.MONTHS.between(YearMonth.from(from), YearMonth.from(today));
            default -> throw new IllegalStateException("未知的提醒频率");
        });
        Instant last = occurrence(anchor, repeat, index);
        if (index > 0 && last.isAfter(now)) last = occurrence(anchor, repeat, --index);
        Instant next = occurrence(anchor, repeat, index + 1);
        // 极少数时区会跳过整天；日期重合时仍只展示一次，并取严格在未来的下一次。
        while (!next.isAfter(now)) {
            last = next;
            next = occurrence(anchor, repeat, ++index + 1);
        }
        return new Slots(next, last);
    }

    private static Instant occurrence(ZonedDateTime anchor, String repeat, long count) {
        var local = anchor.toLocalDateTime();
        var date = switch (repeat) {
            case "daily" -> local.plusDays(count);
            case "weekly" -> local.plusWeeks(count);
            case "monthly" -> local.plusMonths(count);
            default -> throw new IllegalStateException("未知的提醒频率");
        };
        // 每月从原日期计算，不因二月月底夹紧而把后续月份固定在 28 日。
        return ZonedDateTime.ofLocal(date, anchor.getZone(), anchor.getOffset()).toInstant();
    }

    record Slots(Instant next, Instant last) {}
    private ReminderRecurrence() {}
}
