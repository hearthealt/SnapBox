package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.*;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class ReminderRecurrenceTest {
    @Test void dailyAndWeeklyKeepWallTimeAcrossDaylightSaving() {
        var first=Instant.parse("2026-03-07T14:00:00Z"); // 纽约 09:00
        var now=Instant.parse("2026-03-08T13:00:00Z");
        var daily=ReminderRecurrence.slots(first,"daily","America/New_York",now);
        assertEquals(now,daily.last());
        assertEquals(Instant.parse("2026-03-09T13:00:00Z"),daily.next());
        var weekly=ReminderRecurrence.slots(first,"weekly","America/New_York",now);
        assertEquals(first,weekly.last());
        assertEquals(Instant.parse("2026-03-14T13:00:00Z"),weekly.next());
    }

    @Test void monthlyClampsShortMonthWithoutDriftingTheAnchor() {
        var first=Instant.parse("2026-01-31T01:00:00Z");
        var before=ReminderRecurrence.slots(first,"monthly","Asia/Shanghai",first.minusSeconds(1));
        assertEquals(first,before.next()); assertNull(before.last());
        var now=Instant.parse("2026-03-01T01:00:00Z");
        var monthly=ReminderRecurrence.slots(first,"monthly","Asia/Shanghai",now);
        assertEquals(Instant.parse("2026-02-28T01:00:00Z"),monthly.last());
        assertEquals(Instant.parse("2026-03-31T01:00:00Z"),monthly.next());
    }
}
