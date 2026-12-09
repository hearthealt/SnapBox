package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.snapbox.dto.RecordDtos;
import com.snapbox.exception.ApiProblem;
import java.util.List;
import org.junit.jupiter.api.Test;

class RecordDraftTest {
    @Test
    void preservesRawTextAndUsesFirstNonEmptyLineForTitle() {
        String original = "\n  会议备忘 📎  \r\n保留换行和空格  ";
        RecordDraft draft = RecordDraft.from(input(original), "Asia/Shanghai");
        assertEquals(original, draft.content());
        assertEquals("会议备忘 📎", draft.title());
        assertEquals(0, draft.sourceType());
        assertEquals("Asia/Shanghai", draft.zoneId());
    }

    @Test
    void validatesByCodePointRatherThanUtf16Unit() {
        String field = "📎".repeat(10_000);
        RecordDraft draft = RecordDraft.from(input(field), "UTC");
        assertEquals("📎".repeat(100), draft.title());
        assertThrows(ApiProblem.class, () -> RecordDraft.from(input(field + "好"), "UTC"));
        assertThrows(ApiProblem.class, () -> RecordDraft.from(input(" \n\t\u3000\u00a0"), "UTC"));
        assertThrows(ApiProblem.class, () -> RecordDraft.from(input("坏" + (char) 0xD800), "UTC"));
    }

    @Test
    void normalizesDefaultsForReplayButKeepsMeaningfulEditsDistinct() {
        RecordDraft implicit = RecordDraft.from(input("清单"), "Asia/Shanghai");
        RecordDraft explicit = RecordDraft.from(new RecordDtos.CreateRequest(" 清单 ", "清单", "", 0, "Asia/Shanghai",
            List.of(), List.of(), JsonNodeFactory.instance.objectNode()), "UTC");
        assertArrayEquals(implicit.digest(), explicit.digest());
        RecordDraft changed = RecordDraft.from(input("清单 "), "Asia/Shanghai");
        assertFalse(java.security.MessageDigest.isEqual(implicit.digest(), changed.digest()));
        assertThrows(ApiProblem.class, () -> RecordDraft.from(input("清单"), "+08:00"));
    }

    @Test
    void attachmentAndTagIdsAreValidatedAndCoveredByTheCreateDigest() {
        var draft = RecordDraft.from(new RecordDtos.CreateRequest(null, "", null, 2,
            null, List.of("10"), List.of("30", "31"), null), "UTC");
        assertEquals(List.of(10L), draft.tags());
        assertEquals(List.of(30L, 31L), draft.attachments());
        var reordered = RecordDraft.from(new RecordDtos.CreateRequest(null, "", null, 2,
            null, List.of("10"), List.of("31", "30"), null), "UTC");
        assertFalse(java.security.MessageDigest.isEqual(draft.digest(), reordered.digest()));
        assertThrows(ApiProblem.class, () -> RecordDraft.from(new RecordDtos.CreateRequest(null, "有图", null, 2,
            null, null, List.of("30", "30"), null), "UTC"));
        assertThrows(ApiProblem.class, () -> RecordDraft.from(new RecordDtos.CreateRequest(null, "有标签", null, 0,
            null, List.of("他人"), null, null), "UTC"));
    }

    private RecordDtos.CreateRequest input(String content) {
        return new RecordDtos.CreateRequest(null, content, null, null, null, null, null, null);
    }
}
