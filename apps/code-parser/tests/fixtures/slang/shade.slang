import lighting.common;

struct Light {
    float3 position;
    float intensity;
    float falloff() { return intensity / 2.0; }
};

interface IMaterial {
    float3 eval(float3 normal);
};

extension Light {
    float boosted() { return intensity * 2.0; }
};

ConstantBuffer<Light> sunBuffer;
static const float PI = 3.14159;

float3 shade(Light light, float3 normal) {
    float3 result = light.position * normal;
    result += PI * light.falloff();
    return result;
}
