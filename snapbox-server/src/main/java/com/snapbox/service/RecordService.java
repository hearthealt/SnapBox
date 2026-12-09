package com.snapbox.service;

import com.snapbox.dto.RecordDtos.*;
import com.snapbox.security.AuthScope;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public interface RecordService {
    CreateResult create(AuthScope scope,String key,CreateRequest request);
    Detail detail(AuthScope scope,long id);
    Page list(AuthScope scope,int limit,String cursor,Filter filter);
    Detail edit(AuthScope scope,long id,int version,CreateRequest input);
    Detail favorite(AuthScope scope,long id,int version,Boolean value);
    Detail status(AuthScope scope,long id,int version,Integer value);
    Detail reminder(AuthScope scope,long id,int version,Instant at,String wechatTemplateId,String repeat);
    BatchResult batch(AuthScope scope,BatchChange input);
    List<Duplicate> duplicates(AuthScope scope,DuplicateCheck input);
    TrashItem trash(AuthScope scope,long id,int version);
    TrashPage trashPage(AuthScope scope,int limit,String cursor);
    Detail restore(AuthScope scope,long id,int version);
    void purge(AuthScope scope,long id,int version);
    List<Summary> reminders(AuthScope scope);
    List<Tag> tags(AuthScope scope);
    Tag saveTag(AuthScope scope,Long id,String name);
    void deleteTag(AuthScope scope,long id);
    Map<String,Object> export(AuthScope scope);
    record CreateResult(Created data,boolean replayed) {}
}
