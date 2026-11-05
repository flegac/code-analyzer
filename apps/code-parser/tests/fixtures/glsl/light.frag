#version 450
#define LIGHTS 4

struct Light {
    vec3 position;
    float intensity;
};

uniform Params {
    float exposure;
    int mode;
} params;

uniform Light lights[LIGHTS];
const float PI = 3.14159;
in vec2 uv;
out vec4 color;

float attenuate(float distance, float radius) {
    float ratio = distance / radius;
    return clamp(1.0 - ratio * ratio, 0.0, 1.0) * PI;
}

vec3 shade(Light light, vec3 normal) {
    vec3 result = vec3(0.0);
    for (int i = 0; i < LIGHTS; i++) {
        result += light.intensity * attenuate(length(light.position), params.exposure);
    }
    return result * dot(normal, light.position);
}

void main() {
    color = vec4(shade(lights[0], vec3(uv, 1.0)), params.exposure);
}
