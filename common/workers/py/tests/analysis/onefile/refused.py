import math

from dagboard import brick, number


def scale(x: float) -> float:
    return 2 * x


@brick
def total() -> float:
    """The total, as a number."""
    return math.pi


for n in range(3):
    number("Total", total)
number("Scaled", scale(total))
