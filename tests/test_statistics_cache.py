import threading
import unittest
import importlib.util
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

spec = importlib.util.spec_from_file_location('statistics_cache', Path(__file__).resolve().parents[1] / 'resources/statistics_cache.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
StatisticsCache = module.StatisticsCache


class StatisticsCacheTests(unittest.TestCase):
    def test_isolated_values_and_invalidation(self):
        cache = StatisticsCache(ttl=120)
        calls = []
        def build():
            calls.append(1)
            return {'rows': [len(calls)]}
        result = cache.get(('courier1', False), build)
        result['rows'].append(999)
        self.assertEqual(cache.get(('courier1', False), build), {'rows': [1]})
        self.assertEqual(cache.get(('courier2', False), build), {'rows': [2]})
        cache.clear()
        self.assertEqual(cache.get(('courier1', False), build), {'rows': [3]})

    def test_concurrent_requests_share_one_calculation(self):
        cache = StatisticsCache()
        entered, release = threading.Event(), threading.Event()
        calls = []
        def build():
            calls.append(1)
            entered.set()
            self.assertTrue(release.wait(5))
            return {'value': 42}
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(cache.get, 'same', build)
            self.assertTrue(entered.wait(5))
            second = pool.submit(cache.get, 'same', build)
            release.set()
            self.assertEqual(first.result(), second.result())
        self.assertEqual(len(calls), 1)

    def test_errors_are_not_cached(self):
        cache = StatisticsCache()
        def fail():
            raise ValueError('failed')
        with self.assertRaises(ValueError):
            cache.get('key', fail)
        self.assertEqual(cache.get('key', lambda: 3), 3)
