package com.snapbox.dto;

public final class RecognitionDtos {
    private RecognitionDtos() {}
    public record Item(String attachmentId, String kind, String status, String text, boolean available) {}
}
