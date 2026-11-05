#include <vector>
#include "core/base.h"

#define MAX_ITEMS 64

namespace core {

enum class Mode { Fast, Slow = 3 };

typedef struct {
    int width;
    int height;
} Size;

class Shape {
public:
    virtual ~Shape() {}
    virtual double area() const = 0;
};

class Circle : public Shape, private Base {
public:
    static const int SIDES = 0;
    Circle(double r) : radius(r), count(0) {}
    double area() const override;
    void grow(int by);
    void render(const Size& size, Canvas* canvas);
private:
    double radius;
    int count;
    std::vector<Shape*> children;
};

double Circle::area() const {
    return radius * radius * 3.14;
}

void Circle::grow(int by) {
    radius += by;
    this->count++;
    children.push_back(new Circle(radius));
    auto twice = [by](int x) { return x * by; };
    int local = twice(count);
    Size size;
    size.width = local;
    helper(local, MAX_ITEMS);
    core::util::log(this->radius);
}

template <typename T>
T clamp(T value, T low) {
    if (value < low) return low;
    return value;
}

int total = 0;
const int LIMIT = 10;

}  // namespace core
