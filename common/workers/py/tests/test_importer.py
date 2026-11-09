import unittest

import bridge_core.importer as importer

code_a = """
# Comment
x = 2
def handle(a:str, y:int=5) -> str:
    "function doc x*y"
    return a + str(x*y)
"""

code_b = """
def handle(y=5):
    return y*2
"""

code_c = """
def handle(x:int) -> int:
    return x**2
"""


class Testing(unittest.TestCase):
    def test_running_tmp_fn(self):
        meta = importer.find_functions(r"importer.test\..*", query_is_regex=True)
        self.assertEqual(len(meta), 0)
        fn, meta = importer.get_fn(code_a)
        out_a = fn("x")
        self.assertEqual(len(meta.inputs), 2)
        self.assertEqual(out_a, "x10")
        fn, meta = importer.get_fn(code_b)
        out_b = fn(2)
        self.assertEqual(out_b, 4)
        fn, meta = importer.get_fn(code_c)
        out_c = fn(3)
        self.assertEqual(out_c, 9)
