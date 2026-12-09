# SnapBox Windows x64 recognition bundle · third-party components

- Tesseract OCR and the `chi_sim` / `eng` language data: upstream [Tesseract](https://github.com/tesseract-ocr/tesseract) and [tessdata](https://github.com/tesseract-ocr/tessdata). The packaging input includes its installed distribution's `doc/` files when present. See `tesseract/doc/` and the individual dependency terms.
- FFmpeg: shared LGPL build obtained by `download-voice.ps1` from [FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases). See `notices/ffmpeg/` for the local build's license and distribution information; see also [upstream sources](https://ffmpeg.org/download.html).
- whisper.cpp CPU binaries: [b5907](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907), [license](https://github.com/ggml-org/whisper.cpp/blob/b5907/LICENSE). Multilingual ggml-base model: [Whisper model files](https://huggingface.co/ggerganov/whisper.cpp), derived from [OpenAI Whisper](https://github.com/openai/whisper).

This JAR includes third-party binaries, not their corresponding source archives. Before distributing outside your development environment, review the terms for the exact binaries/models selected at build time and prepare the corresponding notices and source materials as required. The plain JAR build does not contain these recognition binaries.
