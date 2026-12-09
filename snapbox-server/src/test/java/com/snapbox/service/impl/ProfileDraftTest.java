package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.*;

import com.snapbox.exception.ApiProblem;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

class ProfileDraftTest {
    @Test
    void limitsNicknameByUnicodeCharactersAndRejectsControls() {
        assertNull(ProfileDraft.nickname(null));
        assertEquals("整理员 📎", ProfileDraft.nickname("  整理员 📎  "));
        assertEquals("📎".repeat(32), ProfileDraft.nickname("📎".repeat(32)));
        assertThrows(ApiProblem.class, () -> ProfileDraft.nickname("📎".repeat(33)));
        assertThrows(ApiProblem.class, () -> ProfileDraft.nickname(" \u00a0 "));
        assertThrows(ApiProblem.class, () -> ProfileDraft.nickname("收纳\n用户"));
    }

    @Test
    void rejectsOversizedAndUnsupportedAvatarPayloads() throws Exception {
        assertNull(ProfileDraft.avatar(null));
        assertEquals(41300, assertThrows(ApiProblem.class, () -> ProfileDraft.avatar(
            new ByteArrayInputStream(new byte[2 * 1024 * 1024 + 1]))).code());
        assertEquals(42200, assertThrows(ApiProblem.class, () -> ProfileDraft.avatar(
            new ByteArrayInputStream(new byte[]{1, 2, 3}))).code());
        var tooWide = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(4097, 1, BufferedImage.TYPE_INT_RGB), "png", tooWide));
        assertEquals(42200, assertThrows(ApiProblem.class, () -> ProfileDraft.avatar(
            new ByteArrayInputStream(tooWide.toByteArray()))).code());
    }
}
