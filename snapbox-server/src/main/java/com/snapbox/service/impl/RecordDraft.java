package com.snapbox.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.snapbox.dto.RecordDtos;
import com.snapbox.exception.ApiProblem;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.ZoneId;
import java.util.*;
import java.util.regex.Pattern;

/** 原文不做转换；标题、类型与结构化识别是可重建的独立字段。 */
record RecordDraft(String title,String content,String note,int sourceType,String zoneId,int contentType,
                   Integer chosenType,List<Long> tags,List<Long> attachments,Map<String,String> recognized,Map<String,String> override) {
    private static final Set<String> ZONES = ZoneId.getAvailableZoneIds();
    private static final Pattern URL = Pattern.compile("(?i)https?://[^\\s<>\\[\\]，。；！？]+",Pattern.UNICODE_CHARACTER_CLASS);
    private static final Pattern PHONE = Pattern.compile("(?<![0-9])(?:1[3-9][0-9]{9}|0[0-9]{2,3}[- ]?[0-9]{7,8})(?![0-9])");
    private static final Pattern ADDRESS = Pattern.compile("[^，。；\\r\\n]{2,90}(?:省|市|区|县|镇|街道|路|街|大道|小区|园区)[^，。；\\r\\n]{1,60}");
    private static final Pattern DATE = Pattern.compile("(?:20[0-9]{2}[-/年][0-9]{1,2}[-/月][0-9]{1,2}日?|[0-9]{1,2}月[0-9]{1,2}日|今[天晚]|明[天早晚]|后天|下?周[一二三四五六日天])(?:[^，。；\\r\\n]{0,8}?(?:[0-9]{1,2}[:点时][0-9]{0,2}分?|[一二三四五六七八九十]+点(?:半)?))?");
    private static final Pattern AMOUNT = Pattern.compile("[¥￥]\\s*[0-9]+(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?\\s*(?:元|块)");

    static RecordDraft from(RecordDtos.CreateRequest input,String defaultZone) {
        String content=text(input.content(),10_000,"正文");
        List<Long> attachments=ids(input.attachmentIds(),10,"附件"), tags=ids(input.tagIds(),12,"标签");
        if (content.codePoints().allMatch(cp->Character.isWhitespace(cp)||Character.isSpaceChar(cp)) && attachments.isEmpty()) {
            throw ApiProblem.invalidInput("请输入正文或添加附件");
        }
        int source=input.sourceType()==null?0:input.sourceType();
        if (source<0 || source>2) throw ApiProblem.invalidInput("收纳来源无效");
        String zone=input.zoneId()==null?defaultZone:input.zoneId();
        if (zone==null || zone.length()>64 || (!"UTC".equals(zone) && !ZONES.contains(zone))) throw ApiProblem.invalidInput("时区无效");
        Map<String,String> found=recognize(content), override=override(input.recognitionOverride());
        int guessed=guess(found);
        Integer chosen=input.contentType();
        if (chosen!=null && (chosen<0 || chosen>7)) throw ApiProblem.invalidInput("记录类型无效");
        String title=text(input.title(),100,"标题").strip();
        if (title.isEmpty()) title=firstCodePoints(content.lines().map(String::strip).filter(s->!s.isEmpty()).findFirst()
            .orElse(attachments.isEmpty()?"文字收纳":"媒体收纳"),100);
        return new RecordDraft(title,content,text(input.note(),2_000,"备注"),source,zone,chosen==null?guessed:chosen,
            chosen,tags,attachments,found,override);
    }

    static Map<String,String> recognize(String content) {
        String value=java.text.Normalizer.normalize(content,java.text.Normalizer.Form.NFKC);
        var found=new LinkedHashMap<String,String>();
        capture(found,"url",URL,value); capture(found,"phone",PHONE,value); capture(found,"date",DATE,value);
        capture(found,"amount",AMOUNT,value); capture(found,"address",ADDRESS,value);
        return found;
    }
    static int guess(Map<String,String> recognized) {
        if (recognized.containsKey("url")) return 1;
        if (recognized.containsKey("date")) return 4;
        if (recognized.containsKey("phone")) return 2;
        if (recognized.containsKey("address")) return 3;
        return recognized.containsKey("amount")?5:0;
    }
    private static void capture(Map<String,String> data,String key,Pattern p,String input) {
        var match=p.matcher(input);
        if (match.find()) data.put(key,firstCodePoints(match.group(),500));
    }
    private static Map<String,String> override(JsonNode input) {
        var map=new TreeMap<String,String>();
        if (input==null || input.isNull()) return map;
        if (!input.isObject()) throw ApiProblem.invalidInput("识别修正格式无效");
        input.fields().forEachRemaining(entry->{
            if (!Set.of("url","phone","date","amount","address").contains(entry.getKey()) || !entry.getValue().isTextual()) {
                throw ApiProblem.invalidInput("识别修正字段无效");
            }
            map.put(entry.getKey(),text(entry.getValue().textValue(),500,"识别修正"));
        });
        return map;
    }
    static List<Long> ids(List<String> raw,int limit,String label) {
        if (raw==null) return List.of();
        if (raw.size()>limit) throw ApiProblem.invalidInput(label+"数量超限");
        var ids=new LinkedHashSet<Long>();
        for (String id : raw) {
            try {
                if (id==null || !id.matches("[1-9][0-9]{0,18}") || !ids.add(Long.parseLong(id))) throw new NumberFormatException();
            } catch (NumberFormatException e) { throw ApiProblem.invalidInput(label+"编号无效或重复"); }
        }
        return List.copyOf(ids);
    }
    static String text(String value,int max,String field) {
        if (value==null) return "";
        if (value.codePointCount(0,value.length())>max) throw ApiProblem.invalidInput(field+"最多 "+max+" 字符");
        if (value.codePoints().anyMatch(cp->cp>=Character.MIN_SURROGATE&&cp<=Character.MAX_SURROGATE)) throw ApiProblem.invalidInput(field+"含有无效字符");
        return value;
    }
    static String firstCodePoints(String text,int length) {
        return text.substring(0,text.offsetByCodePoints(0,Math.min(length,text.codePointCount(0,text.length()))));
    }
    byte[] digest() {
        try {
            var digest=MessageDigest.getInstance("SHA-256");
            // 无附件、标签或显式类型时兼容 M1 文字提交回执。
            var fields=new ArrayList<>(List.of("record-create:v1",title,content,note,Integer.toString(sourceType),zoneId));
            if (!tags.isEmpty() || !attachments.isEmpty() || chosenType!=null || !override.isEmpty()) {
                fields.add(tags.stream().sorted().toList().toString()); fields.add(attachments.toString());
                fields.add(String.valueOf(chosenType));
                override.forEach((k,v)->{ fields.add(k); fields.add(v); });
            }
            for (String field : fields) {
                byte[] bytes=field.getBytes(StandardCharsets.UTF_8);
                digest.update(ByteBuffer.allocate(4).putInt(bytes.length).array()); digest.update(bytes);
            }
            return digest.digest();
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
