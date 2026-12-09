package com.snapbox;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.controller.AttachmentController;
import com.snapbox.controller.BackupController;
import com.snapbox.controller.AuthController;
import com.snapbox.controller.HealthController;
import com.snapbox.controller.OrganizationController;
import com.snapbox.controller.RecognitionController;
import com.snapbox.controller.RecordController;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.web.bind.annotation.RequestMapping;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

class OpenApiContractTest {
    private static final Set<String> METHODS = Set.of("get", "post", "put", "delete", "patch", "head", "options", "trace");
    private static final Set<String> PUBLIC = Set.of("GET /healthz", "POST /api/v1/auth/wechat");

    @Test
    void declaredRoutesAndSecurityMatchTheV1Controllers() throws Exception {
        JsonNode spec = readSpec();
        assertEquals("1.0.0", spec.path("info").path("version").asText());
        assertTrue(spec.at("/security/0/bearerAuth").isArray());
        var documented = new TreeSet<String>();
        var operationIds = new HashSet<String>();
        spec.path("paths").fields().forEachRemaining(path -> path.getValue().fields().forEachRemaining(operation -> {
            if (!METHODS.contains(operation.getKey())) return;
            String route = operation.getKey().toUpperCase(Locale.ROOT) + " " + path.getKey();
            documented.add(route);
            var body = operation.getValue();
            String id = body.path("operationId").asText();
            assertFalse(id.isBlank(), route);
            assertTrue(operationIds.add(id), "重复 operationId: " + id);
            assertFalse(body.path("responses").isEmpty(), route);
            assertEquals(PUBLIC.contains(route), body.has("security"), route + " 的认证约定不正确");
            if (PUBLIC.contains(route)) assertTrue(body.path("security").isArray() && body.path("security").isEmpty(), route);
        }));
        assertEquals(controllerOperations(), documented);
        assertTrue(spec.at("/paths/~1api~1v1~1user~1profile/post/requestBody/content/application~1json").isObject());
        assertTrue(spec.at("/paths/~1api~1v1~1user~1profile/post/requestBody/content/multipart~1form-data").isObject());
        validateReferences(spec, spec);
    }

    private static JsonNode readSpec() throws Exception {
        Path file = Path.of("openapi-v1.yaml");
        if (!Files.isRegularFile(file)) file = Path.of("snapbox-server", "openapi-v1.yaml");
        var options = new LoaderOptions();
        options.setAllowDuplicateKeys(false);
        try (var reader = Files.newBufferedReader(file)) {
            return new ObjectMapper().valueToTree(new Yaml(new SafeConstructor(options)).load(reader));
        }
    }

    // 同一方法的 JSON 与 multipart 两种映射在 OpenAPI 中属于同一操作。
    private static Set<String> controllerOperations() {
        var routes = new TreeSet<String>();
        for (var controller : List.of(HealthController.class, AuthController.class, RecordController.class,
                AttachmentController.class, RecognitionController.class, OrganizationController.class, BackupController.class)) {
            var root = AnnotatedElementUtils.findMergedAnnotation(controller, RequestMapping.class);
            Arrays.stream(controller.getDeclaredMethods()).forEach(method -> {
                var mapping = AnnotatedElementUtils.findMergedAnnotation(method, RequestMapping.class);
                if (mapping == null) return;
                for (String parent : root == null ? new String[]{""} : paths(root)) {
                    for (String child : paths(mapping)) {
                        for (var http : mapping.method()) routes.add(http.name() + " " + parent + child);
                    }
                }
            });
        }
        return routes;
    }

    private static String[] paths(RequestMapping mapping) {
        return mapping.path().length == 0 ? new String[]{""} : mapping.path();
    }

    private static void validateReferences(JsonNode root, JsonNode node) {
        if (node.has("$ref")) {
            String ref = node.path("$ref").asText();
            assertTrue(ref.startsWith("#/components/"), "接口文件不依赖外部引用: " + ref);
            assertFalse(root.at(ref.substring(1)).isMissingNode(), "未定义的引用: " + ref);
        }
        node.forEach(child -> validateReferences(root, child));
    }
}
