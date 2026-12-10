package com.snapbox.config.runtime;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class RuntimeSettingsTest {
    private static final RuntimeSettings DEFAULTS=values(7,8);

    @Test void decodesOldRevisionsAndPreservesActivePolicyForOldClients() throws Exception {
        var old=new ObjectMapper().readValue("""
            {"loginEnabled":true,"registrationEnabled":true,"remindersEnabled":false,"reminderTemplateId":"",
             "ocrEnabled":true,"voiceEnabled":true,"uploadsEnabled":true,"imageMiB":10,"voiceMiB":2,"slowMs":300}
            """,RuntimeSettings.class);
        assertEquals(DEFAULTS,old.withSessionDefaults(DEFAULTS));
        assertEquals(values(3,12),old.withSessionDefaults(values(3,12)));
        assertEquals(values(3,8),values(3,null).withSessionDefaults(DEFAULTS));
    }

    @Test void validatesIndependentLimitsAndAuditsChanges() {
        assertThrows(IllegalArgumentException.class,()->values(0,8));
        assertThrows(IllegalArgumentException.class,()->values(31,8));
        assertThrows(IllegalArgumentException.class,()->values(7,0));
        assertThrows(IllegalArgumentException.class,()->values(7,25));
        assertEquals("小程序登录有效期（天）：7 → 3；管理台登录有效期（小时）：8 → 12",values(3,12).changesFrom(DEFAULTS,false));
    }

    private static RuntimeSettings values(Integer days,Integer hours) {
        return new RuntimeSettings(true,true,false,"",true,true,true,10,2,300,days,hours);
    }
}
