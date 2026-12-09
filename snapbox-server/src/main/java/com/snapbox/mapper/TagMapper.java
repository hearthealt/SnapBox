package com.snapbox.mapper;

import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface TagMapper {
    record TagRow(long id,String name) {}

    @Select("SELECT id,name FROM sb_tag WHERE user_id=#{owner} ORDER BY name,id")
    List<TagRow> list(long owner);

    @Select("SELECT id,name FROM sb_tag WHERE user_id=#{owner} AND id=#{id}")
    TagRow byId(@Param("owner") long owner,@Param("id") long id);

    @Insert("INSERT INTO sb_tag(user_id,name) VALUES(#{owner},#{name})")
    void create(@Param("owner") long owner,@Param("name") String name);

    @Update("UPDATE sb_tag SET name=#{name} WHERE user_id=#{owner} AND id=#{id}")
    void rename(@Param("owner") long owner,@Param("id") long id,@Param("name") String name);

    @Delete("DELETE FROM sb_tag WHERE user_id=#{owner} AND id=#{id}")
    int remove(@Param("owner") long owner,@Param("id") long id);

    @Select("SELECT tag_id FROM sb_record_tag WHERE user_id=#{owner} AND record_id=#{record} ORDER BY tag_id")
    List<Long> ids(@Param("owner") long owner,@Param("record") long record);

    @Delete("DELETE FROM sb_record_tag WHERE user_id=#{owner} AND record_id=#{record}")
    void clear(@Param("owner") long owner,@Param("record") long record);

    @Insert("INSERT INTO sb_record_tag(user_id,record_id,tag_id) VALUES(#{owner},#{record},#{tag})")
    void link(@Param("owner") long owner,@Param("record") long record,@Param("tag") long tag);
}
