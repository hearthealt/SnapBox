package com.snapbox.service;

import com.snapbox.dto.RecognitionDtos.Item;
import com.snapbox.security.AuthScope;
import java.util.List;

public interface RecognitionService {
    List<Item> list(AuthScope account,long recordId);
    Item enqueue(AuthScope account,long recordId,long attachmentId);
}
