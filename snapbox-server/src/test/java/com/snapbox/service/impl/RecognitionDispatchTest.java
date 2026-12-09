package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.snapbox.entity.AttachmentText;
import com.snapbox.entity.UserAccount;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.mapper.RecognitionMapper;
import com.snapbox.mapper.RecordMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.AuthScope;
import com.snapbox.storage.LocalMediaStorage;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class RecognitionDispatchTest {
    @Test
    void commitWakesWorkerAndItDrainsBothTasksWithoutSchedulerDelay() throws Exception {
        var jobs=mock(RecognitionMapper.class);
        var users=mock(UserMapper.class);
        var engine=mock(LocalMediaText.class);
        var storage=mock(LocalMediaStorage.class);
        var clock=Clock.fixed(Instant.parse("2026-12-09T11:00:00Z"),ZoneOffset.UTC);
        var now=LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
        var account=new AuthScope(1L,"收纳员","Asia/Shanghai","wx-test");
        var service=new RecognitionServiceImpl(jobs,mock(RecordMapper.class),users,engine,storage,clock);
        when(users.lockActive(1L)).thenReturn(new UserAccount(1L,account.nickname(),account.zoneId(),account.appId()));
        when(jobs.get(1L,2L,3L)).thenReturn(new AttachmentText(3L,"image","NONE",null));
        when(jobs.enqueue(1L,2L,3L,now)).thenReturn(1);
        when(engine.available(anyString())).thenReturn(true);
        when(storage.read("image.jpg")).thenReturn(Path.of("image.jpg"));
        when(storage.read("voice.mp3")).thenReturn(Path.of("voice.mp3"));
        when(engine.read("image",Path.of("image.jpg"))).thenReturn("图片文字");
        when(engine.read("voice",Path.of("voice.mp3"))).thenReturn("语音文字");
        when(jobs.claim(anyLong(),anyString(),eq(now),eq(now.minusMinutes(4)))).thenReturn(1);
        var drained=new CountDownLatch(1);
        when(jobs.next(eq(now.minusMinutes(4)),eq(true),eq(true))).thenReturn(
            new AttachmentText.Task(3L,"image","image.jpg",now),new AttachmentText.Task(4L,"voice","voice.mp3",now))
            .thenAnswer(call -> { drained.countDown(); return null; });

        List<TransactionSynchronization> callbacks;
        TransactionSynchronizationManager.initSynchronization();
        try {
            assertEquals("PENDING",service.enqueue(account,2L,3L).status());
            verify(jobs,never()).next(any(),anyBoolean(),anyBoolean());
            callbacks=TransactionSynchronizationManager.getSynchronizations();
        } finally { TransactionSynchronizationManager.clearSynchronization(); }
        assertEquals(1,callbacks.size());
        callbacks.getFirst().afterCommit();
        assertTrue(drained.await(2,TimeUnit.SECONDS),"提交后应及时处理已有任务，不等下一轮定时扫描");
        verify(jobs).finish(eq(3L),anyString(),eq("READY"),eq("图片文字"),eq(now));
        verify(jobs).finish(eq(4L),anyString(),eq("READY"),eq("语音文字"),eq(now));
    }
}
