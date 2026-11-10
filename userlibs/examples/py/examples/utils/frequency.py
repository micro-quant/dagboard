'''
Pandas frequency aliases, such as a brick's period or window, in the spelling current pandas reads.
This module has no handle, so it is not a brick.
'''
import re

# The aliases that pandas 2.2 deprecated and pandas 3 refuses, with the ones that replace them,
# then the spellings that pandas 3 still reads but deprecates and pandas 4 will refuse: the same
# alias in another case, as people type it
_CURRENT = {
    'M': 'ME', 'BM': 'BME', 'SM': 'SME', 'CBM': 'CBME',
    'Q': 'QE', 'BQ': 'BQE',
    'A': 'YE', 'Y': 'YE', 'BA': 'BYE', 'BY': 'BYE',
    'H': 'h', 'BH': 'bh', 'CBH': 'cbh',
    'T': 'min', 'S': 's', 'L': 'ms', 'U': 'us', 'N': 'ns',
    'd': 'D', 'w': 'W', 'b': 'B', 'c': 'C',
    'MIN': 'min', 'US': 'us', 'Us': 'us', 'NS': 'ns', 'Ns': 'ns',
}

# An alias, with its anchor if it has one, such as W-MON or QE-DEC
_ALIAS = re.compile(r'([A-Za-z]+)(-[A-Za-z]+)?')


def alias(freq):
    '''
    freq with each deprecated alias in it replaced by the current one: 'M' -> 'ME', '2Q' -> '2QE',
    'A-DEC' -> 'YE-DEC', '3H' -> '3h', '3d' -> '3D', 'w-mon' -> 'W-MON', '5MIN' -> '5min'.
    Current aliases, and a freq that isn't a string, are returned unchanged.
    '''
    if not isinstance(freq, str):
        return freq
    return _ALIAS.sub(lambda match: _CURRENT.get(match.group(1), match.group(1)) + (match.group(2) or '').upper(),
                      freq.strip())
