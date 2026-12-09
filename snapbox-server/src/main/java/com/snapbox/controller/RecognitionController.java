package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.RecognitionDtos.Item;
import com.snapbox.security.AuthScope;
import com.snapbox.service.RecognitionService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/records/{id}/recognitions")
public class RecognitionController {
    private final RecognitionService recognition;
    RecognitionController(RecognitionService recognition) { this.recognition=recognition; }

    @GetMapping
    ApiResponse<List<Item>> list(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account, @PathVariable("id") String id,
            HttpServletRequest request) {
        return ApiResponse.ok(request,recognition.list(account,RecordController.parseId(id)));
    }

    @PostMapping("/{attachmentId}")
    ApiResponse<Item> enqueue(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account, @PathVariable("id") String id,
            @PathVariable("attachmentId") String attachmentId,HttpServletRequest request) {
        return ApiResponse.ok(request,recognition.enqueue(account,RecordController.parseId(id),RecordController.parseId(attachmentId)));
    }
}
