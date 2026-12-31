from dagboard import brick, gauge, number


@brick
def total() -> float:
    """The total, as a number."""
    return 1.0


number("Total", total)
gauge("Dial", total)
