"""Shop module."""
from __future__ import annotations

import os, sys as system
import pkg.sub.mod
import pkg.other as po
from . import sibling
from .. import parent as up
from .util import helper, Tool as T
from pkg.deep.thing import first, second as snd
from star import *

MAX_ITEMS: int = 10
default_name = "shop"
a, (b, C) = 1, (2, 3)
total = 0


def standalone(x, y: int = 3, *args, key=None, **kwargs) -> Item:
    z = x + y
    total += z
    for i, (j, k) in enumerate(args):
        print(i, j, k)
    with open(os.path.join(x, y)) as fh, lock as (p, q):
        fh.write(z)
    try:
        run()
    except (IOError, OSError) as err:
        log(err)
    out = [u * 2 for u in args if (w := u) and w]
    fn = lambda m, n=default_name: m + n + MAX_ITEMS
    d = {k2: v2 for k2, v2 in kwargs.items()}
    return helper(z)(out)[0].value


@decorator(arg=sibling.value)
class Shop(Base, pkg.sub.mod.Mixin, metaclass=Meta):
    """Doc."""

    LIMIT: int = 5
    names: list[str] = []
    registry = {}

    def __init__(self, count: int, items: Dict[str, Item] = None):
        self.count = count
        self.items: Dict[str, List[Item]] = {}
        self.history, self.other = [], 0
        cls.created += 1
        self.items["k"] = count
        self.items["k"].amount = 2
        self.total += count

    @property
    def size(self) -> int:
        return len(self.items) + self.count

    @staticmethod
    def build(*specs):
        def inner(s):
            return s.name
        return Shop(len(specs), {s: inner(s) for s in specs})

    def add(self, item, qty=1, **opts):
        self.items.append(item)
        self.items[item.id].qty += qty
        self.helper_method(item)(qty).done()
        Shop.registry[item.id] = item
        value = self.size
        result = value.bit_length() if value else other.thing
        print(f"{item.name} x{qty} {self.count!r}")
        yield result

    class Nested:
        flag = True

        def check(self):
            return self.flag and Shop.LIMIT


if __name__ == "__main__":
    shop = Shop.build(1, 2)
    shop.add(standalone(1, 2))
